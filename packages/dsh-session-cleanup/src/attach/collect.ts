/**
 * 附件候选的判定与删除。
 *
 * 只有两件事：判定（只读）与删除（不可逆）。没有批次、没有搬移、没有回滚——
 * 用户确认后才删，删掉就是删掉（ADR 见 docs/adr 的合并篇）。
 *
 * 安全垫：mtime 距今不到 1 小时的对象一律不动。活会话的引用本来就在日志里，
 * 理论上下会被判孤儿；但日志还没落盘的那个窗口里，刚落盘的附件没有引用可查。
 */

import { readdir, stat, unlink } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { dayDiff, dayOf } from './days.js'
import { listObjects, scanRefs, type ScanProgress, type ScanResult } from './scan.js'

/** 硬安全垫：mtime 比现在新这么多的一律保留，不暴露成设置。 */
export const SAFETY_PAD_MS = 60 * 60 * 1000

/** 一个候选对象：没有引用、超过阈值、且过了安全垫。 */
export interface Candidate {
  readonly id: string
  readonly path: string
  readonly bytes: number
  /** 相对 `$DSH_HOME` 的路径（只用于界面展示与日志）。 */
  readonly rel: string
  /** 距今天的本地日历日数。 */
  readonly ageDays: number
}

export interface AttachmentPlan {
  readonly scan: ScanResult
  readonly objects: { readonly count: number; readonly bytes: number }
  /** 有真实引用（strong）的对象，一个都不删。 */
  readonly held: { readonly count: number; readonly bytes: number }
  /** 只在正文里被提及（suspect）、没有真实引用的对象，同样不删，只计数。 */
  readonly mentioned: { readonly count: number; readonly bytes: number }
  /** 是孤儿但还没到阈值，或落在 1 小时安全垫里。 */
  readonly tooYoung: { readonly count: number; readonly bytes: number }
  readonly candidates: readonly Candidate[]
  readonly candidatesBytes: number
}

export interface PlanOptions {
  readonly dshHome: string
  /** `attachments/v1` 下的子目录名，默认 `objects`（只清图片对象）。 */
  readonly scope?: string
  readonly now?: Date
  readonly signal?: AbortSignal
  /** 扫描进度回调，用来在屏内或底栏上报百分比。 */
  readonly onProgress?: (progress: ScanProgress) => void
}

/**
 * 只读：扫描引用、枚举对象、给出候选清单。
 *
 * `days` 是候选阈值：对象 mtime 距今天的日历日数**严格大于**它才算候选。
 * 引用源读不出（`filesFail > 0`）时照样返回完整 plan，由调用方决定中止——
 * 判定不可信的重担放在调用方，是因为「读不出来」与「没有引用」必须能分开。
 */
export async function planAttachments(days: number, options: PlanOptions): Promise<AttachmentPlan> {
  const now = options.now ?? new Date()
  const today = dayOf(now)
  const scope = options.scope ?? 'objects'
  const scan = await scanRefs(
    [join(options.dshHome, 'sessions'), join(options.dshHome, 'storages'), join(options.dshHome, 'cache')],
    options.signal,
    options.onProgress,
  )
  const objects = await listObjects(join(options.dshHome, 'attachments', 'v1', scope))

  const candidates: Candidate[] = []
  let objectBytes = 0
  let candidatesBytes = 0
  let heldCount = 0
  let heldBytes = 0
  let mentionedCount = 0
  let mentionedBytes = 0
  let youngCount = 0
  let youngBytes = 0

  for (const object of objects) {
    objectBytes += object.bytes
    if (scan.strong.has(object.id)) {
      heldCount += 1
      heldBytes += object.bytes
      continue
    }
    // 仅提及也不删：宁可少删，不可多删。它只进汇总行，不进候选。
    if (scan.suspect.has(object.id)) {
      mentionedCount += 1
      mentionedBytes += object.bytes
      continue
    }
    const birthday = dayOf(new Date(object.mtimeMs))
    const ageDays = dayDiff(today, birthday)
    if (ageDays <= days || now.getTime() - object.mtimeMs < SAFETY_PAD_MS) {
      youngCount += 1
      youngBytes += object.bytes
      continue
    }
    candidates.push({
      id: object.id,
      path: object.path,
      bytes: object.bytes,
      rel: relative(options.dshHome, object.path),
      ageDays,
    })
    candidatesBytes += object.bytes
  }

  // 最旧优先：刷屏时最该看的那批排在前面。
  candidates.sort((left, right) => right.ageDays - left.ageDays || left.id.localeCompare(right.id))

  return {
    scan,
    objects: { count: objects.length, bytes: objectBytes },
    held: { count: heldCount, bytes: heldBytes },
    mentioned: { count: mentionedCount, bytes: mentionedBytes },
    tooYoung: { count: youngCount, bytes: youngBytes },
    candidates,
    candidatesBytes,
  }
}

export interface DeleteResult {
  readonly deleted: readonly string[]
  readonly failed: readonly { readonly id: string; readonly reason: string }[]
  readonly bytes: number
}

/**
 * 删掉选中的候选对象。逐条 `unlink`，单条失败不中断。
 *
 * 只接受来自同一份 plan 的 id：路径从 plan 里取，不接受调用方另行拼路径。
 */
export async function deleteAttachments(ids: readonly string[], plan: AttachmentPlan): Promise<DeleteResult> {
  const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]))
  const deleted: string[] = []
  const failed: { id: string; reason: string }[] = []
  let bytes = 0

  for (const id of ids) {
    const candidate = byId.get(id)
    if (candidate === undefined) {
      failed.push({ id, reason: '不在本次候选清单里' })
      continue
    }
    try {
      await unlink(candidate.path)
      deleted.push(id)
      bytes += candidate.bytes
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      failed.push({ id, reason: code === undefined ? String(error) : code })
    }
  }
  return { deleted, failed, bytes }
}

/** 目录体积（只 stat，不读内容）。用于 `status` 里的「对象目录」一行。 */
export async function sumObjects(dir: string): Promise<{ count: number; bytes: number }> {
  let count = 0
  let bytes = 0
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return { count, bytes }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const nested = await sumObjects(join(dir, entry.name))
      count += nested.count
      bytes += nested.bytes
      continue
    }
    if (!entry.isFile()) continue
    try {
      const info = await stat(join(dir, entry.name))
      count += 1
      bytes += info.size
    } catch {
      // 并发删除中；跳过即可。
    }
  }
  return { count, bytes }
}
