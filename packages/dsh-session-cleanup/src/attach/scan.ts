/**
 * 引用扫描：把 `sessions` / `storages` / `cache` 三处的全部文本过一遍，收集附件 id。
 *
 * 两级判据（口径来自 `.tmp/attachment-cleanup/gc-attachments.mjs`，已经过三轮实战校正）：
 * - strong：`"attachmentId":"sha256:<64hex>"` —— 真实引用，绝不动。
 * - suspect：正文里任何 `sha256:<64hex>` 提及（会话里打印过的路径、工具输出）—— 也不动。
 * 孤儿 = 两者都不命中。
 *
 * 三处踩过的坑都还在代码里：
 * 1. 单条日志解压后可达数百 MB，`toString` 有字符串上限，所以按 32 MB 分块、块间重叠
 *    256 字节——重叠不能省，跨块边界的 id 会被截断漏检。
 * 2. 会话日志是多 frame 追加写（`dsh-session-persistence-jsonl` 每批 append 一帧），
 *    正在写的文件尾部可能撕开：整文件解压失败时按 frame 魔数切分，能解多少算多少。
 * 3. 读不出来就是读不出来：`fail` 非 0 时调用方必须中止清理，否则孤儿判定不可信。
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** 单块上限；超过字符串上限之前就切。 */
const CHUNK_BYTES = 32 * 1024 * 1024
/** 块间重叠：保证跨边界的 64 位 id 不被截断。 */
const OVERLAP_BYTES = 256
/** zstd frame 魔数 `28 B5 2F FD`。 */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

const STRONG = /"attachmentId"\s*:\s*"sha256:([a-f0-9]{64})"/gu
const ANY = /sha256:([a-f0-9]{64})/gu

/** 一次扫描的结论。`fail` 是硬闸门，不是统计。 */
export interface ScanResult {
  readonly strong: ReadonlySet<string>
  readonly suspect: ReadonlySet<string>
  readonly filesOk: number
  readonly filesFail: number
  readonly failed: readonly string[]
  /** 尾部被撕开、只解出部分内容的多 frame 日志数量。 */
  readonly torn: number
  /** 解压后的文本总量，用来判断扫描是否真的覆盖了全部日志。 */
  readonly textBytes: number
}

/** 递归列文件；目录读不动时返回已收集的部分，不抛。 */
export async function walkFiles(dir: string, acc: string[] = []): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) await walkFiles(path, acc)
    else if (entry.isFile()) acc.push(path)
  }
  return acc
}

/** 按 zstd frame 魔数切分；只在整文件解压失败时用。 */
function splitFrames(buffer: Buffer): Buffer[] {
  const starts: number[] = []
  let from = 0
  for (;;) {
    const at = buffer.indexOf(ZSTD_MAGIC, from)
    if (at < 0) break
    starts.push(at)
    from = at + ZSTD_MAGIC.length
  }
  if (starts.length === 0) return [buffer]
  const frames: Buffer[] = []
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index] as number
    const end = index + 1 < starts.length ? (starts[index + 1] as number) : buffer.length
    frames.push(buffer.subarray(start, end))
  }
  return frames
}

/** 解压一个日志文件；返回内容与「是否只解出部分」。 */
function decompress(buffer: Buffer, compressed: boolean): { data: Buffer; torn: boolean } {
  if (!compressed) return { data: buffer, torn: false }
  try {
    return { data: zstdDecompressSync(buffer), torn: false }
  } catch {
    const parts: Buffer[] = []
    let torn = false
    for (const frame of splitFrames(buffer)) {
      try {
        parts.push(zstdDecompressSync(frame))
      } catch {
        torn = true
      }
    }
    return { data: Buffer.concat(parts), torn }
  }
}

/** 分块扫一块文本，把命中塞进两个集合。 */
function collect(data: Buffer, strong: Set<string>, suspect: Set<string>): void {
  const step = CHUNK_BYTES - OVERLAP_BYTES
  for (let offset = 0; offset < data.length; offset += step) {
    const end = Math.min(offset + CHUNK_BYTES, data.length)
    const text = data.toString('latin1', offset, end)
    for (const match of text.matchAll(STRONG)) strong.add(match[1] as string)
    for (const match of text.matchAll(ANY)) suspect.add(match[1] as string)
    if (end === data.length) break
  }
}

/** 扫描进度：`done` 是已读文件数，`total` 是这一步开始前数出来的文件总数。 */
export interface ScanProgress {
  readonly done: number
  readonly total: number
  readonly textBytes: number
}

/** 每次回调之间隔多少个文件；几百个文件时就够看出动。 */
const PROGRESS_EVERY = 24

/** 把多个根目录下的全部文件扫一遍。 */
export async function scanRefs(
  roots: readonly string[],
  signal?: AbortSignal,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScanResult> {
  const strong = new Set<string>()
  const suspect = new Set<string>()
  const failed: string[] = []
  let filesOk = 0
  let filesFail = 0
  let torn = 0
  let textBytes = 0

  // 先数一遍：进度要有分母，而 `readdir` 比解压便宜得多。
  const files: string[] = []
  for (const root of roots) files.push(...await walkFiles(root))
  const total = files.length

  let seen = 0
  for (const file of files) {
    if (signal?.aborted === true) throw new Error('已取消')
    seen += 1
    if (onProgress !== undefined && (seen % PROGRESS_EVERY === 0 || seen === total)) {
      onProgress({ done: seen, total, textBytes })
    }
    let buffer: Buffer
    try {
      buffer = await readFile(file)
    } catch {
      filesFail += 1
      failed.push(file)
      continue
    }
    const result = decompress(buffer, file.endsWith('.zstd'))
    if (result.torn) torn += 1
    // 一个 frame 都没解出来，等于这个文件没被读过：算失败，不是「空文件」。
    if (result.data.length === 0 && buffer.length > 0) {
      filesFail += 1
      failed.push(file)
      continue
    }
    filesOk += 1
    textBytes += result.data.length
    collect(result.data, strong, suspect)
  }

  // strong 优先：后面才出现的 strong 命中要把同 id 从 suspect 里摘掉。
  for (const id of strong) suspect.delete(id)
  return { strong, suspect, filesOk, filesFail, failed, torn, textBytes }
}

/** 附件的两层分片目录：`objects/xx/<64hex>`。 */
export interface AttachmentObject {
  /** 64 位十六进制，就是对象文件名。 */
  readonly id: string
  readonly path: string
  readonly bytes: number
  /** mtime 毫秒；年龄判定的唯一来源。 */
  readonly mtimeMs: number
}

/** 列 `attachments/v1/<scope>` 下的对象。 */
export async function listObjects(dir: string): Promise<AttachmentObject[]> {
  const objects: AttachmentObject[] = []
  let shards
  try {
    shards = await readdir(dir, { withFileTypes: true })
  } catch {
    return objects
  }
  for (const shard of shards) {
    if (!shard.isDirectory()) continue
    const shardDir = join(dir, shard.name)
    let entries
    try {
      entries = await readdir(shardDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!/^[a-f0-9]{64}$/u.test(entry.name)) continue
      const path = join(shardDir, entry.name)
      try {
        const info = await stat(path)
        objects.push({ id: entry.name, path, bytes: info.size, mtimeMs: info.mtimeMs })
      } catch {
        // 读不到 stat 的对象直接跳过：它下一轮还在，不差这一次。
      }
    }
  }
  return objects
}
