/**
 * 清理本身：判定 → 搬移 → 删超期批次。
 *
 * 三件事分开做，是因为它们的风险不同：判定只读，搬移可回滚（搬进 `~/.dsh-cleanup`
 * 的时间目录，原地剪回去就复原），销毁不可逆（所以只销毁名字里带时间的批次目录，
 * 而且默认要 30 天）。
 *
 * 安全垫：mtime 距今不到 1 小时的对象一律不动。活会话的引用本来就在日志里，
 * 理论上下会被判孤儿；但日志还没落盘的那个窗口里，刚落盘的附件没有引用可查。
 */

import { copyFile, mkdir, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { batchDay, batchName, dayDiff, dayOf } from './days.js'
import { listObjects, scanRefs, type ScanProgress, type ScanResult } from './scan.js'
import type { Settings } from './settings.js'

/** 硬安全垫：mtime 比现在新这么多的一律保留，不暴露成设置。 */
export const SAFETY_PAD_MS = 60 * 60 * 1000

/** 判定后待搬的一个孤儿对象。 */
export interface Orphan {
  readonly id: string
  readonly path: string
  readonly bytes: number
  /** 相对 `$DSH_HOME` 的路径，搬移后保持不变。 */
  readonly rel: string
}

/** 一个清理批次目录。 */
export interface BatchDir {
  readonly name: string
  readonly path: string
  readonly day: string
  /** 距今天数（本地日历日）。 */
  readonly age: number
}

/** 名字不合批次格式的目录：旧脚本产物或用户自建，永不自动删。 */
export interface StaleDir {
  readonly name: string
  readonly path: string
}

export interface CleanupPlan {
  readonly scan: ScanResult
  readonly objects: { readonly count: number; readonly bytes: number }
  /** strong 或 suspect 命中的对象，按字节数汇总。 */
  readonly held: { readonly count: number; readonly bytes: number }
  /** 是孤儿但还没到清理天数（或落在 1 小时安全垫里）。 */
  readonly tooYoung: { readonly count: number; readonly bytes: number }
  readonly orphans: readonly Orphan[]
  readonly orphansBytes: number
  /** 已超期、下次 apply 会整删的批次目录。 */
  readonly expired: readonly BatchDir[]
  readonly batches: readonly BatchDir[]
  readonly stale: readonly StaleDir[]
}

export interface PlanOptions {
  readonly dshHome: string
  readonly cleanupRoot: string
  readonly scope?: string
  readonly now?: Date
  readonly signal?: AbortSignal
  /** 扫描进度回调，用来在底栏上报百分比。 */
  readonly onProgress?: (progress: ScanProgress) => void
}

function ageOf(day: string, today: string): number {
  return dayDiff(today, day)
}

/** 列清理根下的批次目录，按时间正序。 */
export async function listBatches(root: string, today: string): Promise<{ batches: BatchDir[]; stale: StaleDir[] }> {
  const batches: BatchDir[] = []
  const stale: StaleDir[] = []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return { batches, stale }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(root, entry.name)
    const day = batchDay(entry.name)
    if (day === null) {
      stale.push({ name: entry.name, path })
      continue
    }
    batches.push({ name: entry.name, path, day, age: ageOf(day, today) })
  }
  batches.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return { batches, stale }
}

/** 只读：扫描引用、枚举对象、给出会被搬走的清单。 */
export async function planCleanup(settings: Settings, options: PlanOptions): Promise<CleanupPlan> {
  const now = options.now ?? new Date()
  const today = dayOf(now)
  const scope = options.scope ?? 'objects'
  const scan = await scanRefs(
    [join(options.dshHome, 'sessions'), join(options.dshHome, 'storages'), join(options.dshHome, 'cache')],
    options.signal,
    options.onProgress,
  )
  const objects = await listObjects(join(options.dshHome, 'attachments', 'v1', scope))
  const { batches, stale } = await listBatches(options.cleanupRoot, today)

  const orphans: Orphan[] = []
  let objectBytes = 0
  let orphansBytes = 0
  let heldCount = 0
  let heldBytes = 0
  let youngCount = 0
  let youngBytes = 0

  for (const object of objects) {
    objectBytes += object.bytes
    if (scan.strong.has(object.id) || scan.suspect.has(object.id)) {
      heldCount += 1
      heldBytes += object.bytes
      continue
    }
    const birthday = dayOf(new Date(object.mtimeMs))
    if (ageOf(birthday, today) <= settings.cleanDays || now.getTime() - object.mtimeMs < SAFETY_PAD_MS) {
      youngCount += 1
      youngBytes += object.bytes
      continue
    }
    orphans.push({ id: object.id, path: object.path, bytes: object.bytes, rel: relative(options.dshHome, object.path) })
    orphansBytes += object.bytes
  }

  return {
    scan,
    objects: { count: objects.length, bytes: objectBytes },
    held: { count: heldCount, bytes: heldBytes },
    tooYoung: { count: youngCount, bytes: youngBytes },
    orphans,
    orphansBytes,
    expired: batches.filter((batch) => batch.age > settings.destroyDays),
    batches,
    stale,
  }
}

