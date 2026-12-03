/**
 * 域开关的进程内视图。
 *
 * 装配是同步的，磁盘是异步的：`apply` 那一刻同步读一次，之后由设置路由写入并
 * `refresh()`。所有"这个域开不开"的判断都问它，不各自去读盘——否则一次点击可能
 * 让四个域在不同时刻看到不同的开关值。
 */

import type { DomainId, SettingsOptions, SpaceSettings } from './settings.js'
import { readSettingsSync, writeDomains } from './settings.js'

export interface DomainGate {
  /** 某个域此刻是否启用。 */
  enabled(id: DomainId): boolean
  /** 当前设置（只读）。 */
  settings(): SpaceSettings
  /** 上次读盘的降级说明；正常为空。 */
  warnings(): readonly string[]
  /** 重读磁盘，返回最新设置。 */
  refresh(): SpaceSettings
  /** 写部分开关；成功后刷新内存视图。 */
  set(patch: Partial<Record<DomainId, boolean>>): Promise<{ settings: SpaceSettings; warnings: string[] }>
}

export function createGate(options: SettingsOptions = {}): DomainGate {
  let current = readSettingsSync(options)
  return {
    enabled(id) {
      return current.settings.domains[id]
    },
    settings() {
      return current.settings
    },
    warnings() {
      return current.warnings
    },
    refresh() {
      current = readSettingsSync(options)
      return current.settings
    },
    async set(patch) {
      const result = await writeDomains(patch, options)
      current = { settings: result.settings, warnings: result.warnings }
      return result
    },
  }
}
