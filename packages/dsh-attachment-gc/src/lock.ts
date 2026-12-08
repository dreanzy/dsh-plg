/**
 * 清理锁：同一台机器上两个 DSH 实例不能同时搬同一批对象。
 *
 * 锁文件与设置同目录；`withFileLock` 要求父目录已存在，首次使用时 `~/.dsh-cleanup`
 * 还没建，所以这里先建。
 */

import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import type { Paths } from './settings.js'

/** 抢锁最长等这么久；等不到通常是另一个实例正在跑。 */
export const LOCK_WAIT_MS = 1_000

/** 在锁里跑一段；拿不到锁返回 null。 */
export async function withLock<T>(
  paths: Paths,
  signal: AbortSignal | undefined,
  body: () => Promise<T>,
): Promise<T | null> {
  try {
    await mkdir(dirname(paths.lock), { recursive: true })
    return await withFileLock(paths.lock, body, { waitMs: LOCK_WAIT_MS, signal })
  } catch {
    return null
  }
}
