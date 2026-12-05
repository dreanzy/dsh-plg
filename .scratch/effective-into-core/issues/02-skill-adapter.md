# 02 技能域切到 adapter

Status: ready-for-human

## 内容

`src/domains/skill/effective.ts` 从 184 行缩到约 30 行：

1. 删 `EffectiveRow` / `EffectiveInput` / `EffectiveDiff` 的定义、五个私有函数与行循环。
2. 留 `hiddenOf(answer)` 三行（从旧 `:182` 的表达式提出），以及 `Effective extends CoreEffective { readonly hidden }`。
3. 函数体做三行投影：`default: defaultPackOf(policy.packs)`、`chain: scope === 'workspace' ? { id: policy.packId, pack: policy.pack } : null`、`bound: policy.pack`。
4. 旧签名与 `hidden` 字段保持不变，`snapshot.ts:151` 与 `routes.ts:203` 的调用点零改动。
5. `export type { EffectiveRow, EffectiveDiff } from '../../core/index.js'`，让 `routes.ts:12` 的 import 不改。

## 验收

- 技能域全部用例不改判据即通过。
- 迁移期差分用例（spec 验收第 2 条）在删除该用例前通过。
- 旧文件不得保留规则副本：`itemValueOf` / `groupValueOf` / `groupRanksOf` / `diffOf` 在 `domains/skill/` 下应为零命中。
## 完成（2026-12-05）

- `src/domains/skill/effective.ts` 从 184 行降到 55 行：只留 `defaultPackOf` 投影、链起点/覆盖列的映射与 `hidden` 三行派生。
- 删掉四个接口定义、五个私有函数与行循环；`EffectiveRow` / `EffectiveDiff` 改为从 core re-export，`routes.ts:12` 的 import 未动。
- 调用点零改动：`snapshot.ts:151`、`routes.ts:203`。
- 新增 `test/core/effective-parity.test.js`（12 条差分：3 个 fixture × 2 scope × complete 两态，比对 rows / diff / groupRanks / isOpen）。插件域迁移后整个文件删除。
- 旧变异「landing 恒为 true」「open 恒为 true」的目标已随实现搬进 core，锚点同步改过去。
- 验证：`tsc` 通过；space-pack 全量 927 条 0 失败（1 跳过）；`node scripts/e2e.mjs` 85/85（1 跳过）；`node scripts/mutation.mjs server --no-e2e` 15/15。
- 规则副本检查：`domains/skill/` 下 `itemValueOf` / `groupValueOf` / `groupRanksOf` / `diffOf` 零命中。
