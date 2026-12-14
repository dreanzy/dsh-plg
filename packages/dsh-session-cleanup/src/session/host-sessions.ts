/**
 * 从宿主取会话摘要，供「空会话候选数」用（底栏与提醒路由）。
 *
 * 为什么这么绕：`hasPrompt`（「这条会话有没有过真人消息」）**没有** host 服务。它由 dst 自己
 * 解析日志、缓存在 `$DSH_TUI_HOME/session-index.json` 里。所以这里走两条腿：
 *
 * 1. `sessionPersistence.list()` 给 id / cwd / 创建时间 / 体积；
 * 2. dst 的索引给 `hasPrompt` 与更准的 mtime。
 *
 * 未命中索引的会话一律按 **有** prompt 处理——这条偏保守的判据只会让候选数偏小，不会误删。
 * 也就是 `scene` 里那份列表才是权威，这里的数字只用于「该不该提醒」。
 *
 * 复刻了 dst 的私有索引形状，登记在 docs/dsh-api-watch.md 的 `dst-session-index-hasprompt`。
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SummaryLike } from './listing.js'

export interface HostSessions {
  readonly summaries: readonly SummaryLike[]
  readonly currentSessionId?: string
}

interface CtxLike {
  get?(name: string): unknown
}

/** dst 索引里我们用到的那一小块。 */
interface DerivedEntry {
  readonly hasPrompt?: unknown
  readonly bytes?: unknown
  readonly modifiedAt?: unknown
}

function millisOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * 读 dst 的会话索引。形状不认识就返回空表（于是全部按「有 prompt」处理）。
 *
 * 索引的键是会话 id；值可能是 `{ derived }` 也可能直接是 derived，两种都认。
 */
export function readDstIndex(tuiHome: string): Map<string, DerivedEntry> {
  const out = new Map<string, DerivedEntry>()
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(tuiHome, 'session-index.json'), 'utf8'))
  } catch {
    return out
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  const record = raw as Record<string, unknown>
  // 顶层可能是 `{ version, sessions: {…} }`，也可能直接是 `{ <id>: … }`。
  const table = typeof record['sessions'] === 'object' && record['sessions'] !== null && !Array.isArray(record['sessions'])
    ? record['sessions'] as Record<string, unknown>
    : record
  for (const [id, value] of Object.entries(table)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const entry = value as Record<string, unknown>
    const derived = typeof entry['derived'] === 'object' && entry['derived'] !== null
      ? entry['derived'] as DerivedEntry
      : entry as DerivedEntry
    out.set(id, derived)
  }
  return out
}

interface PersistenceSnapshot {
  readonly header?: Record<string, unknown>
  readonly sizeBytes?: unknown
}

/** 从 host 的持久化快照拼出 dst 那套摘要的最小面。 */
export function summariesOf(rows: readonly unknown[], index: Map<string, DerivedEntry>): SummaryLike[] {
  const out: SummaryLike[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const snapshot = row as PersistenceSnapshot
    const header = snapshot.header
    if (header === undefined || typeof header !== 'object' || header === null) continue
    const headerRecord = header as Record<string, unknown>
    const id = textOf(headerRecord['id'] ?? headerRecord['sessionId'])
    if (id === '') continue
    const derived = index.get(id)
    const createdAt = millisOf(headerRecord['createdAt'] ?? headerRecord['updatedAt'])
    const modifiedAt = millisOf(derived?.modifiedAt)
    const origin = headerRecord['origin']
    out.push({
      id,
      cwd: textOf(headerRecord['cwd']),
      updatedAt: Math.max(createdAt, modifiedAt),
      bytes: millisOf(derived?.bytes) || millisOf(snapshot.sizeBytes),
      // false 才证明是空会话；缺失/未命中一律按 true——宁可少算，不可误删。
      hasPrompt: derived?.hasPrompt === false ? false : true,
      kind: origin === 'subagent' ? { kind: 'subagent' } : { kind: 'root' },
    })
  }
  return out
}

/**
 * 取一次摘要快照。
 *
 * `currentSessionId` 拿不到（那是 dst 的），所以「当前会话」不会被排除——但当前会话几乎
 * 不可能同时是「没有过真人消息」的会话，影响可以忽略。
 */
export async function sessionsFromHost(ctx: CtxLike, tuiHome?: string): Promise<HostSessions> {
  const lookup = (name: string): unknown => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }
  const persistence = lookup('sessionPersistence')
  if (persistence === null || persistence === undefined || typeof persistence !== 'object') {
    return { summaries: [] }
  }
  const list = (persistence as Record<string, unknown>)['list']
  if (typeof list !== 'function') return { summaries: [] }
  let rows: unknown
  try {
    rows = await (list as () => unknown).call(persistence)
  } catch {
    return { summaries: [] }
  }
  if (!Array.isArray(rows)) return { summaries: [] }
  const home = tuiHome ?? process.env.DSH_TUI_HOME ?? join(homedir(), '.dsh-tui')
  return { summaries: summariesOf(rows, readDstIndex(home)) }
}