export interface JournalEntry {
  readonly rel: string
  readonly bytes: number
}

/** 一个批次目录里写下的回滚依据。 */
export interface Journal {
  readonly version: number
  readonly at: string
  readonly cleanDays: number
  readonly destroyDays: number
  readonly dshHome: string
  readonly cleanupRoot: string
  readonly scan: {
    readonly filesOk: number
    readonly filesFail: number
    readonly torn: number
    readonly textMB: number
    readonly strongRefs: number
    readonly suspectRefs: number
  }
  readonly moved: readonly JournalEntry[]
  readonly skipped: readonly { readonly rel: string; readonly reason: string }[]
}

export interface ApplyResult {
  readonly batch: string | null
  readonly moved: readonly JournalEntry[]
  readonly skipped: readonly { readonly rel: string; readonly reason: string }[]
  readonly removed: readonly string[]
  readonly errors: readonly string[]
}

/** 把对象搬到批次目录的同一相对位置。跨卷时复制后删除，行为不变、代价翻倍。 */
async function moveObject(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  try {
    await rename(source, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await copyFile(source, target)
    await unlink(source)
  }
}

/**
 * 执行一次清理：先搬孤儿（新建批次目录），再删超期批次。
 *
 * 搬移失败只记录不中止：搬了一半的批次照样留下 journal，用户能按它回滚。
 * 销毁失败同样只记录——清理已经发生，销毁旧目录是第二段收益。
 */
export async function applyCleanup(plan: CleanupPlan, settings: Settings, options: PlanOptions): Promise<ApplyResult> {
  const now = options.now ?? new Date()
  const errors: string[] = []
  const moved: JournalEntry[] = []
  const skipped: { rel: string; reason: string }[] = []
  let batch: string | null = null

  if (plan.orphans.length > 0) {
    batch = batchName(now)
    const batchRoot = join(options.cleanupRoot, batch)
    for (const orphan of plan.orphans) {
      const target = join(batchRoot, orphan.rel)
      try {
        await stat(target)
        skipped.push({ rel: orphan.rel, reason: '目标已存在' })
        continue
      } catch {
        // 不存在才是正常路径。
      }
      try {
        await moveObject(orphan.path, target)
        moved.push({ rel: orphan.rel, bytes: orphan.bytes })
      } catch (error) {
        skipped.push({ rel: orphan.rel, reason: String((error as NodeJS.ErrnoException).code ?? error) })
      }
    }
    const journal: Journal = {
      version: 1,
      at: now.toISOString(),
      cleanDays: settings.cleanDays,
      destroyDays: settings.destroyDays,
      dshHome: options.dshHome,
      cleanupRoot: options.cleanupRoot,
      scan: {
        filesOk: plan.scan.filesOk,
        filesFail: plan.scan.filesFail,
        torn: plan.scan.torn,
        textMB: Math.round(plan.scan.textBytes / 1_048_576),
        strongRefs: plan.scan.strong.size,
        suspectRefs: plan.scan.suspect.size,
      },
      moved,
      skipped,
    }
    try {
      await mkdir(batchRoot, { recursive: true })
      await writeFile(join(batchRoot, 'journal.json'), JSON.stringify(journal, null, 2) + '\n', 'utf8')
    } catch (error) {
      errors.push(`journal 写入失败：${String(error)}`)
    }
  }

  const removed: string[] = []
  for (const expired of plan.expired) {
    try {
      await rm(expired.path, { recursive: true, force: true })
      removed.push(expired.name)
    } catch (error) {
      errors.push(`销毁批次 ${expired.name} 失败：${String(error)}`)
    }
  }

  return { batch, moved, skipped, removed, errors }
}
