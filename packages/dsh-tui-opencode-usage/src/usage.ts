/** 一个用量窗口在一次取数时的读数。 */
export type WindowStatus = 'ok' | 'rate-limited'

export interface UsageWindow {
  /** 已用百分比，0–100 的整数。 */
  readonly percent: number
  /** 限额重置时刻，ISO 8601。 */
  readonly resetsAt: string
  /** 服务端对该窗口的限流状态。 */
  readonly status: WindowStatus
}

/** 三个**用量窗口**（5 小时、周、月）加取数时刻。 */
export interface UsageSnapshot {
  readonly rolling: UsageWindow
  readonly weekly: UsageWindow
  readonly monthly: UsageWindow
  /** 取数成功的墙钟时间（毫秒）。 */
  readonly fetchedAt: number
}

function toWindow(raw: unknown): UsageWindow | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const percent = typeof record.percent === 'number' && Number.isFinite(record.percent) ? record.percent : undefined
  // 超界数值按形状不对处理：宁可少一行，也不显示 103%。
  if (percent === undefined || percent < 0 || percent > 100) return undefined
  const resetsAt = typeof record.resetsAt === 'string' && record.resetsAt !== '' ? record.resetsAt : undefined
  if (resetsAt === undefined) return undefined
  const status: WindowStatus = record.status === 'rate-limited' ? 'rate-limited' : 'ok'
  return { percent: Math.round(percent), resetsAt, status }
}

/** 解析 `GET /inference/go/v1/usage` 的响应体；任一窗口不合形就整份丢弃。 */
export function parseUsage(raw: unknown, fetchedAt: number): UsageSnapshot | undefined {
  const usage = (raw as { usage?: unknown } | undefined)?.usage
  if (usage === null || typeof usage !== 'object') return undefined
  const record = usage as Record<string, unknown>
  const rolling = toWindow(record.rolling)
  const weekly = toWindow(record.weekly)
  const monthly = toWindow(record.monthly)
  if (rolling === undefined || weekly === undefined || monthly === undefined) return undefined
  return { rolling, weekly, monthly, fetchedAt }
}

/** 任一窗口被限流。 */
export function isRateLimited(snapshot: UsageSnapshot): boolean {
  return snapshot.rolling.status === 'rate-limited' || snapshot.weekly.status === 'rate-limited' || snapshot.monthly.status === 'rate-limited'
}
