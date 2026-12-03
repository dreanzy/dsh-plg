import type { PeakTier } from './peak.js'
import { isRateLimited, type UsageSnapshot } from './usage.js'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** 本地时区的 HH:MM；解析不出就退回占位。 */
function clockOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--'
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}

function weekdayOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '周?'
  return WEEKDAYS[date.getDay()] ?? '周?'
}

/** 把 `HH:MM` 从 UTC 换算到本地时区。shortcut: 固定用 1 月 3 日做基准，跨午夜的时段不折行。 */
function localClock(utc: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(utc)
  if (match === null) return utc
  const date = new Date(Date.UTC(2000, 0, 3, Number(match[1]), Number(match[2]), 0))
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}

function monthDayOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '?/?'
  return String(date.getMonth() + 1) + '/' + String(date.getDate())
}

/** 用量到达这个百分比就在数字后打标记：`setField` 没有字形属性，加粗做不了。 */
export const HOT_PERCENT = 80
/** 热窗口的标记；换标记只动这一处。 */
export const HOT_MARK = '!'

/** 底栏上的纯数值段：三个**已用百分比**，不带标签，靠位置分辨窗口。 */
export function usageText(snapshot: UsageSnapshot): string {
  const cell = (percent: number): string => percent + '%' + (percent >= HOT_PERCENT ? HOT_MARK : '')
  return cell(snapshot.rolling.percent) + '|' + cell(snapshot.weekly.percent) + '|' + cell(snapshot.monthly.percent)
}

/** 百分比段的 tone：取三个窗口的最大值，阈值分三档。 */
export function usageTone(snapshot: UsageSnapshot): 'dim' | 'warning' | 'error' {
  const top = Math.max(snapshot.rolling.percent, snapshot.weekly.percent, snapshot.monthly.percent)
  if (top >= 95) return 'error'
  if (top >= 80) return 'warning'
  return 'dim'
}

/** **峰谷档**的 tone：低价绿、高价红。 */
export function peakTone(tier: PeakTier): 'success' | 'error' {
  return tier === 'on' ? 'error' : 'success'
}

export interface DetailInput {
  readonly snapshot: UsageSnapshot
  readonly tier: PeakTier | undefined
  /** 最近一次取数是否失败；快照仍是上一次成功的那份。 */
  readonly failed: boolean
  /** 该模型的峰谷时段表；缺省时详情只写档位。 */
  readonly windows?: readonly { readonly from: string; readonly to: string; readonly factor: number }[]
}

/** **悬停详情**：一屏单行，写清三个窗口的重置时刻、峰谷档与更新时间。 */
export function detailText(input: DetailInput): string {
  const { snapshot } = input
  const parts: string[] = []
  if (isRateLimited(snapshot)) parts.push('已限流')
  parts.push('5h ' + snapshot.rolling.percent + '% 重置 ' + clockOf(snapshot.rolling.resetsAt))
  parts.push('周 ' + snapshot.weekly.percent + '% 重置 ' + weekdayOf(snapshot.weekly.resetsAt))
  parts.push('月 ' + snapshot.monthly.percent + '% 重置 ' + monthDayOf(snapshot.monthly.resetsAt))
  if (input.tier !== undefined) {
    const label = input.tier === 'on' ? '峰谷 on 高价' : '峰谷 off 低价'
    const windows = input.windows ?? []
    const factor = windows[0]?.factor
    const rate = factor === undefined ? '' : ' ×' + String(factor)
    const spans = windows.slice(0, 2).map((window) => localClock(window.from) + '–' + localClock(window.to)).join(' ')
    parts.push(spans === '' ? label + rate : label + rate + ' ' + spans)
  }
  const stamp = clockOf(new Date(snapshot.fetchedAt).toISOString())
  parts.push(input.failed ? '更新 ' + stamp + '（取数失败）' : '更新 ' + stamp)
  return parts.join(' · ')
}