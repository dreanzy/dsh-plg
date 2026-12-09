/**
 * dsh-tui 底栏的一个字段。
 *
 * 一格显示「此刻最该看的东西」，按优先级切换：扫描中 `附件 扫描 42%` → 跑完 10 秒
 * `附件 搬3个` → 到期 `附件 18d` → 未到期不存在（不打扰）。
 *
 * 未到期时字段被清掉，代价是 `/settings` 底栏设置里那段时间看不到这一项开关——DST
 * 只列此刻存在的字段。这是刻意的取舍：不打扰优先于设置页里常年挂一行。
 *
 * 取服务要试两条路：`ctx.get('tuiStatus')` 在依赖刚就绪时可能只给一个壳，属性访问
 * `ctx.tuiStatus` 才是服务本体（见 `tree.ts` 与 api-watch 条目）。
 */

import { dayDiff } from './days.js'
import { readSettings, type Paths, type Settings } from './settings.js'

/** 底栏字段 key；同时是 `/settings` 里那一项的标识。 */
export const FIELD_KEY = 'attachment-cleanup'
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

/**
 * 提示字段的文案与 tone。`text: null` 表示**清掉这个字段**——未到期、提醒关闭、
 * 清理天数为 0 都不占位，把底栏让给别的插件。
 *
 * 代价说在明处：DST 的底栏设置只列此刻存在的字段，所以这几段时间里 `/settings` 里
 * 不会出现这一项开关；到期那天它才出现。
 */
export function statusOf(settings: Settings, today: string): { text: string | null; tone: Tone; detail: string } {
  if (!settings.remind) return { text: null, tone: 'dim', detail: '提醒已关闭' }
  if (settings.cleanDays === 0) return { text: null, tone: 'dim', detail: '清理天数为 0，提醒不生效' }
  if (settings.lastCleanupAt === null) {
    return { text: '附件 未清理', tone: 'warning', detail: `从未清理（阈值 ${String(settings.cleanDays)} 天）` }
  }
  const days = dayDiff(today, settings.lastCleanupAt)
  if (days >= settings.cleanDays) {
    return { text: `附件 ${String(days)}d`, tone: 'warning', detail: `已 ${String(days)} 天未清理（阈值 ${String(settings.cleanDays)} 天）` }
  }
  return { text: null, tone: 'dim', detail: `${String(days)} 天未清理（阈值 ${String(settings.cleanDays)} 天）` }
}

/** 写一个字段；`text` 传 undefined 或空串即清除。返回一句可读的诊断（成功时为空串）。 */
export function writeField(
  scope: StatusScope,
  key: string,
  text: string | undefined,
  tone: Tone,
  detail: string,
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
      service.setField(key, text, { slot: SLOT, tone, maxCells: CELLS, detail }, scope)
      // 成功时不说话：诊断只在出问题时有价值，天天出现就是噪音。
      return ''
    } catch (error) {
      notes.push(`${label} setField 被拒（${reason(error)}）`)
    }
  }
  return `底栏「${key}」：` + notes.join('；')
}

/** 按当前设置刷提示字段；未到期时这会清掉该字段。返回诊断文本。 */
export function refreshStatus(scope: StatusScope, paths: Paths, today: string): string {
  const { settings } = readSettings(paths.settings)
  const status = statusOf(settings, today)
  return writeField(scope, FIELD_KEY, status.text ?? undefined, status.tone, status.detail)
}

/** 扫描进度：写同一格，替换掉到期提示；跑完由 `clearProgress` 交回。 */
export function progressField(scope: StatusScope, done: number, total: number): string {
  const percent = total === 0 ? 0 : Math.min(99, Math.floor((done / total) * 100))
  return writeField(
    scope,
    FIELD_KEY,
    `附件 扫描 ${String(percent)}%`,
    'accent',
    `正在扫描引用：${String(done)}/${String(total)} 个日志文件`,
  )
}

/** 撤掉进度；扫描结束、失败、取消都要调。 */
export function clearProgress(scope: StatusScope): string {
  return writeField(scope, FIELD_KEY, undefined, 'dim', '扫描结束')
}
