/**
 * 装配入口：两包合并后的唯一 entry。
 *
 * 只做装配：注册两条命令（`/session-cleanup`、`/sc`）与两棵补全树、注册三个清理屏、注册
 * 提醒路由、挂底栏那一格、把四项设置注册进 dst 的设置页。判定在 `attach/collect.ts` 与
 * `session/` 下，解析在 `commands.ts`，这里不写业务。
 *
 * 每一步都能降级：服务取不到只 `logger.warn`，绝不让 `apply` 抛——宿主不会因为一个清理插件
 * 起不来而赔上整个会话。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { planAttachments, deleteAttachments, sumObjects, type AttachmentPlan, type DeleteResult } from './attach/collect.js'
import { dayOf } from './attach/days.js'
import { createAttachmentScene, type AttachSceneRuntime } from './attach-scene.js'
import { badOutcome, parseInput, renderStatus, usageText, type Domain, type Outcome } from './commands.js'
import { detectLang, makeT } from './i18n.js'
import { withLock } from './lock.js'
import { reminderOf, type BlankCandidates } from './remind.js'
import { readFetchFace, registerRoutes } from './routes.js'
import { Config, readConfig, resolvePaths, SETTINGS_NS, type Paths, type PluginSettings } from './settings.js'
import { migrateLegacy, readState, writeState, type State } from './state.js'
import { refreshField, writeField, FIELD_KEY, type StatusScope } from './status-field.js'
import { registerCommandTrees } from './tree.js'
import { BLANK_MIN_AGE_DAYS, scanBlankSessions, type BlankScan } from './session/blank.js'
import { createBlankScene } from './session/blank-scene.js'
import { readOccupied } from './session/guards.js'
import { createScene, type SceneRuntime } from './session/scene.js'
import { listProjectionRows, projectionDir } from './session/orphans.js'
import { sessionsFromHost, type HostSessions } from './session/host-sessions.js'

/** Cordis 插件名；与 entry id 同拼写。 */
export const name = 'session-cleanup'

/**
 * 唯一的硬依赖是命令表。`tuiScenes` 改成运行时现取：没有 dst（纯 web profile）时插件仍要
 * 激活——提醒路由与 web 设置块都属于 web 面，不该因为没有 TUI 就整包不激活。
 */
export const inject = ['commands']

/** 完整命令名，须匹配宿主 `/^[a-z][a-z0-9_-]*$/u`。 */
export const COMMAND = 'session-cleanup'
/** 短名；用户要的 `/sc` 域。 */
export const SHORT = 'sc'

export const SCENE_SESSION = 'session-cleanup'
export const SCENE_BLANK = 'session-blank-cleanup'
export const SCENE_ATTACH = 'attachment-cleanup'

/** 启动后等这么久再刷底栏，避开启动高峰。 */
export const START_DELAY_MS = 3_000
/** 轮询间隔：dst 保存设置后不会通知插件，靠它把新值带到底栏。 */
export const POLL_MS = 60_000

/** 宿主上下文的最小面。 */
interface PluginContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: (scope?: unknown) => void): unknown
  effect?(callback: () => () => void): unknown
  logger?: { warn?(message: string): void; info?(message: string): void }
}

