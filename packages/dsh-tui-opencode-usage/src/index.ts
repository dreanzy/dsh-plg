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
const CATALOG_MS = 6 * 60 * 60_000
/** 设成文件路径就逐点记录，排查"为什么没出现"时用。 */
const DEBUG_FILE = process.env.OPENCODE_USAGE_DEBUG ?? ''

function debug(message: string): void {
  if (DEBUG_FILE === '') return
  try { appendFileSync(DEBUG_FILE, new Date().toISOString() + ' ' + message + '\n') } catch { /* 日志失败不影响主流程 */ }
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
  /** 启动那一次采纳不算切换：`refreshUsage()` 本来就会跑，重复请求只会抢在目录之前。 */
  let initializing = true
  /** 取数在飞行中就不再发第二次，避免连续切换时旧响应覆盖新响应。 */
  let fetching = false

  const write = (text: string | undefined, tone: Tone, detail: string | undefined): void => {
    try {
      ctx.tuiStatus.setField(FIELD_KEY, text, { slot: SLOT, tone, maxCells: FIELD_CELLS, detail }, ctx)
    } catch (error) {
      warn('写底栏字段失败：' + String(error))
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
      const values = ctx.sessionProjections.snapshot(session, ['modelSelection'])?.values as
        | Record<string, unknown>
        | undefined
      const view = values?.modelSelection as { readonly lastUsed?: unknown; readonly next?: unknown } | undefined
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

  const render = (): void => {
    const plan = planFields({
      selection,
      snapshot,
      multipliers: selection === undefined ? undefined : catalog?.get(selection.model),
      now: new Date(),
      failed,
    })
    if (!plan.visible) {
      if (rendered !== undefined) {
        write(undefined, 'dim', undefined)
        rendered = undefined
      }
      return
    }
    const next: Rendered = { text: plan.text, tone: plan.tone, detail: plan.detail }
    if (sameRendered(rendered, next)) return
    write(next.text, next.tone, next.detail)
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
          render()
        }
        return
      }
      if (selection === undefined || next.provider !== selection.provider || next.model !== selection.model) {
        selection = next
        render()
        refetchOnEnter(next)
      }
      return
    }
    sessionId = id
    selection = next
    render()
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
      render()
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
      render()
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
        render()
        return
      }
      const parsed = parseUsage(await response.json(), Date.now())
      if (parsed === undefined) {
        failed = true
        warn('用量响应形状不符，保留上一次快照')
        render()
        return
      }
      snapshot = parsed
      failed = false
      render()
    } catch (error) {
      failed = true
      warn('用量取数异常：' + String(error))
      render()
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
      render()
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
    ctx.on('session/created', (session: SessionLike) => adoptFrom(session))
    ctx.on('session/event', (session: SessionLike) => {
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
    syncSession()
    initializing = false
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
      clearInterval(seedTimer)
      for (const timer of timers) clearInterval(timer)
      timers.length = 0
      try { ctx.tuiStatus.setField(FIELD_KEY, undefined, {}, ctx) } catch { /* 释放时清不掉也不影响 */ }
    }
  }, 'opencode-usage:timers')
}