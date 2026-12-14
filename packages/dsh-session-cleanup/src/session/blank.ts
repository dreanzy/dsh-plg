import { isSubagent, normalizePath, type SummaryLike } from './listing.js'

/**
 * 候选的时间门槛：默认 7 天，可经设置（`blankDays`）改。
 *
 * 本机实测 495 个空会话里，未满 24 小时的有 24 个——它们可能是「刚开、还打算接着用」的。
 * 30 天的口径在本机只能命中 2 个，等于不工作。7 天是这两个数字之间的默认值。
 */
export const BLANK_MIN_AGE_DAYS = 7
export const BLANK_MIN_AGE_MS = BLANK_MIN_AGE_DAYS * 24 * 60 * 60 * 1000

/** 一个可删的空会话。只带界面与删除需要的东西。 */
export interface BlankItem {
  readonly id: string
  readonly cwd: string
  readonly updatedAt: number
  readonly bytes: number
}

/** 同一个工作区下的一批空会话；界面的一行就是它。 */
export interface BlankGroup {
  /** 归组键：规范化路径，Windows 上再转小写。 */
  readonly key: string
  /** 显示用路径：取该组第一次出现的原始写法。 */
  readonly cwd: string
  readonly items: readonly BlankItem[]
  readonly count: number
  /** 组内最早的 `updatedAt`，用来回答「这批放了多久」。 */
  readonly oldestAt: number
  readonly bytes: number
}

export interface BlankScan {
  readonly groups: readonly BlankGroup[]
  readonly count: number
  readonly bytes: number
  /** 空会话里未满阈值（或时间读不到）的个数——只用于提示，不进待删集。 */
  readonly tooYoung: number
}

export interface ScanInput {
  readonly sessions: readonly SummaryLike[]
  readonly now: number
  readonly currentSessionId?: string
  /** 候选门槛的天数；默认 `BLANK_MIN_AGE_DAYS`，可经设置改。 */
  readonly minAgeDays?: number
}

function millis(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function bytesOf(value: unknown): number {
  const size = millis(value)
  return size > 0 ? size : 0
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 归组键：同一目录的不同写法（尾部分隔符、Windows 大小写）要落进同一行。 */
export function groupKey(cwd: string): string {
  const normalized = normalizePath(cwd)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/**
 * 一个会话是否属于待删的空会话。
 *
 * - `hasPrompt` 必须**明确**为 `false`：`undefined` 是「宿主没给这个字段」或「日志读不全」，
 *   后者在 dst 里被有意判成「有 prompt」（宁可多留，不误删）。
 * - 子代理不单列：它的父级删掉时 archive-manager 会级联，单独列出来只会让人以为删了父还剩子。
 * - 时间读不到的不删：`updatedAt <= 0` 无法证明它够老。
 */
export function isBlankCandidate(
  summary: SummaryLike,
  now: number,
  currentSessionId?: string,
  minAgeMs: number = BLANK_MIN_AGE_MS,
): boolean {
  if (summary.hasPrompt !== false) return false
  if (isSubagent(summary)) return false
  const id = text(summary.id)
  if (id === '') return false
  if (currentSessionId !== undefined && id === currentSessionId) return false
  const updatedAt = millis(summary.updatedAt)
  if (updatedAt <= 0) return false
  return now - updatedAt >= minAgeMs
}

/**
 * 扫一遍会话列表，产出「按工作区分组」的空会话账。
 *
 * 纯函数：不读盘、不看当前时间（`now` 由调用方给），测试只测这里。
 */
export function scanBlankSessions(input: ScanInput): BlankScan {
  const groups = new Map<string, { cwd: string; items: BlankItem[] }>()
  let tooYoung = 0
  const minAgeMs = (input.minAgeDays ?? BLANK_MIN_AGE_DAYS) * 24 * 60 * 60 * 1000

  for (const summary of input.sessions) {
    if (summary.hasPrompt !== false) continue
    if (isSubagent(summary)) continue
    const id = text(summary.id)
    if (id === '') continue
    if (input.currentSessionId !== undefined && id === input.currentSessionId) continue
    if (!isBlankCandidate(summary, input.now, input.currentSessionId, minAgeMs)) {
      // 走到了这里，说明它确实是空会话、只是不够老（或时间读不到）。
      tooYoung += 1
      continue
    }
    const cwd = text(summary.cwd)
    const key = groupKey(cwd)
    const bucket = groups.get(key)
    const item: BlankItem = {
      id,
      cwd,
      updatedAt: millis(summary.updatedAt),
      bytes: bytesOf(summary.bytes),
    }
    if (bucket === undefined) groups.set(key, { cwd, items: [item] })
    else bucket.items.push(item)
  }

  const built: BlankGroup[] = []
  for (const [key, bucket] of groups) {
    const items = [...bucket.items].sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    built.push({
      key,
      cwd: bucket.cwd,
      items,
      count: items.length,
      oldestAt: items[0]?.updatedAt ?? 0,
      bytes: items.reduce((sum, item) => sum + item.bytes, 0),
    })
  }
  // 会话多的工作区排前面；同样多时，放得久的先——用户最想先清那批。
  built.sort((a, b) => b.count - a.count || a.oldestAt - b.oldestAt || a.key.localeCompare(b.key))

  return {
    groups: built,
    count: built.reduce((sum, group) => sum + group.count, 0),
    bytes: built.reduce((sum, group) => sum + group.bytes, 0),
    tooYoung,
  }
}

/**
 * 组行上显示的路径：只留最后两段。
 *
 * 完整路径在 80 列里放不下，而「dsh-plg」这种单段在两个 `Projects\` 下会重名，
 * 两段既短到放得下、又足以区分本机的实际工作区。
 */
export function shortPath(cwd: string): string {
  const parts = normalizePath(cwd).split(/[\\/]+/u).filter((part) => part !== '')
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0] ?? ''
  return `${parts.at(-2) ?? ''}\\${parts.at(-1) ?? ''}`
}

/** 一次删除计划：待删的 id、涉及几个工作区、合计多大。 */
export interface DeletePlan {
  readonly ids: readonly string[]
  readonly groups: number
  readonly bytes: number
}

/**
 * 把选中的组展开成待删清单，并剔掉受保护成员。
 *
 * `blocked` 由调用方给（当前 / 运行中 / 被占用），这里只做展开与累计——
 * 两个易错点（受保护过滤、字节求和）都在纯函数里，组件不必各写一遍。
 */
export function planDeletion(
  groups: readonly BlankGroup[],
  chosenKeys: ReadonlySet<string>,
  blocked: (id: string) => boolean,
): DeletePlan {
  const ids: string[] = []
  let bytes = 0
  let groupCount = 0
  for (const group of groups) {
    if (!chosenKeys.has(group.key)) continue
    let touched = false
    for (const item of group.items) {
      if (blocked(item.id)) continue
      ids.push(item.id)
      bytes += item.bytes
      touched = true
    }
    if (touched) groupCount += 1
  }
  return { ids, groups: groupCount, bytes }
}

/** 体积文案。空会话都很小，KB 够用；超过 1 MB 才换单位。 */
export function formatSize(bytes: number): string {
  if (bytes <= 0) return '—'
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
