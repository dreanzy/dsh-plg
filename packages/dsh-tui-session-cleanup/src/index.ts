import { homedir } from 'node:os'
import { join } from 'node:path'
import { readOccupied } from './guards.js'
import { detectLang, makeT } from './i18n.js'
import { createScene, type SceneRuntime } from './scene.js'

/** Cordis 插件名。 */
export const name = 'session-cleanup'

/**
 * 两个硬依赖：命令表（让 `/session-cleanup` 出现）与 scene 表（让命令有界面）。
 * 删除能力不在 inject 里——它是 archive-manager 运行时装到 workspaceRegistry 上的，
 * 取不到时界面内说明，不该让整个插件不激活。
 */
export const inject = ['commands', 'tuiScenes']

/** 命令名，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const COMMAND = 'session-cleanup'
/** scene id，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const SCENE_ID = 'session-cleanup'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function apply(ctx: any): void {
  const warn = (message: string): void => {
    try { ctx.logger?.warn?.('session-cleanup: ' + message) } catch { /* 日志失败不影响主流程 */ }
  }

  const t = makeT(detectLang())
  const tuiHome = process.env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui')
  const mountsPath = join(tuiHome, 'session-mounts.json')

  /** 取一个可选服务；宿主对取不到的已声明服务会抛，不是返回 undefined。 */
  const lookup = (serviceName: string): any => {
    try { return ctx.get(serviceName) } catch { return undefined }
  }

  /** archive-manager 的删除；没挂上就是 undefined，由界面说明而不是静默。 */
  const deleteSessionOf = (): ((id: string) => Promise<unknown>) | undefined => {
    const registry = lookup('workspaceRegistry')
    const remove = registry?.deleteSession
    if (typeof remove !== 'function') return undefined
    return (id: string) => Promise.resolve(remove.call(registry, id))
  }

  /** 本进程内还在跑的会话：删它会抽掉正在写的日志。 */
  const runningOf = (id: string): boolean => {
    const sessions = lookup('sessions')
    const get = sessions?.get
    if (typeof get !== 'function') return false
    let live: any
    try { live = get.call(sessions, id) } catch { return false }
    if (live === undefined || live === null) return false
    return live.busy === true
      || live.running === true
      || live.status === 'running'
      || live.status === 'ongoing'
      || live.session?.running === true
      || live.session?.status === 'running'
  }

  const runtime: SceneRuntime = {
    langOf: () => detectLang(),
    deleteSession: deleteSessionOf,
    runningOf,
    readOccupied: () => readOccupied(mountsPath),
    notify: (text) => {
      try { ctx.tuiToast?.show?.(text) } catch { /* toast 不可用不影响删除结果 */ }
    },
    now: () => Date.now(),
  }

  let sceneReady = false
  try {
    ctx.tuiScenes.register({ id: SCENE_ID, title: t('title'), component: createScene(runtime) }, ctx)
    sceneReady = true
  } catch (error) {
    warn('注册 scene 失败：' + messageOf(error))
  }

  try {
    ctx.commands.register({
      name: COMMAND,
      description: t('cmd-description'),
      handler: () => {
        if (!sceneReady) return { kind: 'error', text: t('scene-open-failed') }
        try {
          const opened = ctx.tuiScenes.open(SCENE_ID)
          return opened ? { kind: 'success', text: '' } : { kind: 'error', text: t('scene-open-failed') }
        } catch (error) {
          return { kind: 'error', text: messageOf(error) }
        }
      },
    })
  } catch (error) {
    // 命令名被占也不能让 TUI 起不来。
    warn('注册 /' + COMMAND + ' 失败：' + messageOf(error))
  }
}
