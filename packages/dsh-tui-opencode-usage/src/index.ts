import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findCredential, type UsageCredential } from './credentials.js'
import { parsePeakCatalog, type PeakMultiplier } from './peak.js'
import { parseMountedSession } from './mounts.js'
import { planFields } from './plan.js'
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
  const mountsPath = join(process.env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui'), 'session-mounts.json')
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
      warn(found === undefined ? '未找到 opencode-go key，底栏不显示用量' : 'opencode-go key 来自 ' + found.source)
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
   * 退回 Agent 自己记的路由。`model.current()` 在没有记录时会回落到 Agent 的 live options，
   * 所以刚启动、还没发过请求时也能读到模型——投影此时两个字段都是 null。
   */
  const fromAgents = (session: SessionLike | undefined): Selection | undefined => {
    const id = idOf(session)
    if (id === undefined) return undefined
    try {
      const agents = ctx.get('agents')?.list?.()
      if (!Array.isArray(agents)) return undefined
      for (const agent of agents as { session?: SessionLike; model?: { current?: () => unknown } }[]) {
        if (idOf(agent?.session) !== id) continue
        const selection = toSelection(agent?.model?.current?.())
        if (selection !== undefined) return selection
      }
    } catch (error) {
      warn('读 agent 路由失败：' + String(error))
    }
    return undefined
  }

  /**
   * 还没有任何会话记录时的答案：新建 Agent 会用的默认模型。启动后停在空白会话、
   * 屏幕上显示的就是它，所以底栏可以先按它显示。
   */
  const fromDefaultModel = (): Selection | undefined => {
    try {
      return toSelection(ctx.get('agentDefaultModel')?.currentSelection?.())
    } catch (error) {
      warn('读默认模型失败：' + String(error))
      return undefined
    }
  }

  const agentOf = (session: SessionLike | undefined): { session?: SessionLike; model?: { current?: () => unknown } } | undefined => {
    const id = idOf(session)
    if (id === undefined) return undefined
    try {
      const agents = ctx.get('agents')?.list?.()
      if (!Array.isArray(agents)) return undefined
      return (agents as { session?: SessionLike; model?: { current?: () => unknown } }[]).find((agent) => idOf(agent?.session) === id)
    } catch {
      return undefined
    }
  }

  /**
   * 会话自己的模型。**不含**默认模型兜底：默认模型只在"还没有会话、或会话还没建 Agent"
   * 时代表屏幕上的模型；一旦会话有 Agent，读不到模型就是"不知道"，不能拿默认值冒充。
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
    debug('render visible=' + String(plan.visible) + ' text=' + plan.text + ' selection=' + (selection === undefined ? 'none' : selection.provider + '/' + selection.model) + ' snapshot=' + (snapshot === undefined ? 'none' : 'ok'))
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

  /** 直接采纳一次会话事件；事件本身带着 session，不绕 `list()`。 */
  const adoptFrom = (session: SessionLike | undefined): void => {
    const id = idOf(session)
    if (id === undefined || isSubagent(session)) return
    const found = caret(session)
    // 有 Agent 却读不到模型 = 不知道；空白会话（还没有 Agent）才允许用默认模型。
    const next = found ?? (agentOf(session) === undefined ? fromDefaultModel() : undefined)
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
      }
      return
    }
    sessionId = id
    selection = next
    render()
  }

  /**
   * 兜底对账：启动与 `/resume` 都不一定留下事件，所以按 `sessions.list()` 的进入顺序
   * 取最后一个根会话。没有会话时退回默认模型。
   */
  /** 本进程挂着的会话：`/resume` 会改写它，比"进入顺序"准。 */
  const mountedSession = (): string | undefined => parseMountedSession(readText(mountsPath), process.pid)

  /** 当前认定的会话是否还在 store 里（被关掉才需要重认）。 */
  const sessionsAlive = (): boolean => {
    if (sessionId === undefined) return false
    try {
      const sessions = ctx.get('sessions')?.list?.()
      if (!Array.isArray(sessions)) return true
      return (sessions as SessionLike[]).some((session) => idOf(session) === sessionId)
    } catch {
      return true
    }
  }

  const syncSession = (): void => {
    let picked: SessionLike | undefined
    let listed: SessionLike[] | undefined
    try {
      const sessions = ctx.get('sessions')?.list?.()
      if (Array.isArray(sessions)) {
        listed = sessions as SessionLike[]
        debug('sync sessions=' + String(sessions.length))
        for (let index = sessions.length - 1; index >= 0; index -= 1) {
          const candidate = sessions[index] as SessionLike | undefined
          if (candidate === undefined || isSubagent(candidate)) continue
          picked = candidate
          break
        }
      } else {
        debug('sync sessions=unavailable')
      }
    } catch (error) {
      warn('列会话失败：' + String(error))
    }

    // 挂载账本优先：它说的就是屏幕上的会话。
    const mounted = mountedSession()
    if (mounted !== undefined) {
      debug('sync mounted=' + mounted)
      const target = listed?.find((session) => idOf(session) === mounted)
      if (target !== undefined) {
        adoptFrom(target)
        return
      }
      // 账本说屏幕上是它，但它还没进 store：先清掉旧结论，别继续显示上一个会话。
      if (sessionId !== undefined) {
        sessionId = undefined
        selection = undefined
        render()
      }
      return
    }

    if (picked !== undefined) {
      // 已经认过、而且那个会话还在册：不动。否则后台/定时会话会把底栏抢走。
      if (sessionId !== undefined && picked !== undefined && idOf(picked) === sessionId) {
        adoptFrom(picked)
        return
      }
      if (sessionId !== undefined && sessionsAlive()) return
      adoptFrom(picked)
      return
    }

    if (sessionId !== undefined) return
    const next = fromDefaultModel()
    debug('sync fallback default=' + (next === undefined ? 'none' : next.provider + '/' + next.model))
    if (next === undefined) return
    selection = next
    render()
  }

  let stopped = false
  const timers: ReturnType<typeof setInterval>[] = []

  const refreshUsage = async (): Promise<void> => {
    const credential = credentialOf()
    if (credential === undefined) return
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
    ctx.on('session/created', (session: SessionLike) => adoptFrom(session))
    ctx.on('session/event', (session: SessionLike) => {
      if (idOf(session) !== sessionId) adoptFrom(session)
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
    // 启动与 /resume 都不一定留下事件，所以对账常驻（3 秒）；稳态下只做一次 list() 与比较。
    const seedTimer = setInterval(() => { if (!stopped) syncSession() }, 3_000)
    void refreshCatalog()
    void refreshUsage()
    timers.push(setInterval(() => { if (!stopped) { syncSession(); void refreshUsage() } }, POLL_MS))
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