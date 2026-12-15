import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findCredential, type UsageCredential } from './credentials.js'
import { parsePeakCatalog, type PeakMultiplier } from './peak.js'
import { parseMountedSessions } from './mounts.js'
import { isOpencodeGoProvider, planFields } from './plan.js'
import { parseUsage, type UsageSnapshot } from './usage.js'

/** Cordis 插件名。 */
export const name = 'opencode-usage'
/** `tuiStatus` 提供底栏字段，`sessionProjections` 提供当前模型的会话投影。 */
export const inject = ['tuiStatus', 'sessionProjections']

type Tone = 'dim' | 'accent' | 'success' | 'warning' | 'error'

interface Selection {
  readonly provider: string
  readonly model: string
}

interface SessionLike {
  readonly id?: unknown
  readonly header?: { readonly parentSession?: unknown }
}

interface Rendered {
  readonly text: string
  readonly tone: Tone
  readonly detail: string
}

const USAGE_URL = 'https://opencode.ai/inference/go/v1/usage'
const MODELS_URL = 'https://opencode.ai/inference/go/v1/models'
const FIELD_KEY = 'opencode-usage'
const SLOT = 'left-tail'
const FIELD_CELLS = 32
const POLL_MS = 60_000
/**
 * 标脏后多久真正写一次底栏。事件不能直接写（见 `dirty`），而人眼对 100ms 级的
 * 延迟不敏感；取数完成、60 秒轮询这些本来就在插件上下文里的路径不受影响。
 */
const FLUSH_MS = 120
const CATALOG_MS = 6 * 60 * 60_000
/** 设成文件路径就逐点记录，排查"为什么没出现"时用。 */
const DEBUG_FILE = process.env.OPENCODE_USAGE_DEBUG ?? ''
/** 多个 TUI 进程共用一个路径会交错到分不清是谁：按 pid 分文件，排查时不必先关掉别的窗口。 */
const DEBUG_TARGET = DEBUG_FILE === ''
  ? ''
  : DEBUG_FILE.replace(/\.log$/i, '') + '.' + process.pid + '.log'

function debug(message: string): void {
  if (DEBUG_TARGET === '') return
  try { appendFileSync(DEBUG_TARGET, new Date().toISOString() + ' [' + process.pid + '] ' + message + '\n') } catch { /* 日志失败不影响主流程 */ }
}

