/**
 * 「天」的算术：本地日历日，不是毫秒。
 *
 * 用户可设的三个天数（清理/销毁/提醒）都以本地日历日为口径，0 表示「今天以前
 * 全部算超期」。用 UTC 毫秒换算日序，避开夏令时让某天变成 23 或 25 小时。
 */

const DAY_MS = 86_400_000

/** `YYYY-MM-DD`；非法串返回 null。 */
export function parseDay(text: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text)
  if (match === null) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const stamp = Date.UTC(year, month - 1, day)
  const round = new Date(stamp)
  if (round.getUTCFullYear() !== year || round.getUTCMonth() !== month - 1 || round.getUTCDate() !== day) return null
  return text
}

/** 本地日历日 `YYYY-MM-DD`。 */
export function dayOf(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 日序：用于相减，与时区无关。 */
function dayNumber(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(day)
  if (match === null) throw new Error(`不是合法日期：${day}`)
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS)
}

/** `later - earlier` 的日历日差；`later` 更早时为负。 */
export function dayDiff(later: string, earlier: string): number {
  return dayNumber(later) - dayNumber(earlier)
}

/** 清理批次目录名：`YYYY-MM-DDTHH-mm-ss`（冒号在 Windows 路径里非法）。 */
export function batchName(date: Date): string {
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((value) => String(value).padStart(2, '0'))
    .join('-')
  return `${dayOf(date)}T${time}`
}

/** 批次目录名里的日期；名字不合格式返回 null。 */
export function batchDay(name: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}-\d{2}-\d{2}$/u.exec(name)
  return match === null ? null : parseDay(match[1] ?? '')
}
