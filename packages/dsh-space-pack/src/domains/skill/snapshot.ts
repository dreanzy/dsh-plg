import type { Inventory, SkillSummaryLike } from './inventory.js'
import { createSnapshotCache, filesFingerprint } from '../../core/index.js'
import { effective } from './effective.js'
import {
  groupsPath,
  packsPath,
  workspacesPath,
  type PolicyState,
} from './store.js'

/**
 * 一份已求值的快照：清单 + pack 策略 + 隐藏集。
 *
 * 这是三个 manager 共有的形状：**求值一次，落地多次**。落地（注册遮蔽副本、
 * 施加工具限制、注册名册段）必须 per-agent，因为它依赖各自的 ctx；但求值只
 * 依赖 cwd 与 scope，与 agent 数量无关。
 */
export interface SnapshotValue {
  /** 全量清单，含官方技能：求值始终用它，面板展示与否是另一回事。 */
  readonly rows: readonly SkillSummaryLike[]
  /** 清单是否完整。不完整时 `hidden` 恒为空——宁可这一轮不动，也不要误放行。 */
  readonly complete: boolean
  /** 已被关闭、落地时要遮蔽的名字，已排序。 */
  readonly hidden: readonly string[]
  readonly policy: PolicyState
  readonly warnings: readonly string[]
}

/** 快照的依赖。全部可注入，测试不必碰真实文件系统。 */
export interface SnapshotDeps {
  /** 读 pack 策略与组定义。真实实现是 `loadState`。 */
  readonly loadPolicy: (cwd: string | null) => Promise<PolicyState>
  /** 读 skill 清单。真实实现绕开旧的模块级缓存，直接 `skills.snapshot()`。 */
  readonly readInventory: (cwd: string | null, scope: unknown) => Promise<Inventory>
  /** 文件指纹。缺省用 size + mtime；测试注入固定值即可控制命中与未命中。 */
  readonly fingerprint?: (cwd: string | null) => Promise<string>
}

export interface ScopeSnapshot {
  /** 异步求值。指纹没变就直接复用，变了才读盘；同键并发只算一次。 */
  refresh(cwd: string | null, scope?: unknown, options?: { readonly force?: boolean }): Promise<SnapshotValue>
  /** 打掉缓存。省略 `cwd` 清全部；传 `null` 只清全局那一格。 */
  invalidate(cwd?: string | null): void
}

/**
 * 三份状态文件的指纹。
 *
 * 只做兜底：同进程写入用 `invalidate()` 显式打掉，不依赖时间戳。这里覆盖的是
 * 「用户在编辑器里手改了文件」——那种改动没有事件可订阅。
 */
export async function fingerprintOf(cwd: string | null): Promise<string> {
  // cwd 已不进指纹（旧工作区层不再读）；参数保留以匹配 `SnapshotDeps.fingerprint` 的形状。
  return await filesFingerprint([packsPath(), groupsPath(), workspacesPath()])
}

/**
 * 建一个按 cwd + scope 索引的求值缓存。
 *
 * 记账（entry 表、cwd → 键反查、单飞、世代号、三种失效）在
 * `src/core/snapshot-cache.ts`，与 MCP 域共用一份；这里只写「这一格的值怎么算」。
 * 两份快照的记账原先各写一遍，`ed48f81` 只补了 MCP 那份的世代号，同批却要改这里的
 * 测试——那就是「一处语义、两处实现」的代价。
 */
export function createScopeSnapshot(deps: SnapshotDeps): ScopeSnapshot {
  return createSnapshotCache<SnapshotValue>({
    fingerprint: deps.fingerprint ?? fingerprintOf,
    async compute(cwd, scope) {
      // 两件事互不依赖：并行读，串行等会白付一次往返。
      const [policy, inventory] = await Promise.all([deps.loadPolicy(cwd), deps.readInventory(cwd, scope)])
      const answer = effective({
        policy,
        names: inventory.rows.map((row) => row.name),
        scope: 'workspace',
        complete: inventory.complete,
      })
      return {
        rows: inventory.rows,
        complete: inventory.complete,
        hidden: answer.hidden,
        policy,
        warnings: policy.warnings,
      }
    },
  })
}
