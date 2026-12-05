import { effective as coreEffective, type Effective as CoreEffective } from '../../core/index.js'
import { defaultPackOf } from './policy.js'
import type { PolicyState } from './store.js'

/**
 * 插件域的生效视图：共享核心的 adapter。
 *
 * 求值、差异、组档位与 12 个行字段全部由 `src/core/effective.ts` 算（ADR-0007 的
 * 落地形状）。这里只把本域的 `PolicyState` 投影成核心的入参。
 *
 * 与技能域的差别只有一处：插件域没有 `hidden`。它的遮蔽是「包 → 段 / 工具」展开后
 * 的工具名，形状与本域的生效视图不同，装配路径自己展开；本域的 `isOpen` 就是它要的
 * 那一份答案。
 */

export type { Effective, EffectiveDiff, EffectiveRow } from '../../core/index.js'

export interface EffectiveInput {
  /** 已加载的状态；本模块不读盘。 */
  readonly policy: PolicyState
  /** 要算的名字，通常是目录里的全量包名。 */
  readonly names: readonly string[]
  /**
   * `global` 只走 default 层与内置缺省，`workspace` 从工作区绑定的 pack 起跳。
   * 绑定了 pack 时两者之差正是「这一行有没有被工作区覆盖」。
   */
  readonly scope: 'global' | 'workspace'
  /** 目录是否完整。不完整时行不带生效值。 */
  readonly complete: boolean
}

/**
 * 一次求值，一份答案。
 *
 * 链起点与覆盖列分别映射：`global` 时链只走 default，但覆盖列仍指向工作区绑定的
 * pack——全局面板要同时显示「默认值」与「这个工作区覆盖成什么」。
 */
export function effective(input: EffectiveInput): CoreEffective {
  const { policy, names, scope, complete } = input
  return coreEffective({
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
}
