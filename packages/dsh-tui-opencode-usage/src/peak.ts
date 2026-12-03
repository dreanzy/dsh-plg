/** 峰谷档：`on` 是高价档，`off` 是低价档。 */
export type PeakTier = 'on' | 'off'

export interface UtcHours {
  readonly gte?: string
  readonly lt?: string
}

/** `cost.multipliers[].when` 的嵌套条件。只实现实测出现的键，未知键一律不匹配。 */
export interface PeakWhen {
  readonly utc_days?: { readonly in?: readonly string[] }
  readonly utc_hours?: UtcHours
  readonly any?: readonly PeakWhen[]
  readonly all?: readonly PeakWhen[]
}

export interface PeakMultiplier {
  readonly factor: number
  readonly when: PeakWhen
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

function minutesOf(text: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text)
  if (match === null) return undefined
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) return undefined
  return hours * 60 + minutes
}

function matchesWhen(when: PeakWhen, day: string, minutes: number): boolean {
  const days = when.utc_days?.in
  if (days !== undefined && !days.includes(day)) return false
  const hours = when.utc_hours
  if (hours !== undefined) {
    const from = hours.gte === undefined ? undefined : minutesOf(hours.gte)
    const until = hours.lt === undefined ? undefined : minutesOf(hours.lt)
    if (hours.gte !== undefined && from === undefined) return false
    if (hours.lt !== undefined && until === undefined) return false
    if (from !== undefined && minutes < from) return false
    if (until !== undefined && minutes >= until) return false
  }
  if (when.all !== undefined && !when.all.every((inner) => matchesWhen(inner, day, minutes))) return false
  if (when.any !== undefined && !when.any.some((inner) => matchesWhen(inner, day, minutes))) return false
  return true
}

/**
 * 当前时刻的**峰谷档**。没有 multipliers 的模型返回 `undefined`：不参与峰谷计价，
 * 底栏就不该有这一档。
 */
export function peakTier(multipliers: readonly PeakMultiplier[] | undefined, now: Date): PeakTier | undefined {
  if (multipliers === undefined || multipliers.length === 0) return undefined
  const day = DAYS[now.getUTCDay()] ?? 'sun'
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  return multipliers.some((multiplier) => matchesWhen(multiplier.when, day, minutes)) ? 'on' : 'off'
}

function toMultipliers(raw: unknown): readonly PeakMultiplier[] {
  if (!Array.isArray(raw)) return []
  const out: PeakMultiplier[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.factor !== 'number' || !Number.isFinite(record.factor)) continue
    const when = record.when
    if (when === null || typeof when !== 'object') continue
    out.push({ factor: record.factor, when: when as PeakWhen })
  }
  return out
}

/** 解析 `GET /inference/go/v1/models`：模型 id → 它的倍率表（空数组表示不参与峰谷计价）。 */
export function parsePeakCatalog(raw: unknown): Map<string, readonly PeakMultiplier[]> | undefined {
  const data = (raw as { data?: unknown } | undefined)?.data
  if (!Array.isArray(data)) return undefined
  const out = new Map<string, readonly PeakMultiplier[]>()
  for (const item of data) {
    if (item === null || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    if (typeof record.id !== 'string' || record.id === '') continue
    const cost = record.cost
    const multipliers = cost === null || typeof cost !== 'object' ? undefined : (cost as { multipliers?: unknown }).multipliers
    out.set(record.id, toMultipliers(multipliers))
  }
  return out
}

/**
 * 倍率表里出现的全部上行时段，用于 hover 详情。
 * 实测形状把 `gte` 与 `lt` 拆成 `all` 组里的两项，所以配对要在组内做。
 */
export function peakWindows(multipliers: readonly PeakMultiplier[]): readonly { readonly from: string; readonly to: string; readonly factor: number }[] {
  const out: { from: string; to: string; factor: number }[] = []
  const seen = new Set<string>()
  const push = (from: string, to: string, factor: number): void => {
    const id = from + '-' + to + '-' + String(factor)
    if (seen.has(id)) return
    seen.add(id)
    out.push({ from, to, factor })
  }
  const walk = (when: PeakWhen, factor: number): void => {
    const from = when.utc_hours?.gte
    const to = when.utc_hours?.lt
    if (from !== undefined && to !== undefined) push(from, to, factor)
    if (when.all !== undefined) {
      const groupFrom = when.all.find((inner) => inner.utc_hours?.gte !== undefined)?.utc_hours?.gte
      const groupTo = when.all.find((inner) => inner.utc_hours?.lt !== undefined)?.utc_hours?.lt
      if (groupFrom !== undefined && groupTo !== undefined) push(groupFrom, groupTo, factor)
      for (const inner of when.all) walk(inner, factor)
    }
    for (const inner of when.any ?? []) walk(inner, factor)
  }
  for (const multiplier of multipliers) walk(multiplier.when, multiplier.factor)
  return out
}
