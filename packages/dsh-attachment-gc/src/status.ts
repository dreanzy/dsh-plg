/**
 * dsh-tui 底栏字段：`附件 18d` / `附件 未清理` / `附件 扫描 42%`。
 *
 * 只是常驻显示，不是弹窗，所以不参与「同一天只提醒一次」的记账；记账由 GUI 那条
 * toast 独占（见 ADR-0028）。它也充当长任务的进度条：干净时显示天数，跑清理时显示
 * 扫描百分比——命令回执要等跑完才出现，这中间只有底栏会动。
 *
 * 取服务与补全树一样要试两条路：`ctx.get('tuiStatus')` 在依赖刚就绪时可能只给一个
 * 壳，属性访问 `ctx.tuiStatus` 才是服务本体（见 `tree.ts` 与 api-watch 条目）。
 * 取不到就什么也不做，并把原因交给 `/agc` 输出的诊断行。
 */

import { dayDiff } from './days.js'
import { readSettings, type Paths, type Settings } from './settings.js'

export const FIELD_KEY = 'attachment-gc'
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
 * 底栏文案与 tone：**只在到期时占位**——没到期、提醒关掉都不显示，把底栏让给别的插件。
 * `text: null` 表示清除字段。
 */
export function statusOf(settings: Settings, today: string): { text: string | null; tone: Tone; detail: string } {
  if (settings.remindDays === 0) return { text: null, tone: 'dim', detail: '提醒已关闭' }
  if (settings.lastCleanupAt === null) {
    return { text: '附件 未清理', tone: 'warning', detail: `从未清理（提醒阈值 ${String(settings.remindDays)} 天）` }
  }
  const days = dayDiff(today, settings.lastCleanupAt)
  // 两个分支用同一句措辞：底栏关心的是「多久没清理」，不是「上次是哪天」。
  if (days >= settings.remindDays) {
    return { text: `附件 ${String(days)}d`, tone: 'warning', detail: `已 ${String(days)} 天未清理（阈值 ${String(settings.remindDays)} 天）` }
  }
  return { text: null, tone: 'dim', detail: `${String(days)} 天未清理（阈值 ${String(settings.remindDays)} 天）` }
}

/** 写一次底栏字段；返回一句可读的诊断（成功或被拒的原因）。 */
export function writeField(scope: StatusScope, text: string | undefined, tone: Tone, detail: string): string {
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
      service.setField(FIELD_KEY, text, { slot: SLOT, tone, maxCells: CELLS, detail }, scope)
      // 成功时不说话：诊断只在出问题时有价值，天天出现就是噪音。
      return ''
    } catch (error) {
      notes.push(`${label} setField 被拒（${reason(error)}）`)
    }
  }
  return '底栏：' + notes.join('；')
}

/** 按当前设置刷一次底栏；返回诊断文本。 */
export function refreshStatus(scope: StatusScope, paths: Paths, today: string): string {
  const { settings } = readSettings(paths.settings)
  const status = statusOf(settings, today)
  return writeField(scope, status.text ?? undefined, status.tone, status.detail)
}

/** 扫描进度：底栏显示百分比，命令回执要等跑完才出现，这里先给一个会动的字。 */
export function progressField(scope: StatusScope, done: number, total: number): string {
  const percent = total === 0 ? 0 : Math.min(99, Math.floor((done / total) * 100))
  return writeField(scope, `附件 扫描 ${String(percent)}%`, 'accent', `正在扫描引用：${String(done)}/${String(total)} 个日志文件`)
}
