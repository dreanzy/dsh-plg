import { spawn, type ChildProcess } from 'node:child_process'

/** Cordis 插件名。 */
export const name = 'web-gate'
/** 命令注册表是唯一硬依赖；其余服务按需现取，取不到只降级。 */
export const inject = ['commands']

/** 命令名，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const COMMAND = 'open-web'

/** 宿主终端的判定变量：Tern 给每个 pane 设 `TERM_PROGRAM=tern`。 */
export const TERM_PROGRAM = 'TERM_PROGRAM'
/** 宿主终端的判定值。 */
export const TERN = 'tern'
/** 等浏览器块答复的上限；正常在 settle 的 450 ms 内回来。 */
export const BLOCK_TIMEOUT_MS = 3000

/** 打开结果：要么有登录 URL，要么一句可读的失败说明。 */
export type Target =
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'error'; readonly text: string }

/** 浏览器块的结果：`ok` 为真才算打开。 */
export type BlockResult =
  | { readonly kind: 'opened' }
  | { readonly kind: 'failed'; readonly text: string }

/** 最小服务读取面；`get` 对已声明但此刻取不到的服务会抛，调用方必须包住。 */
export interface Lookup {
  readonly get: (name: string) => unknown
  /** cordis 的事件分发；`webserver/entry-url` 靠它向认证插件收集带 token 的入口 URL。 */
  readonly emit?: (thisArg: unknown, event: string, ...args: unknown[]) => void
}

interface WebServerLike {
  getOrigin(): string
}

interface WebAppLike {
  getAdvertisedUrl(): string
}

interface WebEntryLike {
  readonly url?: unknown
  readonly open?: unknown
}

/** 旧宿主（0.2.2 及以前）的登录 URL 入口；0.3.0-rc.2 起已从 connection 移除。 */
interface ConnectionLike {
  authenticatedUrl?(baseUrl: string): string
}

type CommandOutcome = { kind: 'success'; text: string } | { kind: 'error'; text: string }

/** 子进程工厂；默认 node 的 spawn，测试可换。`options` 故意放宽，spawn 的重载才好赋值。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Runner = (command: string, args: string[], options: any) => ChildProcess

/** 可替换的依赖：宿主环境、子进程工厂、浏览器块超时。 */
export interface OpenDeps {
  readonly env?: NodeJS.ProcessEnv
  readonly run?: Runner
  readonly timeoutMs?: number
}

/** 某平台交给默认浏览器打开的 argv。 */
export function openerCommand(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]]
  if (platform === 'darwin') return ['open', [url]]
  return ['xdg-open', [url]]
}

/** 某平台把文本写进系统剪贴板的 argv。 */
export function clipboardCommand(platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'win32') return ['cmd', ['/c', 'clip']]
  if (platform === 'darwin') return ['pbcopy', []]
  return ['xclip', ['-selection', 'clipboard']]
}

/** 请求宿主浏览器块的 argv。 */
export function browserBlockCommand(url: string): [string, string[]] {
  return ['tern', ['ctl', 'browser', 'open', url]]
}

/** 是否运行在 Tern 里。tmux 与 ssh 会吃掉 `TERM_PROGRAM`，读不到只代表「不是 Tern 或无法判定」。 */
export function inTern(env: NodeJS.ProcessEnv): boolean {
  return env[TERM_PROGRAM] === TERN
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 取一个可选服务；宿主对取不到的已声明服务会抛错，不是返回 undefined。 */
function service<T>(ctx: Lookup, serviceName: string): T | undefined {
  try {
    const found = ctx.get(serviceName)
    return found === null || found === undefined ? undefined : found as T
  } catch {
    return undefined
  }
}

/** 对外公布的根地址：优先 webApp 的 advertised URL（反代/publicUrl），否则 webServer 的 origin。 */
function advertisedBase(ctx: Lookup, origin: string): string {
  const app = service<WebAppLike>(ctx, 'webApp')
  if (app !== undefined && typeof app.getAdvertisedUrl === 'function') {
    try {
      const url = app.getAdvertisedUrl()
      if (typeof url === 'string' && url !== '') return url.endsWith('/') ? url : url + '/'
    } catch {
      // 读不到 advertised URL 时按原 origin 走，不因此判失败。
    }
  }
  return origin + '/'
}

/** 向 `webserver/entry-url` 的监听者（认证插件）收集完整入口 URL；没有贡献返回 undefined。 */
function tokenizedEntry(ctx: Lookup, server: WebServerLike, base: string): string | undefined {
  if (typeof ctx.emit !== 'function') return undefined
  const entries: WebEntryLike[] = []
  ctx.emit(server, 'webserver/entry-url', base, entries)
  const usable = entries.filter((entry): entry is { url: string; open?: unknown } =>
    typeof entry === 'object' && entry !== null && typeof entry.url === 'string' && entry.url !== '')
  const picked = usable.find((entry) => entry.open === true) ?? usable[0]
  return picked?.url
}

/** 本进程 Web GUI 的登录 URL：base 取 advertised/origin，token 向 entry-url 认证插件现收。 */
export function resolveTarget(ctx: Lookup): Target {
  const server = service<WebServerLike>(ctx, 'webServer')
  if (server === undefined) {
    return {
      kind: 'error',
      text: '这个 profile 没启用 web 服务：cordis.patch.yml 里要有 `webserver` 与 `web-runtime` 两行',
    }
  }
  let origin: string
  try {
    origin = server.getOrigin()
  } catch {
    return { kind: 'error', text: 'web 服务还没绑定端口，等启动完成再试' }
  }
  const base = advertisedBase(ctx, origin)
  let entryUrl: string | undefined
  try {
    entryUrl = tokenizedEntry(ctx, server, base)
  } catch (error) {
    return { kind: 'error', text: '拼登录 URL 失败：' + reason(error) }
  }
  if (entryUrl !== undefined) return { kind: 'url', url: entryUrl }
  // 旧宿主没有 entry-url 事件，回退 connection.authenticatedUrl；都没有就退回裸地址。
  const connection = service<ConnectionLike>(ctx, 'connection')
  if (connection === undefined || typeof connection.authenticatedUrl !== 'function') {
    return { kind: 'url', url: base }
  }
  try {
    return { kind: 'url', url: connection.authenticatedUrl(base) }
  } catch (error) {
    return { kind: 'error', text: '拼登录 URL 失败：' + reason(error) }
  }
}

/** 读 `tern ctl` 那一行 JSON 答复；空、非 JSON、非对象、`ok` 不为真都算失败。 */
export function parseBlockReply(stdout: string): BlockResult {
  const line = stdout.split(/\r?\n/u).map((part) => part.trim()).find((part) => part.length > 0)
  if (line === undefined) return { kind: 'failed', text: '没有答复' }
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return { kind: 'failed', text: '答复不是 JSON：' + line.slice(0, 80) }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { kind: 'failed', text: '答复不是对象：' + line.slice(0, 80) }
  }
  const reply = parsed as { readonly ok?: unknown; readonly error?: unknown }
  if (reply.ok === true) return { kind: 'opened' }
  const text = typeof reply.error === 'string' && reply.error.length > 0 ? reply.error : '答复没有 ok'
  return { kind: 'failed', text }
}

