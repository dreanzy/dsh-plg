import { readFileSync } from 'node:fs'

/**
 * `SessionSummary` 里本插件用到的部分。字段类型写宽：宿主加字段不必改这里，
 * 缺字段的旧宿主也不会编译失败。
 */
export interface SummaryLike {
  readonly id?: unknown
  readonly cwd?: unknown
  readonly updatedAt?: unknown
  readonly title?: { readonly text?: unknown }
  /** `SessionKind` is an OBJECT (`{ kind: 'root' | 'fork' | 'subagent' | … }`), not a string. */
  readonly kind?: unknown
  readonly label?: unknown
  /** Archive state; archived rows stay out of the `/resume` listing. */
  readonly archived?: unknown
  /** False means the log holds no human message yet (a bare launch record). */
  readonly hasPrompt?: unknown
  readonly branch?: unknown
  readonly model?: unknown
  /** 会话工件体积；空会话清理用它给「一共占了多大」一个数。 */
  readonly bytes?: unknown
}

/** 列表一行。时间只留排序用的原始值，显示时再格式化。 */
export interface SessionRow {
  readonly id: string
  readonly title: string
  readonly cwd: string
  readonly updatedAt: number
  readonly branch: string
  readonly model: string
  readonly forked: boolean
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function millis(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** 去掉尾部分隔符；根路径 `/` 原样保留。 */
export function normalizePath(value: string): string {
  if (value === '' || value === '/' || value === '\\') return value
  const trimmed = value.replace(/[\\/]+$/u, '')
  return trimmed === '' ? value : trimmed
}

/** Windows 上同一个目录可能写成不同大小写，比较前先对齐。 */
export function samePath(a: string, b: string): boolean {
  const left = normalizePath(a)
  const right = normalizePath(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

/**
 * 子代理会话不进列表：删父会话时 archive-manager 会级联删掉它们，
 * 单独列出来只会让用户以为删了父还有子留着。
 *
 * 形状是 `kind: { kind: 'subagent' }`——判成 `kind === 'subagent'` 会一条都匹配不上。
 */
export function isSubagent(summary: SummaryLike): boolean {
  const kind = summary.kind
  if (typeof kind === 'string') return kind === 'subagent'
  if (typeof kind !== 'object' || kind === null) return false
  return (kind as { readonly kind?: unknown }).kind === 'subagent'
}

function kindOf(summary: SummaryLike | undefined): { readonly kind?: unknown; readonly parent?: unknown } | undefined {
  if (summary === undefined) return undefined
  const kind = summary.kind
  return typeof kind === 'object' && kind !== null ? (kind as { readonly kind?: unknown; readonly parent?: unknown }) : undefined
}

/**
 * `/resume` 真正显示的会话：四道过滤照抄 dst 的 `visibleWorkspaceSessions`。
 * 少一道两边条数就对不上，而「同源」是这个界面的硬要求。
 */
export function shownInResume(summary: SummaryLike): boolean {
  if (summary.archived === true) return false
  if (summary.hasPrompt === false) return false
  return !isSubagent(summary)
}

/**
 * 当前会话的 fork 祖先：`/resume` 也会把它们藏起来（它们是当前会话的历史，
 * 不是一个可续的会话）。链断了就停，循环用 `seen` 挡。
 */
export function forkAncestors(
  sessions: readonly SummaryLike[],
  currentSessionId: string | undefined,
): ReadonlySet<string> {
  const out = new Set<string>()
  if (currentSessionId === undefined) return out
  const byId = new Map<string, SummaryLike>()
  for (const summary of sessions) {
    const id = text(summary.id)
    if (id !== '') byId.set(id, summary)
  }
  let cursor = byId.get(currentSessionId)
  for (let guard = 0; guard < 64; guard += 1) {
    const kind = kindOf(cursor)
    if (kind === undefined || kind.kind !== 'fork') break
    const parent = kind.parent
    if (typeof parent !== 'string' || out.has(parent)) break
    out.add(parent)
    cursor = byId.get(parent)
  }
  return out
}

/** 把宿主的一行转成列表行；没有 id 的行直接丢掉（无法操作）。 */
export function toRow(summary: SummaryLike): SessionRow | undefined {
  const id = text(summary.id)
  if (id === '') return undefined
  return {
    id,
    title: text(summary.title?.text),
    cwd: text(summary.cwd),
    updatedAt: millis(summary.updatedAt),
    branch: text(summary.branch),
    model: text(summary.model),
    forked: kindOf(summary)?.kind === 'fork',
  }
}

/** 标题为空时用 id 前 8 位占位，保证每行有可读的东西。 */
export function displayTitle(row: SessionRow): string {
  if (row.title !== '') return row.title
  return row.id.slice(0, 8)
}

export function matchesQuery(row: SessionRow, query: string): boolean {
  if (query === '') return true
  const needle = query.toLowerCase()
  return displayTitle(row).toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle)
}

export interface ListInput {
  readonly sessions: readonly SummaryLike[]
  readonly workspaceCwd: string
  readonly query: string
  readonly currentSessionId?: string
}

/**
 * 列表内容：`/resume` 会显示的那些行、按查询过滤、最近活动在前。
 *
 * 「同源」是这个界面的硬要求——`/resume` 少一行，这里也必须少一行。
 * 所以过滤条件照抄 dst 的 `visibleWorkspaceSessions`，不自己发明口径。
 */
export function visibleRows(input: ListInput): readonly SessionRow[] {
  const excluded = forkAncestors(input.sessions, input.currentSessionId)
  const rows: SessionRow[] = []
  for (const summary of input.sessions) {
    if (!shownInResume(summary)) continue
    const row = toRow(summary)
    if (row === undefined) continue
    if (excluded.has(row.id)) continue
    if (!samePath(row.cwd, input.workspaceCwd)) continue
    if (!matchesQuery(row, input.query)) continue
    rows.push(row)
  }
  rows.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id))
  return rows
}

/** 相对时间：列表只需要“多旧”，精确到秒没有决策价值。 */
export function formatAgo(updatedAt: number, now: number): string {
  if (updatedAt <= 0) return '—'
  const span = Math.max(0, now - updatedAt)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (span < minute) return '刚刚'
  if (span < hour) return `${String(Math.floor(span / minute))}m`
  if (span < day) return `${String(Math.floor(span / hour))}h`
  return `${String(Math.floor(span / day))}d`
}

/** 结构化的相对时间，交给 i18n 渲染成目标语言（`5 天前` / `5d ago`）。 */
export type AgoParts =
  | { readonly unit: 'now' }
  | { readonly unit: 'm' | 'h' | 'd'; readonly value: number }

export function agoParts(updatedAt: number, now: number): AgoParts | undefined {
  if (updatedAt <= 0) return undefined
  const span = Math.max(0, now - updatedAt)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (span < minute) return { unit: 'now' }
  if (span < hour) return { unit: 'm', value: Math.floor(span / minute) }
  if (span < day) return { unit: 'h', value: Math.floor(span / hour) }
  return { unit: 'd', value: Math.floor(span / day) }
}

/** 读语言偏好；文件不存在或形状不认识时返回 undefined，调用方回退。 */
export function readSettingsLang(path: string): 'zh' | 'en' | undefined {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const values = (parsed as { values?: unknown }).values
  if (typeof values !== 'object' || values === null) return undefined
  for (const key of ['lang', 'language', 'locale']) {
    const value = (values as Record<string, unknown>)[key]
    if (value === 'zh' || value === 'en') return value
  }
  return undefined
}
