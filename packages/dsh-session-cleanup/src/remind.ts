/**
 * 两面的提醒判定。三面（命令回执、TUI 底栏一格、GUI toast）共用这里，避免各说一套。
 *
 * 两条口径不同源，这是刻意的：
 * - 附件面是**时间驱动**：距上次清理超过阈值就出声。底栏与 toast 都负担不起一次 6.5 秒的
 *   日志扫描，所以它不能回答「现在真的有孤儿吗」，只能回答「已经很久没清了」。
 * - 空会话面是**候选驱动**：会话列表就在手边，有满门槛的候选才出声。
 *
 * 两面的天数只用于比较与展示：同时到期时显示天数更大的那条（越久没清越该提醒），
 * 相等时附件优先。
 */

import { dayDiff } from './attach/days.js'
import type { T } from './i18n.js'
import type { PluginSettings } from './settings.js'
import type { State } from './state.js'

export type Face = 'attachment' | 'blank'

/** 空会话候选的汇总：只带提醒需要看的两个数。 */
export interface BlankCandidates {
  readonly count: number
  /** 候选里最旧的一条有多久没动过；没有候选时为 null。 */
  readonly oldestAgeDays: number | null
}

export interface FaceStatus {
  readonly face: Face
  /** 这一刻该不该出声（开关、阈值、记账都算过）。 */
  readonly due: boolean
  /** 距上次清理/清空的日历日数；没有记录为 null。 */
  readonly days: number | null
  /** 底栏用的短文本，如 `附件 45d`；没有记录时 `附件 未清理`。 */
  readonly chip: string
  /** 回执与卡片用的长文案。 */
  readonly text: string
  readonly detail: string
}

export interface ReminderStatus {
  readonly attachment: FaceStatus
  readonly blank: FaceStatus
  /** 该显示哪一面；两面都不到期为 null。 */
  readonly show: Face | null
}

function since(today: string, day: string | null): number | null {
  return day === null ? null : dayDiff(today, day)
}

/** 附件面：开关 → 阈值 0 → 从未清理 → 距上次清理天数。 */
export function attachmentFace(t: T, settings: PluginSettings, state: State, today: string): FaceStatus {
  const days = since(today, state.lastCleanupAt)
  const base = { face: 'attachment' as const, days }
  if (!settings.attachmentRemind) {
    return { ...base, due: false, chip: '', text: t('remind-attach-off'), detail: state.lastCleanupAt ?? '' }
  }
  if (settings.candidateDays === 0) {
    return { ...base, due: false, chip: '', text: t('remind-attach-zero'), detail: '' }
  }
  if (days === null) {
    return {
      ...base,
      due: true,
      chip: t('chip-never', { label: '附件' }),
      text: t('remind-attach-never', { threshold: settings.candidateDays }),
      detail: t('remind-attach-never', { threshold: settings.candidateDays }),
    }
  }
  const due = days >= settings.candidateDays
  return {
    ...base,
    due,
    chip: t('chip-attach', { days }),
    text: due
      ? t('remind-attach-due', { days, threshold: settings.candidateDays })
      : t('remind-attach-since', { days, threshold: settings.candidateDays }),
    detail: t('remind-attach-since', { days, threshold: settings.candidateDays }),
  }
}

/** 空会话面：开关 → 有没有候选 → 距上次清空天数。 */
export function blankFace(
  t: T,
  settings: PluginSettings,
  state: State,
  today: string,
  candidates: BlankCandidates,
): FaceStatus {
  const days = since(today, state.lastBlankCleanupAt)
  const base = { face: 'blank' as const, days }
  if (!settings.blankRemind) {
    return { ...base, due: false, chip: '', text: t('remind-blank-off'), detail: state.lastBlankCleanupAt ?? '' }
  }
  if (candidates.count === 0) {
    return { ...base, due: false, chip: '', text: t('remind-blank-none', { days: settings.blankDays }), detail: '' }
  }
  const age = candidates.oldestAgeDays === null
    ? t('age-min', { days: settings.blankDays })
    : t('age-oldest', { days: candidates.oldestAgeDays })
  return {
    ...base,
    due: true,
    chip: days === null ? t('chip-never', { label: '空' }) : t('chip-blank', { days }),
    text: days === null
      ? t('remind-blank-never', { count: candidates.count, age })
      : t('remind-blank-count', { count: candidates.count, age, days }),
    detail: `${String(candidates.count)} · ${age}`,
  }
}

/** 同时到期时取天数更大的那条；相等附件优先；没有记录视为最久（无穷大）。 */
export function pickFace(attachment: FaceStatus, blank: FaceStatus): Face | null {
  if (!attachment.due && !blank.due) return null
  if (attachment.due && !blank.due) return 'attachment'
  if (blank.due && !attachment.due) return 'blank'
  const left = attachment.days ?? Number.POSITIVE_INFINITY
  const right = blank.days ?? Number.POSITIVE_INFINITY
  if (left === right) return 'attachment'
  return left > right ? 'attachment' : 'blank'
}

export function reminderOf(
  t: T,
  settings: PluginSettings,
  state: State,
  today: string,
  candidates: BlankCandidates,
): ReminderStatus {
  const attachment = attachmentFace(t, settings, state, today)
  const blank = blankFace(t, settings, state, today, candidates)
  return { attachment, blank, show: pickFace(attachment, blank) }
}
