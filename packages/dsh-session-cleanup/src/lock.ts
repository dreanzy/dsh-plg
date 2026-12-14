/**
 * 写文件的互斥锁。
 *
 * 两种锁：清理用 `$DSH_HOME/dsh-cleanup/.cleanup.lock`（同一台机器上两个实例不能同时删），
 * 设置用 dst 的 `settings.json` 本身（dst 也用 `withFileLock(同一个文件)`，锁文件因此同名，
 * 两边天然互斥）。`withFileLock` 要求父目录已存在，这里先建。
 */

import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'

/** 抢锁最长等这么久；等不到通常是另一个实例正在跑。 */
export const LOCK_WAIT_MS = 1_000

/** 在锁里跑一段；拿不到锁返回 null。 */
export async function withLock<T>(
  lockFile: string,
  signal: AbortSignal | undefined,
  body: () => Promise<T>,
): Promise<T | null> {
  try {
    await mkdir(dirname(lockFile), { recursive: true })
    return await withFileLock(lockFile, body, { waitMs: LOCK_WAIT_MS, signal })
  } catch {
    return null
  }
}
