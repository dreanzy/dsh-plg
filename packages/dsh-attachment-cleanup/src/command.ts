/**
 * `/attachment-cleanup` 的输入解析与渲染。
 *
 * 四种输入，没有旗标：无参看状态、`now` 清一次、`set` 改天数、其余打用法。
 * 解析与执行分开，测试才能只验字符串不进文件系统。
 */

import { dayDiff, dayOf } from './days.js'
import { applyCleanup, listBatches, planCleanup, type ApplyResult, type CleanupPlan } from './collect.js'
import { readLastRun } from './run.js'
import { readSettings, writeSettings, type Paths, type Settings } from './settings.js'

/** 命令回执：UI 直接渲染 text。 */
export type Outcome = { readonly kind: 'success'; readonly text: string } | { readonly kind: 'error'; readonly text: string }

export type SetKey = 'clean' | 'destroy' | 'remind'

export type Parsed =
  | { readonly op: 'status' }
  | { readonly op: 'run' }
  | { readonly op: 'set'; readonly key: SetKey; readonly value: number | boolean }
  | { readonly op: 'help' }
  | { readonly op: 'bad'; readonly message: string }

/** 用法文本；坏输入与 `help` 共用。 */
export const USAGE = [
  '用法：',
  '/attachment-cleanup                     看设置、上次清理与清理目录',
  '/attachment-cleanup now                 清理一次：扫描 → 搬孤儿 → 删超期批次',
  '/attachment-cleanup set clean 7         清理天数：对象超过它才算孤儿',
  '/attachment-cleanup set destroy 30      销毁天数：批次超过它才整批销毁',
  '/attachment-cleanup set remind on|off   提醒开关（间隔 = 清理天数）',
].join('\n')

/** 三个设置项的显示名。 */
const KEY_LABEL: Record<SetKey, string> = { clean: '清理天数', destroy: '销毁天数', remind: '提醒开关' }

/** 解析 `/attachment-cleanup` 后面的原始输入。 */
export function parseInput(raw: string): Parsed {
  const parts = raw.trim().split(/\s+/u).filter((part) => part !== '')
  if (parts.length === 0) return { op: 'status' }
  const head = (parts[0] as string).toLowerCase()
  if (head === 'now') {
    return parts.length === 1 ? { op: 'run' } : { op: 'bad', message: 'now 不接受参数' }
  }
  if (head === 'status') {
    return parts.length === 1 ? { op: 'status' } : { op: 'bad', message: 'status 不接受参数' }
  }
  if (head !== 'set') return { op: 'help' }

  const key = parts[1]?.toLowerCase()
  if (key === undefined) return { op: 'bad', message: 'set 要给设置项：clean / destroy / remind' }
  if (key !== 'clean' && key !== 'destroy' && key !== 'remind') {
    return { op: 'bad', message: `未知设置项：${key}（只有 clean / destroy / remind）` }
  }
  const token = parts[2]
  if (token === undefined) return { op: 'bad', message: `set ${key} 要给值` }
  if (parts.length > 3) return { op: 'bad', message: '一次只设一项' }

  if (key === 'remind') {
    const lower = token.toLowerCase()
    if (lower === 'on' || lower === 'true' || lower === '1') return { op: 'set', key, value: true }
    if (lower === 'off' || lower === 'false' || lower === '0') return { op: 'set', key, value: false }
    return { op: 'bad', message: `remind 只接受 on / off，收到：${token}` }
  }
  if (!/^\d+$/u.test(token)) return { op: 'bad', message: `不是非负整数：${token}` }
  const value = Number(token)
  if (!Number.isSafeInteger(value)) return { op: 'bad', message: `数值过大：${token}` }
  return { op: 'set', key, value }
}

function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1)
}

