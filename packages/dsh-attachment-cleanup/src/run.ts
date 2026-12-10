/**
 * 一次清理的「启动器」：命令立刻返回，扫描与搬移在后台跑。
 *
 * 为什么不让命令等结果：全量扫描本机 7 秒上下，命令回执要等 handler 的 Promise，
 * 那 7 秒里界面完全没有反馈，看起来像卡死。改成两段——
 * 1. handler 立即返回「已开始」；
 * 2. 后台把进度写进 dsh-tui 底栏（`附件 扫描 42%`），结束后写 `last-run.json`，
 *    `/attachment-cleanup` 的状态行读它显示上一轮结果。
 *
 * 代价是 `/attachment-cleanup now` 的回执里看不到数字，必须回头打 `/attachment-cleanup`——所以上次结果要落盘。
 */

import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { dayOf } from './days.js'
import { applyCleanup, planCleanup } from './collect.js'
import { withLock } from './lock.js'
import { readSettings, writeSettings, type Paths } from './settings.js'
import { clearProgress, progressField, refreshStatus, writeField, FIELD_KEY, type StatusScope, type Tone } from './status.js'

/** 进度写底栏的最短间隔；扫描按文件回调，不节流会把 UI 通道打满。 */
const PROGRESS_INTERVAL_MS = 300
/** 结果在底栏停留多久再恢复成日常状态。 */
const RESULT_FLASH_MS = 10_000

/** 上一次 flash 的定时器：新的一轮会顶掉旧的，避免两条结果打架。 */
let flashTimer: NodeJS.Timeout | null = null

/**
 * 把结果临时顶到**提示字段**上。
 *
 * 命令回执返回后就没有第二次说话的机会了，底栏是唯一还能变的地方；停几秒再交回给
 * `refreshStatus`，免得一个临时结果长期占着。
 */
interface Flash {
  readonly text: string
  readonly tone: Tone
  readonly detail: string
}

function flashResult(scope: StatusScope, flash: Flash, after: () => void): void {
  if (flashTimer !== null) clearTimeout(flashTimer)
  writeField(scope, FIELD_KEY, flash.text, flash.tone, flash.detail)
  flashTimer = setTimeout(() => {
    flashTimer = null
    after()
  }, RESULT_FLASH_MS)
  flashTimer.unref?.()
}

/** 上一轮清理的摘要，落在清理根下。 */
export interface LastRun {
  readonly version: number
  readonly at: string
  /** 本地日历日。 */
  readonly day: string
  readonly ok: boolean
  readonly moved: number
  readonly bytes: number
  readonly removed: number
  readonly orphans: number
  readonly objects: number
  readonly filesFail: number
  readonly seconds: number
  readonly message: string
}

export interface CleanupRunnerOptions {
  readonly paths: Paths
  /** 底栏服务的入口；inject 就绪后会换成子 ctx，所以每次取。 */
  readonly scope: () => StatusScope
  readonly now?: Date
}

export interface StartResult {
  readonly kind: 'success' | 'error'
  readonly text: string
}

export function lastRunPath(paths: Paths): string {
  return join(paths.root, 'last-run.json')
}

/** 读上一轮摘要；没有或不合法都返回 null。 */
export async function readLastRun(paths: Paths): Promise<LastRun | null> {
  let text: string
  try {
    text = await readFile(lastRunPath(paths), 'utf8')
  } catch {
    return null
  }
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    if (typeof parsed['day'] !== 'string' || typeof parsed['ok'] !== 'boolean') return null
    // 手改过的文件也能读：缺的数值字段按 0 处理，不让 `toFixed` 抛。
    return {
      version: typeof parsed['version'] === 'number' ? parsed['version'] : 1,
      at: typeof parsed['at'] === 'string' ? parsed['at'] : '',
      day: parsed['day'],
      ok: parsed['ok'],
      moved: typeof parsed['moved'] === 'number' ? parsed['moved'] : 0,
      bytes: typeof parsed['bytes'] === 'number' ? parsed['bytes'] : 0,
      removed: typeof parsed['removed'] === 'number' ? parsed['removed'] : 0,
      orphans: typeof parsed['orphans'] === 'number' ? parsed['orphans'] : 0,
      objects: typeof parsed['objects'] === 'number' ? parsed['objects'] : 0,
      filesFail: typeof parsed['filesFail'] === 'number' ? parsed['filesFail'] : 0,
      seconds: typeof parsed['seconds'] === 'number' ? parsed['seconds'] : 0,
      message: typeof parsed['message'] === 'string' ? parsed['message'] : '',
    }
  } catch {
    return null
  }
}

async function writeLastRun(paths: Paths, run: LastRun): Promise<void> {
  await writeFileAtomic(lastRunPath(paths), JSON.stringify(run, null, 2) + '\n', { mode: 0o600, dirMode: 0o700 })
}

/** 同一进程内只允许一轮在跑；跨进程由 `withLock` 兜。 */
let running = false

/** 是否有一轮正在跑。 */
export function isRunning(): boolean {
  return running
}

function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1)
}

