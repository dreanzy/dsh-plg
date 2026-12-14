/**
 * 记账：上次清理日、上次提醒日、上次结果。住在 `$DSH_HOME/dsh-cleanup/state.json`。
 *
 * 与设置分开是有意的：设置是用户改的（住 dst 的 settings.json），记账是插件写的。
 * 两者混在一份文件里，删除设置文件就等于把「上次清过」一起忘掉，下一次立刻提醒。
 *
 * 旧位置 `~/.dsh-cleanup/settings.json` 只在迁移时读一次：四条记账搬过来，
 * 旧的设置值丢弃，旧目录本身不删（里面可能有历史上搬出去的批次副本，删了不可逆）。
 */

import { mkdir } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { DEFAULT_CANDIDATE_DAYS, type Paths } from './settings.js'

export const STATE_VERSION = 1

/** 上一次附件清理的摘要；`null` 表示还没跑过。 */
export interface LastRun {
  readonly day: string
  readonly deleted: number
  readonly bytes: number
  readonly failed: number
  readonly seconds: number
}

export interface State {
  readonly version: number
  /** 上次真正跑完附件清理的本地日期；中止或失败不更新。 */
  readonly lastCleanupAt: string | null
  /** 上次真正跑完空会话清理的本地日期。 */
  readonly lastBlankCleanupAt: string | null
  /** 上次弹出附件提醒的本地日期（GUI toast 的记账点）。 */
  readonly lastAttachmentPromptAt: string | null
  /** 上次弹出空会话提醒的本地日期。 */
  readonly lastBlankPromptAt: string | null
  readonly lastRun: LastRun | null
}

export const EMPTY_STATE: State = {
  version: STATE_VERSION,
  lastCleanupAt: null,
  lastBlankCleanupAt: null,
  lastAttachmentPromptAt: null,
  lastBlankPromptAt: null,
  lastRun: null,
}

function dayOrNull(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null
}

function numberOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function lastRunOf(value: unknown): LastRun | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const day = dayOrNull(record['day'])
  if (day === null) return null
  return {
    day,
    deleted: numberOr0(record['deleted']),
    bytes: numberOr0(record['bytes']),
    failed: numberOr0(record['failed']),
    seconds: numberOr0(record['seconds']),
  }
}

/** 解析 state.json；坏字段逐项回默认，不整份丢弃。 */
export function parseState(text: string): State {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return EMPTY_STATE
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_STATE
  const record = raw as Record<string, unknown>
  return {
    version: STATE_VERSION,
    lastCleanupAt: dayOrNull(record['lastCleanupAt']),
    lastBlankCleanupAt: dayOrNull(record['lastBlankCleanupAt']),
    lastAttachmentPromptAt: dayOrNull(record['lastAttachmentPromptAt']),
    lastBlankPromptAt: dayOrNull(record['lastBlankPromptAt']),
    lastRun: lastRunOf(record['lastRun']),
  }
}

/** 同步读：底栏、命令回执与提醒都要它。 */
export function readState(paths: Paths): State {
  try {
    return parseState(readFileSync(paths.state, 'utf8'))
  } catch {
    return EMPTY_STATE
  }
}

/** 覆盖写。锁由调用方持有（清理、提醒记账是两个写者）。 */
export async function writeState(paths: Paths, state: State): Promise<void> {
  await mkdir(paths.dataRoot, { recursive: true })
  await writeFileAtomic(paths.state, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, dirMode: 0o700 })
}

/** 旧位置的记账文件（合并前的附件插件）。 */
export function legacySettingsFile(paths: Paths): string {
  return join(paths.home, '.dsh-cleanup', 'settings.json')
}

export interface MigrationResult {
  /** 真的搬了东西。 */
  readonly migrated: boolean
  /** 旧文件里的 `cleanDays`，不是默认值时由调用方写进新设置。 */
  readonly legacyDays: number | null
}

/**
 * 一次性迁移：旧 `~/.dsh-cleanup/settings.json` → 新 state。
 *
 * 只在 `DSH_HOME` 就是默认 `~/.dsh` 时做。隔离 profile（e2e、临时环境）下不能读用户的真实
 * `~/.dsh-cleanup`——那会把真实记账搬进测试环境，让断言「恰好通过」或「恰好失败」，
 * 更糟的是让测试看起来覆盖了迁移而其实读的是另一份数据。
 *
 * 已经存在 state 时直接返回，不覆盖——迁移只该发生一次。旧文件里只认四条记账，
 * 其余字段（`remind`、`destroyDays`）按「不兼容旧字段」丢弃。
 */
export async function migrateLegacy(paths: Paths): Promise<MigrationResult> {
  const defaultDshHome = join(paths.home, '.dsh')
  if (paths.dshHome !== defaultDshHome) return { migrated: false, legacyDays: null }
  let text: string
  try {
    text = await readFile(legacySettingsFile(paths), 'utf8')
  } catch {
    return { migrated: false, legacyDays: null }
  }
  try {
    await readFile(paths.state, 'utf8')
    return { migrated: false, legacyDays: null }
  } catch {
    // 没有 state 才是迁移的时机。
  }

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { migrated: false, legacyDays: null }
  }
  const record = (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const legacyDays = typeof record['cleanDays'] === 'number' && Number.isSafeInteger(record['cleanDays']) && record['cleanDays'] >= 0
    ? record['cleanDays']
    : null
  const next: State = {
    version: STATE_VERSION,
    lastCleanupAt: dayOrNull(record['lastCleanupAt']),
    lastBlankCleanupAt: null,
    // 旧 `lastPromptAt` 是附件 toast 的记账点，语义对得上。
    lastAttachmentPromptAt: dayOrNull(record['lastPromptAt']),
    lastBlankPromptAt: null,
    lastRun: null,
  }
  try {
    await writeState(paths, next)
  } catch {
    return { migrated: false, legacyDays }
  }
  return { migrated: true, legacyDays: legacyDays === DEFAULT_CANDIDATE_DAYS ? null : legacyDays }
}
