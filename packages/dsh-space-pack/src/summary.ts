/**
 * 四域摘要：给 chip 与设置页页头用的那一份。
 *
 * 只读、只汇总「当前工作区此刻绑了哪张 pack、叫什么名字」，不参与求值链，
 * 也不写盘。四域各自读自己的策略文件；一个域读失败只让那一行降级，不连坐。
 */

import { loadState as loadMcp } from './domains/mcp/store.js'
import { loadState as loadModel, resolve as resolveModel } from './domains/model/policy.js'
import { loadState as loadPlugin } from './domains/plugin/store.js'
import { loadState as loadSkill } from './domains/skill/store.js'
import { DOMAIN_IDS, type DomainId } from './settings.js'

export interface DomainSummary {
  readonly id: DomainId
  /** 该域此刻是否启用（来自域开关，不是 pack 内容）。 */
  readonly enabled: boolean
  /** 工作区绑定表的原始值；未绑定为 null，可能指向已删除的 pack。 */
  readonly binding: string | null
  /** 求值后的生效 pack id。 */
  readonly packId: string
  /** 求值后的生效 pack 名。 */
  readonly packName: string
}

type Row = Omit<DomainSummary, 'id' | 'enabled'>

async function rowOf(id: DomainId, cwd: string): Promise<Row> {
  if (id === 'model') {
    const state = await loadModel(cwd)
    const resolved = resolveModel(state, cwd)
    return { binding: state.binding, packId: resolved.id, packName: resolved.pack.name }
  }
  if (id === 'skill') {
    const state = await loadSkill(cwd)
    return { binding: state.binding, packId: state.packId, packName: state.pack?.name ?? '默认' }
  }
  if (id === 'mcp') {
    const state = await loadMcp(cwd)
    return { binding: state.binding, packId: state.packId, packName: state.pack?.name ?? '默认' }
  }
  const state = await loadPlugin(cwd)
  return { binding: state.binding, packId: state.packId, packName: state.pack?.name ?? '默认' }
}

/**
 * 汇总四域。顺序固定为 模型 > 技能 > MCP > 插件，与术语表里的 tab 顺序一致；
 * 「启用优先」的排序留给界面，摘要不做二次编排。
 */
export async function summarize(cwd: string, enabled: (id: DomainId) => boolean): Promise<DomainSummary[]> {
  const rows: DomainSummary[] = []
  for (const id of DOMAIN_IDS) {
    const on = enabled(id)
    try {
      rows.push({ id, enabled: on, ...(await rowOf(id, cwd)) })
    } catch {
      rows.push({ id, enabled: on, binding: null, packId: 'default', packName: '默认' })
    }
  }
  return rows
}