/** 启动一轮清理并立刻返回；结果写进 `last-run.json` 与底栏。 */
export function startCleanup(options: CleanupRunnerOptions): StartResult {
  if (running) return { kind: 'error', text: '上一轮清理还在跑，等它结束（底栏有进度）' }
  running = true
  const now = options.now ?? new Date()
  const paths = options.paths

  void (async () => {
    const startedAt = Date.now()
    let lastProgressAt = 0
    /** 结束时顶到底栏的那一句；三种结局各写各的。 */
    let flash: Flash = { text: '附件 清理完成', tone: 'success', detail: '' }

    try {
      const locked = await withLock(paths, undefined, async () => {
        const { settings } = readSettings(paths.settings)
        // 先把 0% 顶上去：walk 出文件总数还要一会儿，这段时间也该看见「在扫」。
        progressField(options.scope(), 0, 1)
        const plan = await planCleanup(settings, {
          dshHome: paths.dshHome,
          cleanupRoot: paths.root,
          now,
          onProgress: (progress) => {
            const stamp = Date.now()
            if (stamp - lastProgressAt < PROGRESS_INTERVAL_MS) return
            lastProgressAt = stamp
            progressField(options.scope(), progress.done, progress.total)
          },
        })
        if (plan.scan.filesFail > 0) {
          const message = [
            `清理中止：${String(plan.scan.filesFail)} 个引用源读不出来，孤儿判定不可信，一个文件都没动`,
            ...plan.scan.failed.slice(0, 5).map((path) => `  ${path}`),
          ].join('\n')
          await writeLastRun(paths, {
            version: 1,
            at: new Date().toISOString(),
            day: dayOf(now),
            ok: false,
            moved: 0,
            bytes: 0,
            removed: 0,
            orphans: plan.orphans.length,
            objects: plan.objects.count,
            filesFail: plan.scan.filesFail,
            seconds: (Date.now() - startedAt) / 1000,
            message,
          })
          flash = {
            text: '附件 清理失败',
            tone: 'error',
            detail: `${String(plan.scan.filesFail)} 个引用源读不出来，一个文件都没动`,
          }
          return
        }

        const result = await applyCleanup(plan, settings, { dshHome: paths.dshHome, cleanupRoot: paths.root, now })
        const bytes = result.moved.reduce((sum, entry) => sum + entry.bytes, 0)
        await writeSettings(paths.settings, { ...settings, lastCleanupAt: dayOf(now) })
        const lines = [
          `对象 ${String(plan.objects.count)} 个 / ${mb(plan.objects.bytes)} MB；strong ${String(plan.scan.strong.size)} · suspect ${String(plan.scan.suspect.size)}`,
          `孤儿 ${String(plan.orphans.length)} 个 / ${mb(plan.orphansBytes)} MB（清理天数 ${String(settings.cleanDays)}）`,
          result.batch === null
            ? '没有可搬的孤儿'
            : `已搬 ${String(result.moved.length)} 个 / ${mb(bytes)} MB → ${result.batch}`,
          result.removed.length === 0 ? '没有超期批次' : `已销毁过期批次 ${String(result.removed.length)} 个：${result.removed.slice(0, 5).join('、')}`,
          ...result.skipped.slice(0, 3).map((entry) => `跳过 ${entry.rel}（${entry.reason}）`),
          ...result.errors,
        ]
        await writeLastRun(paths, {
          version: 1,
          at: new Date().toISOString(),
          day: dayOf(now),
          ok: true,
          moved: result.moved.length,
          bytes,
          removed: result.removed.length,
          orphans: plan.orphans.length,
          objects: plan.objects.count,
          filesFail: 0,
          seconds: (Date.now() - startedAt) / 1000,
          message: lines.join('\n'),
        })

        const moved = result.moved.length === 0 ? '无孤儿' : `搬${String(result.moved.length)}个`
        const removed = result.removed.length === 0 ? '' : `·销毁${String(result.removed.length)}`
        flash = {
          text: `附件 ${moved}${removed}`,
          tone: result.moved.length === 0 && result.removed.length === 0 ? 'dim' : 'success',
          detail: `用时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒；输入 /attachment-cleanup 看详情`,
        }
      })
      if (locked === null) {
        flash = { text: '附件 未清理', tone: 'warning', detail: '另一个实例正在清理，这轮没跑' }
      }
    } catch (error) {
      flash = {
        text: '附件 清理失败',
        tone: 'error',
        detail: error instanceof Error ? error.message : String(error),
      }
    } finally {
      running = false
      const scope = options.scope()
      // 进度字段先撤，结果顶到提示字段上——两个字段各管各的，不互相覆盖。
      clearProgress(scope)
      flashResult(scope, flash, () => {
        try {
          refreshStatus(scope, paths, dayOf(new Date()))
        } catch {
          // 恢复失败不影响已经落盘的结果。
        }
      })
    }
  })()

  return {
    kind: 'success',
    text: '已开始清理：正在扫描引用，进度写进 TUI 底栏。跑完打 /attachment-cleanup 看结果。',
  }
}
