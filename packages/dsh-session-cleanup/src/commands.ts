/**
 * `/session-cleanup` 与 `/sc` 的输入解析与 `status` 渲染。
 *
 * 四个域，都没有参数：`session` / `blank-session` / `attachment` 各开一屏，`status` 只看不动。
 * 解析与执行分开，测试才能只验字符串不进文件系统。
 *
 * 旧写法（`now`、`set …`、`settings …`）落到 `bad` 并给出新写法——宿主没有别名机制，
 * 留着旧解析只会让用法文本与补全树各说一套。
 */

import type { T } from './i18n.js'
import type { ReminderStatus } from './remind.js'
import type { PluginSettings } from './settings.js'
import type { State } from './state.js'

/** 命令回执：UI 直接渲染 text。 */
export type Outcome = { readonly kind: 'success'; readonly text: string } | { readonly kind: 'error'; readonly text: string }

/** 四个域。 */
export type Domain = 'session' | 'blank-session' | 'attachment' | 'status'

const DOMAINS: readonly Domain[] = ['session', 'blank-session', 'attachment', 'status']

export type Parsed =
  | { readonly op: 'domain'; readonly domain: Domain }
  | { readonly op: 'bad'; readonly message: string }

/** 解析命令后面的原始输入。 */
export function parseInput(raw: string): Parsed {
  const parts = raw.trim().split(/\s+/u).filter((part) => part !== '')
  if (parts.length === 0) return { op: 'domain', domain: 'status' }
  const head = (parts[0] as string).toLowerCase()
  if (head === 'now') return { op: 'bad', message: 'now' }
  if (head === 'set') return { op: 'bad', message: 'set' }
  if (head === 'settings') return { op: 'bad', message: 'settings' }
  const domain = DOMAINS.find((candidate) => candidate === head)
  if (domain === undefined) return { op: 'bad', message: 'unknown:' + head }
  if (parts.length > 1) return { op: 'bad', message: 'args:' + domain }
  return { op: 'domain', domain }
}

/** 解析结果对应的回执文案；`ok` 时是域本身，交由调用方执行。 */
export function badOutcome(t: T, message: string, usage: string): Outcome {
  if (message === 'now') return { kind: 'error', text: t('bad-legacy-now') + '\n\n' + usage }
  if (message === 'set') return { kind: 'error', text: t('bad-legacy-set') + '\n\n' + usage }
  if (message === 'settings') return { kind: 'error', text: t('bad-legacy-settings') + '\n\n' + usage }
  if (message.startsWith('args:')) return { kind: 'error', text: t('bad-no-args', { domain: message.slice(5) }) }
  return { kind: 'error', text: t('bad-unknown', { name: message.slice(8) }) + '\n\n' + usage }
}

/** 用法文本；坏输入与 `status` 的尾巴共用。 */
export function usageText(t: T, command: string, short: string, blankDays: number): string {
  return [
    t('usage-head'),
    t('usage-session', { cmd: command }),
    t('usage-blank', { cmd: command, days: blankDays }),
    t('usage-attachment', { cmd: command }),
    t('usage-status', { cmd: command }),
    '',
    t('usage-hint', { short }),
  ].join('\n')
}

function size(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

/** `status` 的输入：全部来自小文件与手边的列表，不做日志扫描。 */
export interface StatusInput {
  readonly settings: PluginSettings
  readonly state: State
  readonly reminder: ReminderStatus
  readonly objects: { readonly count: number; readonly bytes: number }
  readonly sessions: { readonly total: number }
  readonly blank: { readonly count: number; readonly oldestAgeDays: number | null }
  readonly today: string
  readonly warnings: readonly string[]
  /** 装配期诊断行；空串表示一切正常，不占位。 */
  readonly notes: readonly string[]
}

function sinceText(t: T, days: number | null): string {
  return days === null ? t('status-since-never') : t('status-since', { days })
}

function flagsText(t: T, days: number, enabled: boolean): string {
  return t('status-flags', { days, state: enabled ? t('on') : t('off') })
}

/** 一组「距上次清理 + 保留天数 + 提醒开关」，到期时尾巴加一句。 */
function stateLine(t: T, days: number | null, keep: number, enabled: boolean, due: boolean): string {
  const parts = [sinceText(t, days), flagsText(t, keep, enabled)]
  if (due) parts.push(t('status-due'))
  return parts.join(' · ')
}

/**
 * 只看不动：按「会话 / 空会话 / 图片」三块分开，最后是提示。
 *
 * 分块的理由是这三件事的判据完全不同（会话按工作区手选、空会话按天数自动到期、图片按引用扫描），
 * 混成一段长句读起来像同一条流程的三个数字。
 */
export function renderStatus(t: T, input: StatusInput): Outcome {
  const settings = input.settings
  const blankLine = input.blank.count === 0
    ? t('status-blank-none')
    : t('status-blank-candidates', {
      count: input.blank.count,
      days: input.blank.oldestAgeDays ?? 0,
    })

  const lines = [
    t('status-block-session'),
    '  ' + t('status-session-total', { count: input.sessions.total }),
    t('status-block-blank'),
    '  ' + blankLine,
    '  ' + stateLine(t, input.reminder.blank.days, settings.blankDays, settings.blankRemind, input.reminder.blank.due),
    t('status-block-image'),
    '  ' + t('status-image-size', { count: input.objects.count, size: size(input.objects.bytes) }),
    '  ' + stateLine(t, input.reminder.attachment.days, settings.candidateDays, settings.attachmentRemind, input.reminder.attachment.due),
  ]
  if (input.state.lastRun !== null) {
    const run = input.state.lastRun
    lines.push('  ' + (run.failed > 0
      ? t('status-last-run-failed', { count: run.failed })
      : t('status-last-run-ok', { count: run.deleted, size: size(run.bytes), seconds: run.seconds.toFixed(1) })))
  }

  const hints = [...input.warnings, ...input.notes].filter((line) => line !== '')
  if (hints.length > 0) {
    lines.push(t('status-block-hint'))
    for (const hint of hints) lines.push('  ' + hint)
  }
  return { kind: 'success', text: lines.join('\n') }
}