/** 单个数字的大小：小到 KB 时别显示成 0.0 MB，看起来像没搬东西。 */
function size(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(0)} KB`
  return `${mb(bytes)} MB`
}

function ago(day: string | null, today: string): string {
  if (day === null) return '从未清理'
  return `${day}（${String(dayDiff(today, day))} 天前）`
}

function settingsLine(settings: Settings): string {
  const remind = settings.remind ? '提醒 开' : '提醒 关'
  return `清理 ${String(settings.cleanDays)} 天 · 销毁 ${String(settings.destroyDays)} 天 · ${remind}`
}

/** 距上次清理多少天；没有记录返回 null。 */
function daysSinceCleanup(settings: Settings, today: string): number | null {
  return settings.lastCleanupAt === null ? null : dayDiff(today, settings.lastCleanupAt)
}

/**
 * 提醒判定。间隔复用**清理天数**，不再单独配天数：
 * - 开关关 → 不提醒，行里注明「提醒已关闭」
 * - 清理天数 0 → 不提醒（0 天等于没有间隔可言）
 * - 从未清理 → 视为已到期
 */
export function reminderOf(settings: Settings, today: string): { due: boolean; days: number | null; text: string } {
  const days = daysSinceCleanup(settings, today)
  const distance = days === null ? '还没有清理记录' : `${String(days)} 天未清理`
  if (!settings.remind) return { due: false, days, text: `附件清理：${distance} · 提醒已关闭` }
  if (settings.cleanDays === 0) return { due: false, days, text: '附件清理：提醒不生效（清理天数为 0）' }
  if (days === null) {
    return { due: true, days, text: `附件清理：还没有清理记录（阈值 ${String(settings.cleanDays)} 天）` }
  }
  if (days >= settings.cleanDays) {
    return { due: true, days, text: `附件清理：已 ${String(days)} 天未清理（阈值 ${String(settings.cleanDays)} 天）` }
  }
  return { due: false, days, text: `附件清理：${String(days)} 天未清理（阈值 ${String(settings.cleanDays)} 天）` }
}

/** 状态：只读设置与目录名，不扫描。`notes` 是装配期的诊断行（例如补全树注册结果）。 */
export async function renderStatus(paths: Paths, now: Date, notes: readonly string[] = []): Promise<Outcome> {
  const { settings, warnings } = readSettings(paths.settings)
  const today = dayOf(now)
  const { batches, stale } = await listBatches(paths.root, today)
  const reminder = reminderOf(settings, today)
  const expired = batches.filter((batch) => batch.age > settings.destroyDays)

  const lines = [reminder.text, `设置：${settingsLine(settings)}`]
  const last = await readLastRun(paths)
  if (last === null) {
    lines.push(`上次清理：${ago(settings.lastCleanupAt, today)}`)
  } else if (last.ok) {
    const days = last.moved === 0 ? '没搬东西' : `搬了 ${String(last.moved)} 个 / ${size(last.bytes)}`
    const removed = last.removed === 0 ? '' : `，销毁 ${String(last.removed)} 个批次`
    lines.push(`上次清理：${last.day}（${days}${removed}，${last.seconds.toFixed(1)} 秒）`)
  } else {
    lines.push(`上次清理：${last.day} 失败（${String(last.filesFail)} 个引用源读不出来，一个文件都没动）`)
  }
  if (batches.length === 0) {
    lines.push('清理目录：0 个')
  } else {
    const oldest = batches[0] as { name: string; age: number }
    const newest = batches[batches.length - 1] as { name: string; age: number }
    lines.push(`清理目录：${String(batches.length)} 个（最早 ${oldest.name}，最新 ${newest.name}）`)
    if (expired.length > 0) {
      lines.push(`  其中超期 ${String(expired.length)} 个，下次 /attachment-cleanup now 会整批销毁`)
    }
  }
  if (stale.length > 0) {
    lines.push(`非本次清理产物：${String(stale.length)} 个目录，永不自动销毁（${stale.map((dir) => dir.name).join('、')}）`)
  }
  for (const warning of warnings) lines.push(`警告：${warning}`)
  // 诊断行为空表示一切正常——只有出问题时才占位。
  for (const note of notes) if (note !== '') lines.push(note)
  return { kind: 'success', text: lines.join('\n') }
}

function renderPlan(plan: CleanupPlan, settings: Settings): string {
  const scan = plan.scan
  const head = `预演：${String(plan.objects.count)} 个对象 / ${mb(plan.objects.bytes)} MB；strong ${String(scan.strong.size)} · suspect ${String(scan.suspect.size)}`
  const orphans = `孤儿 ${String(plan.orphans.length)} 个 / ${mb(plan.orphansBytes)} MB（清理天数 ${String(settings.cleanDays)}）`
  const held = `保留：有引用 ${String(plan.held.count)} 个；未到天数或 1 小时内 ${String(plan.tooYoung.count)} 个`
  const scanLine = `扫描 ${String(scan.filesOk)} 个文件 / ${String(Math.round(scan.textBytes / 1_048_576))} MB`
  const tornLine = scan.torn > 0 ? [`尾部未完整的日志 ${String(scan.torn)} 个（只解出已写的部分）`] : []
  return [head, orphans, held, scanLine, ...tornLine].join('\n')
}

function renderApply(plan: CleanupPlan, settings: Settings, result: ApplyResult): string {
  const lines = [renderPlan(plan, settings)]
  if (result.batch !== null) {
    const bytes = result.moved.reduce((sum, entry) => sum + entry.bytes, 0)
    lines.push(`已搬 ${String(result.moved.length)} 个 / ${mb(bytes)} MB → ${result.batch}`)
  } else {
    lines.push('没有可搬的孤儿')
  }
  if (result.skipped.length > 0) {
    lines.push(`跳过 ${String(result.skipped.length)} 个：${result.skipped.slice(0, 3).map((entry) => `${entry.rel}（${entry.reason}）`).join('、')}`)
  }
  if (result.removed.length > 0) {
    lines.push(`已销毁过期批次 ${String(result.removed.length)} 个：${result.removed.slice(0, 5).join('、')}`)
  }
  for (const error of result.errors) lines.push(`错误：${error}`)
  return lines.join('\n')
}

/** 执行一次清理。锁在调用方持有；这里只管判定、搬移与回写「上次清理日」。 */
export async function runCleanup(paths: Paths, settings: Settings, now: Date, signal?: AbortSignal): Promise<Outcome> {
  const plan = await planCleanup(settings, { dshHome: paths.dshHome, cleanupRoot: paths.root, now, signal })
  if (plan.scan.filesFail > 0) {
    const failed = plan.scan.failed.slice(0, 5).map((path) => `  ${path}`).join('\n')
    return {
      kind: 'error',
      text: [
        `清理中止：${String(plan.scan.filesFail)} 个引用源读不出来，孤儿判定不可信，一个文件都没动`,
        failed,
        '上次清理日没有更新，下次启动会重新提醒',
      ].join('\n'),
    }
  }
  const result = await applyCleanup(plan, settings, { dshHome: paths.dshHome, cleanupRoot: paths.root, now, signal })
  const next: Settings = { ...settings, lastCleanupAt: dayOf(now) }
  try {
    await writeSettings(paths.settings, next)
  } catch (error) {
    return { kind: 'error', text: `${renderApply(plan, settings, result)}\n写设置失败：${String(error)}` }
  }
  return { kind: 'success', text: renderApply(plan, settings, result) }
}

/** 改一项设置；写后立即回报当前值。 */
export async function setOption(
  paths: Paths,
  current: Settings,
  key: SetKey,
  value: number | boolean,
): Promise<Outcome> {
  const patch: Partial<Settings> =
    key === 'clean' ? { cleanDays: value as number }
      : key === 'destroy' ? { destroyDays: value as number }
        : { remind: value as boolean }
  const next: Settings = { ...current, ...patch }
  try {
    await writeSettings(paths.settings, next)
  } catch (error) {
    return { kind: 'error', text: `写设置失败：${String(error)}` }
  }
  const lines = [`已设置 ${KEY_LABEL[key]}`, settingsLine(next)]
  if (!next.remind) lines.push('提醒已关闭')
  if (next.cleanDays === 0) lines.push('清理天数 0：今天以前的对象全部算超期，提醒不生效')
  return { kind: 'success', text: lines.join('\n') }
}
