/**
 * 孤儿附件清理插件的装配入口。
 *
 * 只做四件装配：注册 `/attachment-cleanup`、挂 DST 补全树、注册客户端提醒路由、启动后刷一次 TUI
 * 底栏字段。判定与搬移在 `collect.ts`，命令解析在 `command.ts`——这里不写业务。
 *
 * 不碰 `@deepseek-ai/dsh-attachment-local`：那是 npm 包，加 GC 会与升级冲突，而且
 * 销毁不可逆。本插件只**搬移**，`.dsh-cleanup` 里的批次目录剪回去就复原（ADR-0028）。
 */

import { dayOf } from './days.js'
import { USAGE, parseInput, renderStatus, setOption, type Outcome } from './command.js'
import { LOCK_WAIT_MS, withLock } from './lock.js'
import { readFetchFace, registerRoutes } from './routes.js'
import { readSettings, resolvePaths, type Paths } from './settings.js'
import { FIELD_KEY, refreshStatus, writeField, type StatusScope } from './status.js'
import { startCleanup, type StartResult } from './run.js'
import { registerCommandTrees } from './tree.js'

/** Cordis 插件名。 */
export const name = 'attachment-cleanup'
/** 命令注册表是唯一硬依赖；其余服务按需现取，取不到只降级。 */
export const inject = ['commands']

/**
 * 命令名，须匹配宿主 `/^[a-z][a-z0-9_-]*$/u`。
 *
 * 用完整拼写，不用缩写（ADR-0029）。它同时是 DST 补全树的 root：apply 把它传给
 * `registerCommandTrees`，所以 Tab 候选跟着命令名走，不会有第二份硬编码。
 */
export const COMMAND = 'attachment-cleanup'
/** 启动后等这么久再刷底栏，避开启动高峰。 */
export const START_DELAY_MS = 3_000

/** 宿主上下文的最小面。 */
interface PluginContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: (scope?: unknown) => void): unknown
  effect?(callback: () => () => void): unknown
  logger?: { warn?(message: string): void; info?(message: string): void }
}

function warn(ctx: PluginContext, message: string): void {
  try {
    ctx.logger?.warn?.('attachment-cleanup: ' + message)
  } catch {
    // 日志失败不影响主流程。
  }
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 锁被别的实例占着时的统一回执；`set` 与 `now` 都可能撞上。 */
const LOCK_BUSY = '另一个 DSH 实例正在清理或写设置，这次没动。稍后再试。'

/** `/attachment-cleanup` 的全部行为。`start` 是装配层给的异步启动器（扫描要 7 秒，不能等）。 */
export async function handleCommand(
  paths: Paths,
  raw: string,
  signal: AbortSignal | undefined,
  now: Date = new Date(),
  notes: readonly string[] = [],
  start?: () => StartResult,
): Promise<Outcome> {
  const parsed = parseInput(raw)
  switch (parsed.op) {
    case 'help':
      return { kind: 'success', text: USAGE }
    case 'bad':
      return { kind: 'error', text: `${parsed.message}\n\n${USAGE}` }
    case 'status':
      return renderStatus(paths, now, notes)
    case 'set': {
      // 业务异常在锁内就地转成回执：`withLock` 的 catch 只负责「锁拿不到」。
      const done = await withLock(paths, signal, async () => {
        try {
          return await setOption(paths, readSettings(paths.settings).settings, parsed.key, parsed.value)
        } catch (error) {
          return { kind: 'error' as const, text: `写设置失败：${reason(error)}` }
        }
      })
      if (done === null) return { kind: 'error', text: LOCK_BUSY }
      return done
    }
    case 'run': {
      // 扫描要 7 秒上下；等它就是在卡界面。装配层给的 `start` 立即返回，后台跑。
      if (start === undefined) return { kind: 'error', text: '清理入口没有装配，这个环境只读' }
      return start()
    }
    default:
      return { kind: 'success', text: USAGE }
  }
}

export function apply(ctx: unknown): void {
  const context = ctx as PluginContext
  const paths = resolvePaths()

  /** 底栏服务的写入口：依赖就绪后由 inject 换成注入后的子 ctx。 */
  let statusScope = context as unknown as StatusScope
  /** `/attachment-cleanup` 输出末尾的诊断行；空串表示一切正常，不占位。 */
  let statusNote = ''

  /** 刷底栏字段：启动一次、每次清理后再刷。 */
  const refresh = (): void => {
    try {
      statusNote = refreshStatus(statusScope, paths, dayOf(new Date()))
    } catch (error) {
      statusNote = '底栏：' + reason(error)
    }
  }

  // 树必须在 apply 的同步激活上下文里注册（DST 用 AsyncLocalStorage 认激活期）。
  // 释放时再求值：服务可能随后才挂上，由兜底补注册。
  const tree = registerCommandTrees(context, paths, COMMAND)
  context.effect?.(() => () => {
    const stop = tree.dispose()
    if (stop !== null) stop()
    // 卸载后底栏不能留没人认领的格子。
    try {
      writeField(statusScope, FIELD_KEY, undefined, 'dim', '插件已卸载')
    } catch {
      // 清不掉只影响这一格，不影响卸载。
    }
  })

  try {
    const dispose = (context as unknown as { commands: { register(definition: unknown): () => void } }).commands.register({
      name: COMMAND,
      description: '清理无人引用的孤儿附件：搬进 ~/.dsh-cleanup，按天数回收',
      input: { hint: '<now | set clean|destroy|remind <值> | status>' },
      handler: async (invocation: { rawInput: string; signal: AbortSignal }) => {
        const outcome = await handleCommand(
          paths,
          invocation.rawInput,
          invocation.signal,
          new Date(),
          [tree.status(), statusNote],
          () => startCleanup({ paths, scope: () => statusScope }),
        )
        if (outcome.kind === 'error') return { kind: 'error' as const, text: outcome.text }
        // `now` 的结果由后台自己 flash 到底栏；这里再刷一次会把它盖掉。
        if (parseInput(invocation.rawInput).op !== 'run') refresh()
        return { kind: 'success' as const, text: outcome.text }
      },
    })
    context.effect?.(() => dispose)
  } catch (error) {
    // 命令名被别的插件占了也不能让会话起不来。
    warn(context, '注册 /' + COMMAND + ' 失败：' + reason(error))
  }

  context.inject(['tuiStatus'], (scope) => {
    if (scope !== undefined && scope !== null) statusScope = scope as StatusScope
    refresh()
  })

  context.inject(['connection'], () => {
    const face = readFetchFace(context)
    if (face === null) {
      warn(context, 'connection 服务在册但没有 fetch.register，客户端提醒路由未注册')
      return
    }
    try {
      const dispose = registerRoutes(face, paths)
      context.effect?.(() => dispose)
    } catch (error) {
      warn(context, '注册提醒路由失败：' + reason(error))
    }
  })

  context.inject(['loader'], () => {
    void (async () => {
      try {
        await (context as { loader?: { await(): Promise<void> } }).loader?.await()
      } catch {
        // 等不到启动完成就照常刷：底栏字段读的是一个几百字节的小文件。
      }
      const timer = setTimeout(refresh, START_DELAY_MS)
      timer.unref?.()
      try {
        context.effect?.(() => () => clearTimeout(timer))
      } catch {
        // 过了激活期就只靠 unref，不拖住进程退出。
      }
    })()
  })
}
