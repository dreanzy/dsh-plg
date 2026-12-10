import { readFileSync } from 'node:fs'

/**
 * `~/.dsh-tui/session-mounts.json` 的一个 owner：某个 dst 进程挂着哪些会话。
 * 这份文件不是 dst 的公开契约，形状一旦变化守卫会静默失效——
 * 见 docs/dsh-api-watch.md 的 `tui-session-mounts-occupancy`。
 */
export interface OwnerEntry {
  readonly pid: number
  readonly sessionIds: readonly string[]
}

/** 解析账本；坏 JSON、缺 owners、非对象一律 undefined（调用方据此降级）。 */
export function parseOwners(text: string): readonly OwnerEntry[] | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const owners = (parsed as { owners?: unknown }).owners
  if (!Array.isArray(owners)) return undefined
  const out: OwnerEntry[] = []
  for (const item of owners) {
    if (typeof item !== 'object' || item === null) continue
    const pid = (item as { pid?: unknown }).pid
    const ids = (item as { sessionIds?: unknown }).sessionIds
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) continue
    if (!Array.isArray(ids)) continue
    out.push({ pid, sessionIds: ids.filter((id): id is string => typeof id === 'string') })
  }
  return out
}

/** 存活判定跟随 dst 自己的口径：`process.kill(pid, 0)`。 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * 别的活进程挂着的会话 → 占用它的 pid。界面要显示 `占用 pid N`，所以带出 pid
 * 而不是只给一个布尔。宁可误判成占用（删不掉），也不误判成空闲（删坏）；
 * dst 自己的账本也用这个口径。
 */
export function occupiedSessionIds(
  owners: readonly OwnerEntry[],
  selfPid: number,
  alive: (pid: number) => boolean = isProcessAlive,
): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const owner of owners) {
    if (owner.pid === selfPid) continue
    if (!alive(owner.pid)) continue
    for (const id of owner.sessionIds) {
      if (!out.has(id)) out.set(id, owner.pid)
    }
  }
  return out
}

/** 读账本；读不到或解析不了返回 undefined——守卫降级为「未知」，不阻断删除。 */
export function readOccupied(path: string): ReadonlyMap<string, number> | undefined {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const owners = parseOwners(raw)
  if (owners === undefined) return undefined
  return occupiedSessionIds(owners, process.pid)
}

/** 三道守卫的判定结果；受保护的一律不进待删态。 */
export type GuardVerdict =
  | { readonly state: 'ok' }
  | { readonly state: 'current' }
  | { readonly state: 'running' }
  | { readonly state: 'occupied'; readonly pid: number }

export interface GuardInput {
  readonly id: string
  readonly currentSessionId: string | undefined
  readonly running: boolean
  readonly occupied: ReadonlyMap<string, number> | undefined
}

export function verdictOf(input: GuardInput): GuardVerdict {
  if (input.currentSessionId !== undefined && input.id === input.currentSessionId) return { state: 'current' }
  if (input.running) return { state: 'running' }
  const pid = input.occupied?.get(input.id)
  if (pid !== undefined) return { state: 'occupied', pid }
  return { state: 'ok' }
}
