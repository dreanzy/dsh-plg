import {
  effective as coreEffective,
  type Effective as CoreEffective,
} from '../../core/index.js'
import { defaultPackOf } from './policy.js'
import type { PolicyState } from './store.js'

/**
 * 技能域的生效视图：共享核心的 adapter。
 *
 * 求值、差异、组档位与 12 个行字段全部由 `src/core/effective.ts` 算（ADR-0007 的
 * 落地形状）。这里只做两件事：把本域的 `PolicyState` 投影成核心的入参，以及补一个
 * 本域独有的 `hidden`（本轮要遮蔽的名字）。
 *
 * `hidden` 不进核心：插件域的遮蔽是「包 → 段 / 工具」展开后的工具名，形状不同；
 * MCP 没有这个概念。为它给核心加字段或钩子，就是把一个域的形状塞进公共类型。
 */

export type { EffectiveDiff, EffectiveRow } from '../../core/index.js'

export interface EffectiveInput {
  readonly policy: PolicyState
  /** 要算的名字，通常是清单里的全量名字。 */
  readonly names: readonly string[]
  readonly scope: 'global' | 'workspace'
  /** 清单是否完整。不完整时行不带生效值，`hidden` 也为空。 */
  readonly complete: boolean
}

export interface Effective extends CoreEffective {
  /** 本轮到遮蔽的名字，已排序。清单不完整时为空：那一刻宁可不动。 */
  readonly hidden: readonly string[]
}

/**
 * 一次求值，一份答案。
 *
 * 链起点与覆盖列在这里分别映射：
 * - `global` 时链只走 default（链起点为空），但覆盖列仍指向工作区绑定的 pack——
 *   全局面板要同时显示「默认值」与「这个工作区覆盖成什么」。
 * - `workspace` 时链从绑定的 pack 起跳。
 */
export function effective(input: EffectiveInput): Effective {
  const { policy, names, scope, complete } = input
  const view = coreEffective({
    keys: names,
    default: defaultPackOf(policy.packs),
    groups: policy.groups,
    chain:
      scope === 'workspace' && policy.pack !== null
        ? { id: policy.packId, pack: policy.pack }
        : null,
    bound: policy.pack,
    complete,
  })
  // 清单不完整时 rows 的 `open` 全是 null，遮蔽集自然为空——不需要再判断一次。
  // 去重：宿主允许不同 provider 注册同名 skill，清单里会出现重复名字。
  const hidden = complete ? [...new Set(names)].filter((name) => !view.isOpen(name)).sort() : []
  return { ...view, hidden }
}
