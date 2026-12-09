/**
 * 设置与路径：`~/.dsh-cleanup/settings.json`。
 *
 * 设置与清理批次目录放在同一处是刻意的——它们是同一件事的两面（两个天数、提醒开关、上次
 * 清理日、上次提醒日），而这个目录本来就是插件唯一的写入目标。代价写进了 ADR-0028：
 * 删掉 `~/.dsh-cleanup` 等于把设置一起删掉，回到默认值。
 *
 * 读失败一律回默认值并带上 warning，不做「读不到就报错」：清理命令永远要能跑。
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { parseDay } from './days.js'

/** 落盘格式版本；读到不认识的值按当前版本解析并 warning。 */
export const SETTINGS_VERSION = 1

/** 默认清理天数与销毁天数：30 / 30。提醒是开关，默认开。 */
export const DEFAULT_DAYS = 30

/** 自动清理已取消（见 ADR-0028），提醒默认开（见 ADR-0029）。 */
export interface Settings {
  readonly version: number
  /** 对象 mtime 距今天数严格大于它才算孤儿（`> 0` 即今天以外）。 */
  readonly cleanDays: number
  /** 清理批次目录的日期距今天数严格大于它才删。 */
  readonly destroyDays: number
  /** 提醒开关；间隔复用 `cleanDays`，不再单独配天数。 */
  readonly remind: boolean
  /** 上次真正跑完清理的本地日期 `YYYY-MM-DD`；从未清理为 null。 */
  readonly lastCleanupAt: string | null
  /** 上次弹出过提醒的本地日期；同一天不重复弹。 */
  readonly lastPromptAt: string | null
}

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  cleanDays: DEFAULT_DAYS,
  destroyDays: DEFAULT_DAYS,
  remind: true,
  lastCleanupAt: null,
  lastPromptAt: null,
}

/** 插件用到的全部路径，一次算清，测试可整体替换。 */
export interface Paths {
  /** 宿主 home：`$DSH_HOME` 或 `~/.dsh`。 */
  readonly dshHome: string
  /** 清理根：`$DSH_CLEANUP_ROOT` 或 `~/.dsh-cleanup`。 */
  readonly root: string
  readonly settings: string
  /** 清理互斥锁；与 settings 同目录，避免再造一层。 */
  readonly lock: string
}

export function resolvePaths(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): Paths {
  const override = (name: string): string | undefined => {
    const value = env[name]
    return value === undefined || value.trim() === '' ? undefined : value
  }
  const dshHome = override('DSH_HOME') ?? resolveDshHome(undefined, env)
  const root = override('DSH_CLEANUP_ROOT') ?? join(home, '.dsh-cleanup')
  return {
    dshHome,
    root,
    settings: join(root, 'settings.json'),
    lock: join(root, '.cleanup.lock'),
  }
}

function readDays(value: unknown, fallback: number, label: string, warnings: string[]): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    warnings.push(`${label} 不是非负整数，按默认 ${String(fallback)} 处理`)
    return fallback
  }
  return value
}

function readBoolean(value: unknown, fallback: boolean, label: string, warnings: string[]): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    warnings.push(`${label} 不是布尔值，按默认「${fallback ? '开' : '关'}」处理`)
    return fallback
  }
  return value
}

function readDayOrNull(value: unknown, label: string, warnings: string[]): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || parseDay(value) === null) {
    warnings.push(`${label} 不是 YYYY-MM-DD，按「没有记录」处理`)
    return null
  }
  return value
}

/** 解析 settings.json；任何一处不合规都回默认值并给出可读 warning。 */
export function parseSettings(text: string): { settings: Settings; warnings: string[] } {
  const warnings: string[] = []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { settings: DEFAULT_SETTINGS, warnings: ['settings.json 不是合法 JSON，本次按默认值处理'] }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { settings: DEFAULT_SETTINGS, warnings: ['settings.json 顶层不是对象，本次按默认值处理'] }
  }
  const record = raw as Record<string, unknown>
  const version = typeof record['version'] === 'number' ? record['version'] : SETTINGS_VERSION
  if (version !== SETTINGS_VERSION) warnings.push(`settings.json 版本 ${String(version)} 不认识，按 ${String(SETTINGS_VERSION)} 解析`)
  return {
    settings: {
      version: SETTINGS_VERSION,
      cleanDays: readDays(record['cleanDays'], DEFAULT_DAYS, '清理天数', warnings),
      destroyDays: readDays(record['destroyDays'], DEFAULT_DAYS, '销毁天数', warnings),
      remind: readBoolean(record['remind'], true, '提醒开关', warnings),
      lastCleanupAt: readDayOrNull(record['lastCleanupAt'], '上次清理日', warnings),
      lastPromptAt: readDayOrNull(record['lastPromptAt'], '上次提醒日', warnings),
    },
    warnings,
  }
}

export function serializeSettings(settings: Settings): string {
  return JSON.stringify({
    version: SETTINGS_VERSION,
    cleanDays: settings.cleanDays,
    destroyDays: settings.destroyDays,
    remind: settings.remind,
    lastCleanupAt: settings.lastCleanupAt,
    lastPromptAt: settings.lastPromptAt,
  }, null, 2) + '\n'
}

/** 同步读：命令路径与启动提醒都要它，读的是一个几百字节的小文件。 */
export function readSettings(file: string): { settings: Settings; warnings: string[] } {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { settings: DEFAULT_SETTINGS, warnings: [] }
    return { settings: DEFAULT_SETTINGS, warnings: [`settings.json 读取失败：${String(error)}`] }
  }
  return parseSettings(text)
}

/**
 * 读改写。锁由调用方持有（清理与 set 是两个写者），这里只负责原子落盘。
 */
export async function writeSettings(file: string, settings: Settings): Promise<void> {
  await writeFileAtomic(file, serializeSettings(settings), { mode: 0o600, dirMode: 0o700 })
}