function warn(ctx: PluginContext, message: string): void {
  try {
    ctx.logger?.warn?.('session-cleanup: ' + message)
  } catch {
    // 日志失败不影响主流程。
  }
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 锁被别的实例占着时的统一回执。 */
const LOCK_BUSY = '另一个 DSH 实例正在写状态，这次没动。稍后再试。'

/** 把宿主给的会话摘要换算成空会话候选的汇总。 */
function candidatesOf(input: HostSessions, blankDays: number): BlankCandidates {
  if (input.summaries.length === 0) return { count: 0, oldestAgeDays: null }
  const scan: BlankScan = scanBlankSessions({
    sessions: input.summaries,
    now: Date.now(),
    currentSessionId: input.currentSessionId,
    minAgeDays: blankDays,
  })
  if (scan.count === 0) return { count: 0, oldestAgeDays: null }
  const oldest = Math.min(...scan.groups.map((group) => group.oldestAt))
  return {
    count: scan.count,
    oldestAgeDays: Number.isFinite(oldest) ? Math.max(0, Math.floor((Date.now() - oldest) / 86_400_000)) : null,
  }
}

/** 插件的 Config：四项可配项都声明成 volatile，改设置原地生效。 */
export { Config }

export function apply(ctx: unknown, config?: unknown): void {
  const context = ctx as PluginContext
  const paths: Paths = resolvePaths()
  const langOf = (): ReturnType<typeof detectLang> => detectLang()
  /** 设置快照：每次现读 Config 的 volatile 字段，拿到的是活值。 */
  const settingsNow = (): PluginSettings => readConfig(config)

  /** 底栏服务的写入口：依赖就绪后由 inject 换成注入后的子 ctx。 */
  let statusScope = context as unknown as StatusScope
  /** 装配期诊断行；正常时为空串，不占位。 */
  const notes = { status: '', settings: '' }
  /** 空会话候选缓存：底栏与路由共用，60 秒刷一次。 */
  let candidates: BlankCandidates = { count: 0, oldestAgeDays: null }
  /** 会话总数（status 里那一行）；取不到就 0。 */
  let sessionTotal = 0

  /** 刷底栏：现读设置与记账，再按两面的天数挑一条。 */
  const refresh = (): void => {
    try {
      const settings = settingsNow()
      const state = readState(paths)
      const t = makeT(langOf())
      const reminder = reminderOf(t, settings, state, dayOf(new Date()), candidates)
      notes.status = refreshField(statusScope, reminder, context)
    } catch (error) {
      notes.status = '底栏：' + reason(error)
    }
  }

  /** 重算空会话候选；宿主给不出列表时保持旧值。 */
  const reloadCandidates = async (): Promise<void> => {
    try {
      const host = await sessionsFromHost(context, paths.tuiHome)
      candidates = candidatesOf(host, settingsNow().blankDays)
      sessionTotal = host.summaries.length
    } catch (error) {
      warn(context, '读会话列表失败：' + reason(error))
    }
  }

  // 迁移只发生一次：旧 ~/.dsh-cleanup/settings.json 的四条记账搬过来。
  void (async () => {
    try {
      const result = await migrateLegacy(paths)
      if (!result.migrated) return
      if (result.legacyDays !== null) {
        // 旧 cleanDays 不是默认值：写进 Config 的 candidateDays。走官方 configEditor，
        // 不直接改 profile patch（红线：配置只经 configEditor 写）。
        let editor: { edit?: (entry: unknown, change: (raw: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) => Promise<unknown> } | undefined
        try {
          editor = context.get('configEditor') as typeof editor
        } catch {
          editor = undefined
        }
        const fiber = (context as { fiber?: { entry?: unknown } }).fiber
        const target = fiber?.entry ?? fiber
        if (typeof editor?.edit === 'function' && target !== undefined) {
          try {
            await editor.edit(target, (raw) => ({ ...raw, candidateDays: result.legacyDays as number }))
          } catch (error) {
            notes.settings = '迁移：旧阈值没有搬到新设置（' + reason(error) + '）'
          }
        } else {
          notes.settings = '迁移：configEditor 不在，旧阈值没有搬过去'
        }
      }
      refresh()
    } catch (error) {
      warn(context, '迁移旧记账失败：' + reason(error))
    }
  })()

  const lookup = (serviceName: string): unknown => {
    try { return context.get(serviceName) } catch { return undefined }
  }

  /** archive-manager 的删除；没挂上就是 undefined，由界面说明而不是静默。 */
  const deleteSessionOf = (): ((id: string) => Promise<unknown>) | undefined => {
    const registry = lookup('workspaceRegistry') as { deleteSession?: unknown } | undefined
    const remove = registry?.deleteSession
    if (typeof remove !== 'function') return undefined
    return (id: string) => Promise.resolve((remove as (value: string) => unknown).call(registry, id))
  }

  /** 本进程内还在跑的会话：删它会抽掉正在写的日志。 */
  const runningOf = (id: string): boolean => {
    const sessions = lookup('sessions') as { get?: unknown } | undefined
    const get = sessions?.get
    if (typeof get !== 'function') return false
    let live: any
    try { live = (get as (value: string) => unknown).call(sessions, id) } catch { return false }
    if (live === undefined || live === null) return false
    return live.busy === true
      || live.running === true
      || live.status === 'running'
      || live.status === 'ongoing'
      || live.session?.running === true
      || live.session?.status === 'running'
  }

  const tuiHome = process.env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui')
  const mountsPath = join(tuiHome, 'session-mounts.json')

  const sceneRuntime: SceneRuntime = {
    langOf,
    deleteSession: deleteSessionOf,
    runningOf,
    readOccupied: () => readOccupied(mountsPath),
    notify: (text) => {
      try { (context as { tuiToast?: { show?: (value: string) => unknown } }).tuiToast?.show?.(text) } catch { /* toast 不可用不影响删除结果 */ }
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
      const cache = lookup('sessionProjectionCache') as { requireTable?: unknown } | undefined
      const requireTable = cache?.requireTable
      if (typeof requireTable === 'function') {
        try {
          const table = (requireTable as () => unknown).call(cache) as { delete?: unknown } | undefined
          const remove = table?.delete
          if (typeof remove === 'function') {
            return async (key: string) => { await (remove as (value: string) => unknown).call(table, key) }
          }
        } catch { /* 落到删文件 */ }
      }
      const dir = projectionDir()
      return async (key: string) => { await rm(join(dir, key + '.json'), { force: true }) }
    },
    blankDays: () => settingsNow().blankDays,
    /** 空会话清理跑完后记一笔：提醒与 status 的「上次清理空会话」都靠它。 */
    recordBlankCleanup: async () => {
      const done = await withLock(paths.lock, undefined, async () => {
        const state = readState(paths)
        await writeState(paths, { ...state, lastBlankCleanupAt: dayOf(new Date()) })
        return true
      })
      if (done === null) warn(context, LOCK_BUSY)
      refresh()
    },
  }

  /** 记一次附件清理：写上次清理日与结果摘要。失败不打断界面。 */
  const recordRun = async (result: DeleteResult, seconds: number): Promise<void> => {
    const done = await withLock(paths.lock, undefined, async () => {
      const state: State = readState(paths)
      await writeState(paths, {
        ...state,
        lastCleanupAt: dayOf(new Date()),
        lastRun: {
          day: dayOf(new Date()),
          deleted: result.deleted.length,
          bytes: result.bytes,
          failed: result.failed.length,
          seconds,
        },
      })
      return true
    })
    if (done === null) warn(context, LOCK_BUSY)
  }

  const attachRuntime: AttachSceneRuntime = {
    ...sceneRuntime,
    candidateDays: () => settingsNow().candidateDays,
    plan: async (options) => {
      const settings = settingsNow()
      const plan = await planAttachments(settings.candidateDays, {
        dshHome: paths.dshHome,
        signal: options.signal,
        onProgress: (progress) => options.onProgress({ done: progress.done, total: progress.total }),
      })
      if (plan.scan.filesFail > 0) {
        // 引用源读不全：一个都不删。把原因抛给界面，由它红字说明。
        throw new Error(makeT(langOf())('attach-aborted', { count: plan.scan.filesFail }))
      }
      return plan
    },
    remove: (ids, plan: AttachmentPlan) => deleteAttachments(ids, plan),
    recordRun,
  }

  /** 场景服务由运行时 inject 拿到；没有 dst 时保持 null，三个清理域因此回 error。 */
  let scenes: { register(descriptor: unknown, identity: unknown): unknown; open(id: string): boolean } | null = null
  let scenesReady = false

  const registerScene = (id: string, title: string, component: (props: any) => unknown): boolean => {
    if (scenes === null) return false
    try {
      scenes.register({ id, title, component }, context)
      return true
    } catch (error) {
      warn(context, '注册 scene ' + id + ' 失败：' + reason(error))
      return false
    }
  }

  const t0 = makeT(langOf())
  context.inject(['tuiScenes'], (scope) => {
    try {
      // 两条路都试：属性访问拿到的才是服务本体，`get()` 在依赖刚就绪时可能只给一个壳。
      const holder = (scope ?? context) as { tuiScenes?: unknown; get?(name: string): unknown }
      let candidate: unknown = holder.tuiScenes
      if (candidate === undefined && typeof holder.get === 'function') {
        try { candidate = holder.get('tuiScenes') } catch { candidate = undefined }
      }
      if (candidate === null || candidate === undefined || typeof candidate !== 'object') return
      const service = candidate as { register?: unknown; open?: unknown }
      if (typeof service.register !== 'function' || typeof service.open !== 'function') return
      scenes = service as typeof scenes
      scenesReady = registerScene(SCENE_SESSION, t0('title'), createScene(sceneRuntime) as (props: any) => unknown)
        && registerScene(SCENE_BLANK, t0('blank-title'), createBlankScene(sceneRuntime) as (props: any) => unknown)
        && registerScene(SCENE_ATTACH, t0('attach-title'), createAttachmentScene(attachRuntime) as (props: any) => unknown)
    } catch (error) {
      scenesReady = false
      warn(context, '注册 scene 失败：' + reason(error))
    }
  })

  // 树必须在 apply 的同步激活上下文里注册（DST 用 AsyncLocalStorage 认激活期）；
  // 服务来得晚时 tree.ts 自己会挂 inject 兜底。
  const tree = registerCommandTrees(
    context as unknown as Parameters<typeof registerCommandTrees>[0],
    [COMMAND, SHORT],
    [
      { name: 'session', description: t0('tree-session') },
      { name: 'blank-session', description: t0('tree-blank-session') },
      { name: 'attachment', description: t0('tree-attachment') },
      { name: 'status', description: t0('tree-status') },
    ],
  )

  /** `status` 域：现读设置与记账，不扫日志。 */
  const openStatus = async (): Promise<Outcome> => {
    const settings = settingsNow()
    const warnings: readonly string[] = []
    const state = readState(paths)
    const t = makeT(langOf())
    const reminder = reminderOf(t, settings, state, dayOf(new Date()), candidates)
    const objects = await sumObjects(join(paths.dshHome, 'attachments', 'v1', 'objects'))
    const outcome = renderStatus(t, { settings, state, reminder, objects, blank: candidates, sessions: { total: sessionTotal }, today: dayOf(new Date()), warnings, notes: [tree.status(), notes.settings, notes.status] })
    if (outcome.kind === 'error') return outcome
    return { kind: 'success', text: outcome.text }
  }

  const openScene = (sceneId: string): Outcome => {
    if (!scenesReady || scenes === null) return { kind: 'error', text: makeT(langOf())('scene-open-failed') }
    try {
      const opened = scenes.open(sceneId)
      return opened ? { kind: 'success', text: '' } : { kind: 'error', text: makeT(langOf())('scene-open-failed') }
    } catch (error) {
      return { kind: 'error', text: reason(error) }
    }
  }

  const handle = async (raw: string): Promise<Outcome> => {
    const t = makeT(langOf())
    const usage = usageText(t, COMMAND, SHORT, settingsNow().blankDays)
    const parsed = parseInput(raw)
    if (parsed.op === 'bad') return badOutcome(t, parsed.message, usage)
    const domain: Domain = parsed.domain
    if (domain === 'status') return openStatus()
    if (domain === 'session') return openScene(SCENE_SESSION)
    if (domain === 'blank-session') return openScene(SCENE_BLANK)
    return openScene(SCENE_ATTACH)
  }

  /** 命令只是屏的开关：界面缺了要说清原因，不让按键静默。 */
  const registerCommand = (command: string, description: string): void => {
    try {
      (context as unknown as { commands: { register(definition: unknown): () => void } }).commands.register({
        name: command,
        description,
        input: { hint: '<session | blank-session | attachment | status>' },
        handler: async (invocation: { rawInput: string }) => {
          try {
            const outcome = await handle(invocation.rawInput)
            return outcome.kind === 'error'
              ? { kind: 'error' as const, text: outcome.text }
              : { kind: 'success' as const, text: outcome.text }
          } catch (error) {
            return { kind: 'error' as const, text: reason(error) }
          }
        },
      })
    } catch (error) {
      // 命令名被占也不能让 TUI 起不来。
      warn(context, '注册 /' + command + ' 失败：' + reason(error))
    }
  }

  registerCommand(COMMAND, t0('cmd-description'))
  registerCommand(SHORT, t0('cmd-description-short', { cmd: COMMAND }))

  context.effect?.(() => () => {
    const stop = tree.dispose()
    if (stop !== null) stop()
    // 卸载后底栏不能留没人认领的格子。
    try {
      writeField(statusScope, FIELD_KEY, undefined, 'dim', '插件已卸载', context)
    } catch {
      // 清不掉只影响这一格，不影响卸载。
    }
  })

  context.inject(['tuiStatus'], (scope) => {
    if (scope !== undefined && scope !== null) statusScope = scope as StatusScope
    refresh()
  })

  context.inject(['connection'], () => {
    const face = readFetchFace(context as unknown as { get(name: string): unknown })
    if (face === null) {
      warn(context, 'connection 服务在册但没有 fetch.register，客户端提醒路由未注册')
      return
    }
    try {
      const dispose = registerRoutes(face, paths, {
        settings: settingsNow,
        blankCandidates: async () => candidates,
        lang: langOf,
      })
      context.effect?.(() => dispose)
    } catch (error) {
      warn(context, '注册提醒路由失败：' + reason(error))
    }
  })

  // dst 的设置页：声明式注册一节，表单由 dst 渲染，保存走 Host 的 settings 服务。
  // 必须在活的 fiber 的 effect 里注册；`tuiSettingsSections` 缺失时整块跳过（旧宿主）。
  context.inject(['tuiSettingsSections'], (scope) => {
    try {
      const child = (scope ?? context) as {
        effect?: (callback: () => () => void) => unknown
        tuiSettingsSections?: { register?: (section: unknown) => unknown }
      }
      const t = makeT(langOf())
      const register = (): void => {
        try {
          child.tuiSettingsSections?.register?.({
            ns: SETTINGS_NS,
            title: t('settings-title'),
            fields: [
              { path: ['candidateDays'], label: t('settings-candidate'), hint: t('settings-hint-candidate'), kind: 'number' },
              { path: ['blankDays'], label: t('settings-blank'), hint: t('settings-hint-blank'), kind: 'number' },
              { path: ['attachmentRemind'], label: t('settings-attach-remind'), hint: t('settings-hint-attach-remind'), kind: 'boolean' },
              { path: ['blankRemind'], label: t('settings-blank-remind'), hint: t('settings-hint-blank-remind'), kind: 'boolean' },
            ],
          })
        } catch (error) {
          notes.settings = '设置页：' + reason(error)
        }
      }
      if (typeof child.effect === 'function') child.effect(() => { register(); return () => undefined })
      else register()
    } catch (error) {
      notes.settings = '设置页：' + reason(error)
    }
  })

  context.inject(['loader'], () => {
    void (async () => {
      try {
        await (context as { loader?: { await(): Promise<void> } }).loader?.await()
      } catch {
        // 等不到启动完成就照常刷：底栏读的是几个几百字节的小文件。
      }
      await reloadCandidates()
      refresh()
      const timer = setTimeout(() => { void reloadCandidates().then(refresh) }, START_DELAY_MS)
      timer.unref?.()
      const poll = setInterval(() => { refresh() }, POLL_MS)
      poll.unref?.()
      try {
        context.effect?.(() => () => { clearTimeout(timer); clearInterval(poll) })
      } catch {
        // 过了激活期就只靠 unref，不拖住进程退出。
      }
    })()
  })
}
