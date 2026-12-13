import { homedir } from 'node:os'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { BLANK_MIN_AGE_DAYS } from './blank.js'
import { createBlankScene } from './blank-scene.js'
import { listProjectionRows, projectionDir } from './orphans.js'
import { readOccupied } from './guards.js'
import { detectLang, makeT } from './i18n.js'
import { createScene, type SceneRuntime } from './scene.js'

/** Cordis 插件名。 */
export const name = 'session-cleanup'

/**
 * 两个硬依赖：命令表（让命令出现）与 scene 表（让命令有界面）。
 * 删除能力不在 inject 里——它是 archive-manager 运行时装到 workspaceRegistry 上的，
 * 取不到时界面内说明，不该让整个插件不激活。
 */
export const inject = ['commands', 'tuiScenes']

/** 命令名，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const COMMAND = 'session-cleanup'
/** scene id，须匹配宿主的 `/^[a-z][a-z0-9_-]*$/u`。 */
export const SCENE_ID = 'session-cleanup'
/** 空会话清理命令：跨工作区，只删满 7 天没动过的空会话。 */
export const BLANK_COMMAND = 'session-blank-cleanup'
export const BLANK_SCENE_ID = 'session-blank-cleanup'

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
    projectionRows: () => listProjectionRows(projectionDir()),
    /**
     * 删一条投影行。
     *
     * 优先走内核的 `sessionProjectionCache.requireTable().delete(key)`——它同时清内存与磁盘。
     * `requireTable` 是 private，运行时才在；取不到就退回删 per-record 文件：投影是纯缓存
     * （内核原话 `never an authority`），删文件最坏只让下次冷读多一次重放。
     */
    projectionRemove: () => {
      const cache = lookup('sessionProjectionCache')
      const requireTable = cache?.requireTable
      if (typeof requireTable === 'function') {
        try {
          const table = requireTable.call(cache)
          const remove = table?.delete
          if (typeof remove === 'function') {
            return async (key: string) => { await remove.call(table, key) }
          }
        } catch { /* 落到删文件 */ }
      }
      const dir = projectionDir()
      return async (key: string) => { await rm(join(dir, key + '.json'), { force: true }) }
    },
  }

  const registerScene = (id: string, title: string, component: (props: any) => unknown): boolean => {
    try {
      ctx.tuiScenes.register({ id, title, component }, ctx)
      return true
    } catch (error) {
      warn('注册 scene ' + id + ' 失败：' + messageOf(error))
      return false
    }
  }

  const cleanupSceneReady = registerScene(SCENE_ID, t('title'), createScene(runtime))
  const blankSceneReady = registerScene(BLANK_SCENE_ID, t('blank-title'), createBlankScene(runtime) as (props: any) => unknown)

  /** 命令只是 scene 的开关：删除能力缺失时说清原因，不让按键静默。 */
  const registerCommand = (command: string, description: string, sceneId: string, ready: boolean): void => {
    try {
      ctx.commands.register({
        name: command,
        description,
        handler: () => {
          if (!ready) return { kind: 'error', text: t('scene-open-failed') }
          try {
            const opened = ctx.tuiScenes.open(sceneId)
            return opened ? { kind: 'success', text: '' } : { kind: 'error', text: t('scene-open-failed') }
          } catch (error) {
            return { kind: 'error', text: messageOf(error) }
          }
        },
      })
    } catch (error) {
      // 命令名被占也不能让 TUI 起不来。
      warn('注册 /' + command + ' 失败：' + messageOf(error))
    }
  }

  registerCommand(COMMAND, t('cmd-description'), SCENE_ID, cleanupSceneReady)
  registerCommand(BLANK_COMMAND, t('cmd-blank-description', { days: BLANK_MIN_AGE_DAYS }), BLANK_SCENE_ID, blankSceneReady)
}