/** 请宿主开浏览器块；起不来、超时、答复不是 `ok` 都算失败，由调用方退化。 */
export function openBlock(url: string, deps: OpenDeps = {}): Promise<BlockResult> {
  const run: Runner = deps.run ?? spawn
  const timeoutMs = deps.timeoutMs ?? BLOCK_TIMEOUT_MS
  const [command, args] = browserBlockCommand(url)
  return new Promise((resolve) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    let child: ChildProcess
    const finish = (result: BlockResult): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(result)
    }
    try {
      // 输出必须收进管道：TUI 独占终端写权，子进程的答复不能落到屏幕上。
      child = run(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      resolve({ kind: 'failed', text: reason(error) })
      return
    }
    timer = setTimeout(() => {
      try { child.kill() } catch { /* 已经退了 */ }
      finish({ kind: 'failed', text: '超时 ' + String(timeoutMs) + ' ms' })
    }, timeoutMs)
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      if (out.length < 8192) out += chunk.toString()
    })
    child.once('error', (error: Error) => finish({ kind: 'failed', text: reason(error) }))
    child.once('close', () => finish(parseBlockReply(out)))
  })
}

/** 起一个 detached 子进程；spawn 成功即返回，不等它退出。 */
function launch(run: Runner, command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = run(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** 把文本写进剪贴板；命令不存在、非零退出或超时都 reject。 */
function copy(run: Runner, text: string, platform: NodeJS.Platform): Promise<void> {
  const argv = clipboardCommand(platform)
  return new Promise((resolve, reject) => {
    const child = run(argv[0], argv[1], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('剪贴板命令超时'))
    }, BLOCK_TIMEOUT_MS)
    child.once('error', (error: Error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code: number | null) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('剪贴板命令退出码 ' + String(code)))
    })
    child.stdin?.end(text)
  })
}

/**
 * 打开本进程 Web GUI。Tern 里先请宿主浏览器块，失败依次退化为默认浏览器、写剪贴板、打出 URL。
 */
export async function openWebGui(
  ctx: Lookup,
  platform: NodeJS.Platform = process.platform,
  deps: OpenDeps = {},
): Promise<CommandOutcome> {
  const target = resolveTarget(ctx)
  if (target.kind === 'error') return { kind: 'error', text: target.text }
  const origin = new URL(target.url).origin
  const run: Runner = deps.run ?? spawn
  let blockFailure: string | undefined
  if (inTern(deps.env ?? process.env)) {
    const block = await openBlock(target.url, { ...deps, run })
    if (block.kind === 'opened') return { kind: 'success', text: 'Web GUI 已在 Tern 里打开：' + origin }
    blockFailure = block.text
  }
  try {
    await launch(run, ...openerCommand(platform, target.url))
    return {
      kind: 'success',
      text: blockFailure === undefined
        ? 'Web GUI 已打开：' + origin
        : 'Tern 里没打开（' + blockFailure + '），已交给系统浏览器：' + origin,
    }
  } catch (error) {
    try {
      await copy(run, target.url, platform)
      return { kind: 'success', text: '浏览器打不开（' + reason(error) + '），URL 已复制到剪贴板：' + origin }
    } catch (copyError) {
      return {
        kind: 'error',
        text: '打不开浏览器也复制不了（' + reason(copyError) + '）。手动访问：' + target.url,
      }
    }
  }
}

export function apply(ctx: any): void {
  const warn = (message: string): void => {
    try { ctx.logger?.warn?.('web-gate: ' + message) } catch { /* 日志失败不影响主流程 */ }
  }
  try {
    ctx.commands.register({
      name: COMMAND,
      description: '打开本进程的 Web GUI（同端口、已登录；Tern 里开在分屏）',
      handler: () => openWebGui(ctx),
    })
  } catch (error) {
    // 命令名被别的插件占了也不能让 TUI 起不来。
    warn('注册 /' + COMMAND + ' 失败：' + reason(error))
  }
}
