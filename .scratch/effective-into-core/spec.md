# 把生效视图收进共享核心

Status: ready-for-agent

## 目标

把「已加载的策略 + 能力项清单 → 生效视图」收进 `packages/dsh-space-pack/src/core/effective.ts`，让技能域与插件域共用一份实现，MCP 只复用其中的纯规则，模型域明确排除。

来源：2026-12-05 架构评审候选 01。2026-11-05 评审的 C9 曾把同一件事暂缓，理由是「抽包要先发布」；ADR-0023 合并四包后该理由作废，见 `.scratch/architecture-review/deferred.md` 的复评段。

## 已拍板的决定

1. core 收完整视图：`{ complete, rows, diff, groupRanks, isOpen }`，`rows` 是技能与插件共用的 12 个字段。
2. 链起点与覆盖列分开入参：`chain` 决定项开不开，`bound` 决定行上的原始记录、落点与档位。全局面板是 `chain: null` 且 `bound` 仍指向工作区 pack（保持现有界面语义）。
3. `hidden` 不进 core：技能域在自己三行内派生（清单残缺时为空）。
4. MCP 不接整链：只复用 `rankOf` 与求值器。它的链终点是 `!declaredDisabled`，`open` 不随 `complete` 降级。
5. 模型域排除：被管理对象是路由不是能力项（ADR-0003）。
6. 先落 core 再迁技能域；插件域随后迁；MCP 不动。

## 接口

```ts
export interface ChainLayer { readonly id: string; readonly pack: PackLike }

export interface EffectiveInput {
  readonly keys: readonly string[]      // 能力项稳定键，顺序即行序
  readonly default: PackLike            // 链终点
  readonly groups: GroupRegistryLike
  readonly chain: ChainLayer | null     // 链起点；null = 只按 default 求值
  readonly bound: PackLike | null       // 覆盖列来源；与 chain 正交
  readonly complete: boolean
}

export function effective(input: EffectiveInput): Effective
```

红线：`EffectiveInput` 除 `chain.id` 外不许出现可选属性。出现第一个可选属性即视为边界切错，退回收窄（ADR-0007「重新审视的条件」）。

## 非目标

- 不改面板显示语义（全局面板的档位仍读工作区 pack）。
- 不动 `PolicyState`：适配层负责投影，三个域的 `store.ts` 不改。
- 不合并快照缓存骨架（另列候选 03）。

## 验收

1. `test/core/effective.test.js` 覆盖：四落点、`hasOwn` 防原型链、悬空组、`chain: null` 且 `bound` 有记录、`complete: false` 只动 `open`、`landing`/`rank`、`diff` 三条、`isOpen` 回答清单外名字。
2. 迁移期差分用例：同一份 fixture 同时喂 core 与尚未迁移的插件域 `effective`，逐项 `deepEqual`。插件域迁移完成当天删除该用例。
3. 永久不变式四条：`open === null` 当且仅当 `!complete`；`rank === rankOf(itemWorkspace, bound === null, landing)`；`landing === groupWorkspace ?? openGlobal`；`diff` 每条都能在 `bound` 里找到自有键。
4. 技能域既有用例全绿：`test/domains/skill/routes.test.js` 的 `openGlobal` / `landing` / 残缺三组，`test/domains/skill/snapshot.test.js` 的 hidden 四组与 scope 隔离。
5. `pnpm test` 与 `pnpm e2e` 通过；`pnpm mutation` 至少新增三条并全部被抓。
