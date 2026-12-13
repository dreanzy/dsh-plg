import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

/**
 * 投影缓存里的「孤儿投影」：磁盘上有缓存行，但已经没有对应的会话。
 *
 * 它们只是 fold 的加速缓存（内核原话：`a fold shortcut, never an authority`），
 * 删掉不会丢任何会话内容——最坏是下次冷读多花一点重放时间。所以这一块可以放心清。
 *
 * 布局是内核私有的 per-record 形态：`<DSH_HOME>/storages/session_projcache/sessions/<key>.json`。
 * 已在 docs/dsh-api-watch.md 登记为 `projcache-per-record-layout`。
 */

/** 投影缓存目录。`DSH_HOME` 与内核口径一致，不是写死 `~/.dsh`。 */
export function projectionDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'storages', 'session_projcache', 'sessions')
}

/** 目录里的一条投影记录。`key` 是表键，也就是删除时要传的 id。 */
export interface ProjectionRow {
  readonly key: string
  readonly bytes: number
}

/** 列目录；没写过缓存（目录不存在）当空，不当错误。 */
export function listProjectionRows(dir: string): readonly ProjectionRow[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const rows: ProjectionRow[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    let bytes = 0
    try {
      const stat = statSync(join(dir, name))
      if (!stat.isFile()) continue
      bytes = stat.size
    } catch {
      continue // 竞争删除：列出后立刻消失了
    }
    rows.push({ key: name.slice(0, -'.json'.length), bytes })
  }
  return rows
}

/**
 * 没有任何存活会话对应的行。
 *
 * `session-` 前缀是历史键形态（内核与 dst 索引里都见过），所以两种写法都算「活」——
 * 宁可留下一条真的孤儿，也不删一条活会话的缓存。
 */
export function orphanRows(
  rows: readonly ProjectionRow[],
  liveSessionIds: ReadonlySet<string>,
): readonly ProjectionRow[] {
  const out: ProjectionRow[] = []
  for (const row of rows) {
    const bare = row.key.replace(/^session-/u, '')
    if (liveSessionIds.has(row.key)) continue
    if (bare !== row.key && liveSessionIds.has(bare)) continue
    out.push(row)
  }
  return out
}

export interface OrphanSummary {
  readonly count: number
  readonly bytes: number
}

export function summarizeRows(rows: readonly ProjectionRow[]): OrphanSummary {
  return {
    count: rows.length,
    bytes: rows.reduce((sum, row) => sum + row.bytes, 0),
  }
}
