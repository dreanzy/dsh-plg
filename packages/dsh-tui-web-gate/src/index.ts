import { spawn } from 'node:child_process'

/** Cordis 插件名。 */
export const name = 'web-gate'
/** 命令注册表是唯一硬依赖；其余服务按需现取，取不到只降级。 */
export const inject = ['commands']

/** 命令名，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const COMMAND = 'open-web'

/** 打开结果：要么有登录 URL，要么一句可读的失败说明。 */
export type Target =
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'error'; readonly text: string }

/** 最小服务读取面；`get` 对已声明但此刻取不到的服务会抛，调用方必须包住。 */
export interface Lookup {
  readonly get: (name: string) => unknown
}

interface WebServerLike {
  getOrigin(): string
}

interface ConnectionLike {
  authenticatedUrl(baseUrl: string): string
}

type CommandOutcome = { kind: 'success'; text: string } | { kind: 'error'; text: string }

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

/** 本进程 Web GUI 的登录 URL：origin 来自 webServer，token 来自 connection。 */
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
  const base = origin + '/'
  const connection = service<ConnectionLike>(ctx, 'connection')
  if (connection === undefined) return { kind: 'url', url: base }
  try {
    return { kind: 'url', url: connection.authenticatedUrl(base) }
  } catch (error) {
    return { kind: 'error', text: '拼登录 URL 失败：' + reason(error) }
  }
}

/** 起一个 detached 子进程；spawn 成功即返回，不等它退出。 */
function launch(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** 把文本写进剪贴板；命令不存在、非零退出或超时都 reject。 */
function copy(text: string, platform: NodeJS.Platform): Promise<void> {
  const argv = clipboardCommand(platform)
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv[1], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('剪贴板命令超时'))
    }, 3000)
    child.once('error', (error: Error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code: number | null) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('剪贴板命令退出码 ' + String(code)))
    })
    child.stdin.end(text)
  })
}

/** 打开本进程 Web GUI；失败依次退化为写剪贴板、打出 URL。 */
export async function openWebGui(
  ctx: Lookup,
  platform: NodeJS.Platform = process.platform,
): Promise<CommandOutcome> {
  const target = resolveTarget(ctx)
  if (target.kind === 'error') return { kind: 'error', text: target.text }
  const shown = new URL(target.url).origin
  try {
    await launch(...openerCommand(platform, target.url))
    return { kind: 'success', text: 'Web GUI 已打开：' + shown }
  } catch (error) {
    try {
      await copy(target.url, platform)
      return { kind: 'success', text: '浏览器打不开（' + reason(error) + '），URL 已复制到剪贴板：' + shown }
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
      description: '打开本进程的 Web GUI（同端口、已登录）',
      handler: () => openWebGui(ctx),
    })
  } catch (error) {
    // 命令名被别的插件占了也不能让 TUI 起不来。
    warn('注册 /' + COMMAND + ' 失败：' + reason(error))
  }
}