function idOf(session: SessionLike | undefined): string | undefined {
  const id = session?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** 子代理会话有 `parentSession`，它不该抢走底栏。 */
function isSubagent(session: SessionLike | undefined): boolean {
  return session?.header?.parentSession !== undefined
}

function sameRendered(a: Rendered | undefined, b: Rendered): boolean {
  return a !== undefined && a.text === b.text && a.tone === b.tone && a.detail === b.detail
}

export function apply(ctx: any): void {
  const warn = (message: string): void => {
    try { ctx.logger?.warn?.('opencode-usage: ' + message) } catch { /* 日志失败不影响主流程 */ }
    debug('warn ' + message)
  }

  const credentialsPath = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), '.credentials.yaml')
  const tuiHome = process.env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui')
  const mountsPath = join(tuiHome, 'session-mounts.json')
  const readText = (path: string): string | undefined => {
    try { return readFileSync(path, 'utf8') } catch { return undefined }
  }

  let credential: UsageCredential | undefined
  let credentialLogged = false
  /**
   * 每次都重读：先启 TUI 后登录 opencode 是常见顺序，缓存住"没找到"会让底栏一直空着。
   * 只在"有 key / 没 key"翻转时打一行日志，避免每分钟刷屏。
   */
  const credentialOf = (): UsageCredential | undefined => {
    let found: UsageCredential | undefined
    try { found = findCredential(process.env, readText, credentialsPath) } catch { found = undefined }
    if (!credentialLogged || (found === undefined) !== (credential === undefined)) {
      debug(found === undefined ? 'no key：底栏不显示用量' : 'key 来自 ' + found.source)
      credentialLogged = true
    }
    credential = found
    return found
  }

  let sessionId: string | undefined
  let selection: Selection | undefined
  let snapshot: UsageSnapshot | undefined
  let catalog: Map<string, readonly PeakMultiplier[]> | undefined
  let failed = false
  let rendered: Rendered | undefined
  /**
   * 有待重画的变更。
   *
   * **不能**在会话事件回调里直接写底栏：事件派发跑在事件源的 activation 作用域里，
   * 宿主的 `tuiStatus.setField` 会把它认成"不是调用 activation"而拒绝——不抛错、只
   * 在宿主 logger 留一行 warn，插件侧看起来与写成功一模一样。实测（OPENCODE_USAGE_DEBUG）：
   * 新会话创建那一次同步写入没进 store，台帐里直到下一次 60 秒轮询才出现这条字段。
   * 所以事件只标脏，真正落笔交给在插件自己上下文里创建的 flush 定时器。
   */
  let dirty = false
  /** 启动那一次采纳不算切换：`refreshUsage()` 本来就会跑，重复请求只会抢在目录之前。 */
  let initializing = true
  /** 取数在飞行中就不再发第二次，避免连续切换时旧响应覆盖新响应。 */
  let fetching = false
  /** 由 `tuiStatus.subscribe` 计数：写入被拒时 store 不 emit，用来分辨写入有没有真的落地。 */
  let statusChanges = 0
  /** 探不到宿主 store 的变更（宿主的 tuiStatus 没有 subscribe）时，只能按写入成功处理。 */
  let canProbeStore = false
  /** 连续落笔失败的上限：真的被拒时别每 120ms 打一行宿主 warn，留给 60 秒轮询再试。 */
  let writeFailures = 0

  const markDirty = (): void => {
    dirty = true
  }

  /**
   * 写一次底栏，返回是否真的进了宿主 store。宿主的拒绝路径不抛错（只 warn + 返回
   * 空 disposer），所以以 store 是否 emit 为准；探不到 store 时按成功处理。
   * @param text - 字段文本；`undefined` 清除。
   * @param tone - 整段颜色。
   * @param detail - 悬停详情。
   * @returns 写入是否生效。
   */
  const write = (text: string | undefined, tone: Tone, detail: string | undefined): boolean => {
    const before = statusChanges
    try {
      ctx.tuiStatus.setField(FIELD_KEY, text, { slot: SLOT, tone, maxCells: FIELD_CELLS, detail }, ctx)
      const landed = !canProbeStore || statusChanges !== before || text === undefined
      if (text !== undefined) debug('write text=' + text + ' landed=' + String(landed))
      return landed
    } catch (error) {
      warn('写底栏字段失败：' + String(error))
      return false
    }
  }

  const toSelection = (value: unknown): Selection | undefined => {
    if (value === null || typeof value !== 'object') return undefined
    const provider = (value as { provider?: unknown }).provider
    const model = (value as { model?: unknown }).model
    if (typeof provider !== 'string' || typeof model !== 'string') return undefined
    return { provider, model }
  }

  /** 读会话投影里的模型选择；首条请求前两个字段都可能为 null。 */
  const fromProjection = (session: SessionLike | undefined): Selection | undefined => {
    try {
      const values = ctx.sessionProjections.getProjections(session, ['modelSelection'])?.values as
        | Record<string, unknown>
        | undefined
      const view = values?.modelSelection as { readonly lastUsed?: unknown; readonly next?: unknown } | undefined
      debug('proj id=' + String(idOf(session) ?? '?') + ' view=' + JSON.stringify(view ?? null))
      if (view === undefined || view === null) return undefined
      return toSelection(view.next ?? view.lastUsed)
    } catch (error) {
      warn('读模型投影失败：' + String(error))
      return undefined
    }
  }

  /**
   * 取会话对应的 Agent。`AgentRegistry.get` 的键就是 SessionId，比遍历
   * `agent.session.id` 稳（公开的 Agent 接口只声明了 `id`，`session` 是运行时属性）。
   */
  const agentOf = (session: SessionLike | undefined): { model?: { current?: () => unknown } } | undefined => {
    const id = idOf(session)
    if (id === undefined) return undefined
    try {
      const registry = ctx.get('agents')
      if (registry === undefined) return undefined
      const direct = registry.get?.(id)
      if (direct !== undefined) return direct
      const agents = registry.list?.()
      if (!Array.isArray(agents)) return undefined
      return (agents as { id?: unknown; session?: SessionLike; model?: { current?: () => unknown } }[]).find(
        (agent) => String(agent?.id ?? '') === id || idOf(agent?.session) === id,
      )
    } catch (error) {
      debug('agent lookup failed: ' + String(error))
      return undefined
    }
  }

  /** Agent 自己记的模型：没有记录时回落到它的 live options，切模型后立刻反映。 */
  const fromAgents = (session: SessionLike | undefined): Selection | undefined =>
    toSelection(agentOf(session)?.model?.current?.())

  /**
   * 会话自己的模型，**`modelSelection` 投影优先于 Agent 的 live 路由**。
   *
   * 两个来源都会变，但可靠性相反：TUI 切模型会往事件流写 `model/selection`
   * （实测与切换同一秒），投影随即正确；Agent 的 `model.current()` 切 provider 后
   * 可能还报旧值。它一优先就把新值压住，表现是"从别的 provider 切到 opencode-go
   * 后底栏一直空白，直到进程重启"——旧结论"Agent 优先"是按反方向的现象下的，
   * 见 docs/adr/0032-model-selection-projection-first.md。
   *
   * Agent 只做兜底：投影还没有记录（新会话首条请求前）时才用它。
   *
   * **不含**默认模型兜底：默认模型只在"还没有会话、或会话还没建 Agent"时代表屏幕上的
   * 模型；一旦会话有 Agent，读不到模型就是"不知道"，不能拿默认值冒充。
   */
  const caret = (session: SessionLike | undefined): Selection | undefined =>
    fromProjection(session) ?? fromAgents(session)

  /**
   * 真正落笔一次。**只在插件自己的上下文里调用**（effect 或对账定时器的回调、
   * 以及由它们发起的取数续体）——会话事件回调里的同步写入会被宿主的 activation
   * 守卫拒掉，见 `dirty` 的说明。事件路径一律走 `markDirty()`。
   */
  const render = (): void => {
    const plan = planFields({
      selection,
      snapshot,
      multipliers: selection === undefined ? undefined : catalog?.get(selection.model),
      now: new Date(),
      failed,
    })
    if (!plan.visible) {
      debug('render visible=false sel=' + String(selection === undefined ? 'none' : selection.provider + '/' + selection.model) + ' snapshot=' + String(snapshot !== undefined))
      if (rendered !== undefined) {
        if (write(undefined, 'dim', undefined)) rendered = undefined
        else dirty = true
      }
      return
    }
    const next: Rendered = { text: plan.text, tone: plan.tone, detail: plan.detail }
    debug('render visible=true text=' + next.text)
    if (sameRendered(rendered, next)) return
    if (!write(next.text, next.tone, next.detail)) {
      // 没进 store：别把这次结果记成"屏幕上已经是它"，下一轮再试；连续失败就放弃，
      // 留给 60 秒轮询（那条路径本来就在插件上下文里）。
      writeFailures += 1
      dirty = writeFailures < 25
      return
    }
    writeFailures = 0
    rendered = next
  }

  /** 切到判据内的 provider 就立刻取一次数，不等下一次轮询。切走不取：字段已不可见。 */
  const refetchOnEnter = (next: Selection): void => {
    if (initializing) return
    if (!isOpencodeGoProvider(next.provider)) return
    void refreshUsage()
  }

  /** 直接采纳一次会话事件；事件本身带着 session，不绕 `list()`。 */
  const adoptFrom = (session: SessionLike | undefined): void => {
    const id = idOf(session)
    if (id === undefined || isSubagent(session)) return
    // 读不到模型就是"不知道"——不拿默认模型冒充，直接当作不可见。
    const next = caret(session)
    debug('adopt id=' + id + ' next=' + (next === undefined ? 'none' : next.provider + '/' + next.model) + ' agent=' + String(agentOf(session) !== undefined))
    if (id === sessionId) {
      if (next === undefined) {
        if (selection !== undefined) {
          selection = undefined
          markDirty()
        }
        return
      }
      if (selection === undefined || next.provider !== selection.provider || next.model !== selection.model) {
        selection = next
        markDirty()
        refetchOnEnter(next)
      }
      return
    }
    sessionId = id
    selection = next
    markDirty()
    if (next !== undefined) refetchOnEnter(next)
  }

  /**
   * 兜底对账：启动与 `/resume` 都不一定留下事件，所以按 `sessions.list()` 的进入顺序
   * 取最后一个根会话。没有会话时退回默认模型。
   */
  /** 本进程挂着的全部会话（attached + parked），见 mounts.ts 的说明。 */
  const mountedSessions = (): readonly string[] => parseMountedSessions(readText(mountsPath), process.pid)


  const listSessions = (): SessionLike[] | undefined => {
    try {
      const sessions = ctx.get('sessions')?.list?.()
      return Array.isArray(sessions) ? (sessions as SessionLike[]) : undefined
    } catch (error) {
      warn('列会话失败：' + String(error))
      return undefined
    }
  }

  /**
   * 对账**只做初始化**，不覆盖已经认准的会话。挂载账本记的是本进程挂着的全部会话
   * （含 parked 的后台会话），没有顺序语义——每 3 秒拿它改写一次，后台会话就会把
   * 底栏抢走（实测：切到 local-gpt-2 的会话后仍显示 opencode-go 的用量）。
   *
   * 之后一律交给事件：`session/created`（含 /resume 进入 store）、`session/event`、
   * `modelSelection` 变化。
   */
  const syncSession = (): void => {
    const mounted = mountedSessions()
    const listed = listSessions()
    debug('sync mounted=' + mounted.join(',') + ' sessions=' + String(listed?.length ?? -1) + ' current=' + (sessionId ?? 'none'))

    if (sessionId !== undefined) {
      // 账本读不到时保持现状；读得到且本进程已不再挂它，才清掉等重新初始化。
      if (mounted.length === 0 || mounted.includes(sessionId)) {
        // 同一会话也重读一次模型：切模型不一定留下投影事件，靠这一遍兜住。
        const current = listed?.find((session) => idOf(session) === sessionId)
        if (current !== undefined) adoptFrom(current)
        return
      }
      sessionId = undefined
      selection = undefined
      markDirty()
    }

    if (mounted.length === 1) {
      const target = listed?.find((session) => idOf(session) === mounted[0])
      // 屏幕上的会话还没进 store：先不显示，等它进来。
      if (target !== undefined) adoptFrom(target)
      return
    }

    // 没有会话也没有挂载：屏幕上还没有会话，模型无从判断——不猜，清掉。
    if (selection !== undefined) {
      sessionId = undefined
      selection = undefined
      markDirty()
    }
  }

  let stopped = false
  const timers: ReturnType<typeof setInterval>[] = []

  const refreshUsage = async (): Promise<void> => {
    if (fetching) return
    const credential = credentialOf()
    if (credential === undefined) return
    fetching = true
    try {
      const response = await fetch(USAGE_URL, {
        headers: { authorization: 'Bearer ' + credential.key, accept: 'application/json' },
      })
      if (!response.ok) {
        failed = true
        warn('用量取数失败：HTTP ' + String(response.status))
        markDirty()
        return
      }
      const parsed = parseUsage(await response.json(), Date.now())
      if (parsed === undefined) {
        failed = true
        warn('用量响应形状不符，保留上一次快照')
        markDirty()
        return
      }
      snapshot = parsed
      failed = false
      markDirty()
    } catch (error) {
      failed = true
      warn('用量取数异常：' + String(error))
      markDirty()
    } finally {
      fetching = false
    }
  }

  const refreshCatalog = async (): Promise<void> => {
    try {
      const response = await fetch(MODELS_URL, { headers: { accept: 'application/json' } })
      if (!response.ok) return
      const parsed = parsePeakCatalog(await response.json())
      if (parsed === undefined) return
      catalog = parsed
      markDirty()
    } catch {
      // 保留上一份目录；没有目录时 peak 段不出现，比猜一个档位好。
    }
  }

  try {
    const onSwitch = (payload: { readonly sessionId?: unknown } | undefined): void => {
      const id = typeof payload?.sessionId === 'string' ? payload.sessionId : undefined
      debug('session-switched ' + (id ?? 'none'))
      if (id === undefined) return
      const target = listSessions()?.find((session) => idOf(session) === id)
      // 目标可能还没进入 store（enter 稍后）；那一侧由 session/created 与对账兜住。
      if (target !== undefined) adoptFrom(target)
    }
    // `tui/session-switched` 在决策事件名单里，默认 deny：授权后走受控通道才收得到。
    let host: any
    try { host = ctx.tuiPluginHost } catch { host = undefined }
    if (host === undefined) {
      try { host = ctx.get('tuiPluginHost', false) } catch { host = undefined }
    }
    try {
      const accepted = typeof host?.subscribeDecision === 'function'
        ? host.subscribeDecision(ctx, 'tui/session-switched', onSwitch)
        : undefined
      debug('switch subscription via host: ' + String(accepted) + ' host=' + String(host !== undefined))
    } catch (error) {
      warn('受控订阅切换失败：' + String(error))
    }
    // `ctx.get` 在当前组合里取不到该服务（实测 host=false）；inject 会等服务就绪再回调。
    try {
      ctx.inject?.(['tuiPluginHost'], (hostCtx: any) => {
        try {
          const accepted = hostCtx.tuiPluginHost?.subscribeDecision?.(hostCtx, 'tui/session-switched', onSwitch)
          debug('switch subscription via inject: ' + String(accepted))
        } catch (error) {
          warn('inject 订阅切换失败：' + String(error))
        }
      })
    } catch (error) {
      debug('inject unavailable: ' + String(error))
    }
    // 未授权时的兜底：直连 cordis；被守卫拦掉就只是收不到。
    try {
      ctx.on('tui/session-switched', onSwitch)
    } catch { /* 拦截时静默：上面的 debug 会记 accepted */ }
    ctx.on('session/created', (session: SessionLike) => {
      debug('event session/created id=' + String(idOf(session) ?? '?'))
      adoptFrom(session)
    })
    ctx.on('session/event', (session: SessionLike, event: { readonly type?: unknown } | undefined) => {
      const id = idOf(session)
      const type = typeof event?.type === 'string' ? event.type : '?'
      // 只记与底栏判断有关的：当前会话自己、以及任何会话的模型选择/首轮开始。
      if (id !== undefined && (id === sessionId || type === 'model/selection' || type === 'turn/start')) {
        debug('event ' + type + ' id=' + id)
      }
      // 同一会话也要 re-adopt：切模型不一定留下 `modelSelection` 投影事件。
      adoptFrom(session)
    })
    ctx.sessionProjections.onChanged((session: SessionLike, key: string) => {
      if (key !== 'modelSelection') return
      adoptFrom(session)
    })
  } catch (error) {
    warn('订阅会话事件失败：' + String(error))
  }

  ctx.effect(() => {
    let offStatus: (() => void) | undefined
    try {
      offStatus = ctx.tuiStatus?.subscribe?.(() => {
        statusChanges += 1
        if (statusChanges <= 10 || statusChanges % 60 === 0) debug('status store change #' + statusChanges)
      })
      canProbeStore = typeof offStatus === 'function'
      debug('status subscribe ok')
    } catch (error) {
      debug('status subscribe unavailable: ' + String(error))
    }
    syncSession()
    initializing = false
    // 标脏后的落笔通道。它必须建在这里（插件自己的 activation 上下文），事件回调里
    // 新建的定时器会继承事件源的上下文，照样被守卫拒。
    timers.push(setInterval(() => {
      if (stopped || !dirty) return
      dirty = false
      render()
    }, FLUSH_MS))
    // 启动与 /resume 都不一定留下事件，所以对账常驻（3 秒）；稳态下只做一次 list() 与比较。
    const seedTimer = setInterval(() => { if (!stopped) syncSession() }, 3_000)
    void refreshCatalog()
    void refreshUsage()
    timers.push(setInterval(() => {
      if (stopped) return
      syncSession()
      // 丢掉渲染缓存：宿主可能已经清掉这个字段（名额挤占、热重载、上一轮写入被拒），
      // 而我们看不到回执。每轮丢一次，取数之后必然重写一遍，缓存就不会与屏幕脱钩。
      rendered = undefined
      void refreshUsage()
    }, POLL_MS))
    timers.push(setInterval(() => { if (!stopped) void refreshCatalog() }, CATALOG_MS))
    return () => {
      stopped = true
      try { offStatus?.() } catch { /* 退订失败不影响后续释放 */ }
      clearInterval(seedTimer)
      for (const timer of timers) clearInterval(timer)
      timers.length = 0
      try { ctx.tuiStatus.setField(FIELD_KEY, undefined, {}, ctx) } catch { /* 释放时清不掉也不影响 */ }
    }
  }, 'opencode-usage:timers')
}