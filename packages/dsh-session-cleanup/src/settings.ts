/**
 * 可配项：声明成插件的 `Config`（schemastery），由 Host 的 settings 服务投影成表单。
 *
 * 为什么这样而不是自己写一份 json：
 * - 四项都 `.volatile()`，设置页改动**原地生效**（不重启插件），插件里每次 `config.x.get()`
 *   读到的都是最新值；
 * - TUI 的 `/settings` 与 Web 的插件设置块读的是同一份 Host 配置，天然同源，不需要两边各写一遍；
 * - 值落在 profile 的插件配置里，删掉插件就一起没了，不会在 home 下留孤儿文件。
 *
 * 记账（上次清理日等）不在这里：那是插件写的，住 `$DSH_HOME/dsh-cleanup/state.json`。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'

/** Host settings 里的命名空间；与 entry id 同拼写。 */
export const SETTINGS_NS = 'session-cleanup'

/** 附件候选阈值默认值：对象超过 30 天才算候选。 */
export const DEFAULT_CANDIDATE_DAYS = 30
/** 空会话门槛默认值：满 7 天没动过才进候选（ADR-0037 论证过区间）。 */
export const DEFAULT_BLANK_DAYS = 7

/** 天数上限：十年。挡住手滑输入的同时不假装知道「合理值」。 */
const MAX_DAYS = 3650

/**
 * 插件的 Config。四项全是 volatile：设置页改了不重启，读侧每次取活值。
 */
export const Config = z.object({
  candidateDays: z.number().step(1).min(0).max(MAX_DAYS).default(DEFAULT_CANDIDATE_DAYS).volatile(),
  blankDays: z.number().step(1).min(0).max(MAX_DAYS).default(DEFAULT_BLANK_DAYS).volatile(),
  attachmentRemind: z.boolean().default(true).volatile(),
  blankRemind: z.boolean().default(true).volatile(),
})

/** 业务侧看到的四项。 */
export interface PluginSettings {
  readonly candidateDays: number
  readonly blankDays: number
  readonly attachmentRemind: boolean
  readonly blankRemind: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  candidateDays: DEFAULT_CANDIDATE_DAYS,
  blankDays: DEFAULT_BLANK_DAYS,
  attachmentRemind: true,
  blankRemind: true,
}

/** volatile 字段是包装对象（`{ get() }`），普通字段就是值本身。两种都吃。 */
interface FieldRef<T> {
  get?(): T
}

function readField(value: unknown, fallback: number | boolean): number | boolean {
  if (value !== null && typeof value === 'object') {
    const ref = value as FieldRef<unknown>
    if (typeof ref.get === 'function') {
      const current = ref.get()
      return current === undefined ? fallback : (current as number | boolean)
    }
    return fallback
  }
  if (value === undefined) return fallback
  return value as number | boolean
}

function clampDays(value: unknown, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
  if (number < 0) return 0
  if (number > MAX_DAYS) return MAX_DAYS
  return number
}

/** 从 Config 实例读一份快照；缺字段或形状不对时回默认值。 */
export function readConfig(config: unknown): PluginSettings {
  if (config === null || config === undefined || typeof config !== 'object') return DEFAULT_SETTINGS
  const record = config as Record<string, unknown>
  return {
    candidateDays: clampDays(readField(record['candidateDays'], DEFAULT_CANDIDATE_DAYS), DEFAULT_CANDIDATE_DAYS),
    blankDays: clampDays(readField(record['blankDays'], DEFAULT_BLANK_DAYS), DEFAULT_BLANK_DAYS),
    attachmentRemind: readField(record['attachmentRemind'], true) === true,
    blankRemind: readField(record['blankRemind'], true) === true,
  }
}

/** 插件用到的全部路径，一次算清，测试可整体替换。 */
export interface Paths {
  /** 用户 home。 */
  readonly home: string
  /** 宿主 home：`$DSH_HOME` 或 `~/.dsh`。 */
  readonly dshHome: string
  /** 本插件的数据根：`$DSH_HOME/dsh-cleanup`。 */
  readonly dataRoot: string
  /** 记账文件。 */
  readonly state: string
  /** 清理互斥锁；与记账同目录。 */
  readonly lock: string
  /** dst 的数据根（`$DSH_TUI_HOME` 或 `~/.dsh-tui`）；只用于读它那份会话索引。 */
  readonly tuiHome: string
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
  const tuiHome = override('DSH_TUI_HOME') ?? join(home, '.dsh-tui')
  const dataRoot = join(dshHome, 'dsh-cleanup')
  return {
    home,
    dshHome,
    dataRoot,
    state: join(dataRoot, 'state.json'),
    lock: join(dataRoot, '.cleanup.lock'),
    tuiHome,
  }
}
