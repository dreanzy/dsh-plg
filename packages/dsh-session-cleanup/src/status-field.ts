/**
 * dsh-tui 底栏的一个字段，key 为 `session-cleanup`。
 *
 * 一格显示「此刻最该动的那一面」：附件到期显示 `附件 45d`，空会话到期显示 `空 20d`；
 * 都没有时整格消失，不打扰。扫描期间临时顶成 `扫描 42%`。
 *
 * 取服务要试两条路：`ctx.get('tuiStatus')` 在依赖刚就绪时可能只给一个壳，属性访问
 * `ctx.tuiStatus` 才是服务本体（见 docs/dsh-api-watch.md）。
 */

import type { ReminderStatus } from './remind.js'

/** 底栏字段 key；与 entry id 同拼写。 */
export const FIELD_KEY = 'session-cleanup'
const SLOT = 'left-tail'
const CELLS = 32

export type Tone = 'dim' | 'accent' | 'success' | 'warning' | 'error'

interface StatusService {
  setField?(key: string, text: string | undefined, options: Record<string, unknown>, ctx: unknown): void
}

/** 能取服务的两种形态：cordis ctx 与 inject 回调给的子 ctx。 */
export interface StatusScope {
  readonly tuiStatus?: unknown
  get?(name: string): unknown
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 字段的文案与 tone；`text: null` 表示清掉这一格。 */
export function fieldOf(reminder: ReminderStatus): { text: string | null; tone: Tone; detail: string } {
  if (reminder.show === null) return { text: null, tone: 'dim', detail: '' }
  const face = reminder.show === 'attachment' ? reminder.attachment : reminder.blank
  return { text: face.chip, tone: 'warning', detail: face.text }
}

/** 写一个字段；`text` 传 undefined 或空串即清除。返回一句可读的诊断（成功时为空串）。 */
export function writeField(
  scope: StatusScope,
  key: string,
  text: string | undefined,
  tone: Tone,
  detail: string,
  context?: unknown,
): string {
  const notes: string[] = []
  const sources: { label: string; value: unknown }[] = []
  try {
    sources.push({ label: '属性访问', value: scope.tuiStatus })
  } catch (error) {
    notes.push(`属性访问抛错（${reason(error)}）`)
  }
  if (typeof scope.get === 'function') {
    try {
      sources.push({ label: 'get()', value: scope.get('tuiStatus') })
    } catch (error) {
      notes.push(`get() 抛错（${reason(error)}）`)
    }
  }

  for (const { label, value } of sources) {
    if (value === null || value === undefined) {
      notes.push(`${label} → ${String(value)}`)
      continue
    }
    const service = value as StatusService
    if (typeof service.setField !== 'function') {
      notes.push(`${label} → 无 setField`)
      continue
    }
    try {
      service.setField(key, text, { slot: SLOT, tone, maxCells: CELLS, detail }, context ?? scope)
      // 成功时不说话：诊断只在出问题时有价值，天天出现就是噪音。
      return ''
    } catch (error) {
      notes.push(`${label} setField 被拒（${reason(error)}）`)
    }
  }
  return `底栏「${key}」：` + notes.join('；')
}

/** 按当前提醒状态刷这一格；未到期时清掉它。返回诊断文本。 */
export function refreshField(scope: StatusScope, reminder: ReminderStatus, context?: unknown): string {
  const field = fieldOf(reminder)
  return writeField(scope, FIELD_KEY, field.text ?? undefined, field.tone, field.detail, context)
}
