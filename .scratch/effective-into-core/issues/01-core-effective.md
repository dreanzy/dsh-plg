# 01 core/effective 落地

Status: ready-for-human

## 内容

新增 `src/core/effective.ts`（约 150 行），`src/core/index.ts` 增加导出。

实现从 `src/domains/skill/effective.ts` 搬：`groupRanksOf` / `diffOf` / `itemValueOf` / `groupValueOf` / 行组装循环，注释逐字保留。模块内可拆两层（原料与组装）以减少 `diff` 的第二遍遍历，但只公开 `effective` 一个入口。

## 需先统一的三处

1. `itemGlobal` / `itemWorkspace` 统一走 `hasOwn` 版本（插件域现用 `itemValueOf`，写法已与技能域分叉）。
2. `diff` 的项基统一为**过滤后的**组归属（技能域现用原始 `assignments`，不含悬空组过滤）。目前零测试覆盖，属行为边界的明确化，需在提交信息里写明。
3. `groupRanksOf` 与行的 `rank` 都读 `bound`，与现状一致，不随 `chain` 变。

## 验收

- `test/core/effective.test.js` 全部通过（见 spec 验收第 1 条）。
- core 内不得出现 `policy` 域类型（`Pack` / `PolicyState`）：只用 `PackLike` / `GroupRegistryLike`。
## 完成（2026-12-05）

- 新增 `src/core/effective.ts`；`src/core/index.ts` 导出 `effective` 与四个类型。
- `src/core/policy.ts` 抽出 `groupIdOf`（求值、差异、组归属共用一份判定）。
- 顺带修根因：`createResolver.decide` 原来直接索引 `items[name]`，`toString` 这类原型链键会被当成用户的记录且值不是布尔。现在一律先判自有键。
- 用例：`test/core/effective.test.js` 12 条；`test/core/policy.test.js` 补原型链一条。
- 验证：`tsc` 通过；space-pack 全量 915 条 0 失败；`node scripts/e2e.mjs` 85/85（1 跳过）；`node scripts/mutation.mjs server --no-e2e` 15/15。
- 变异表新增三条（原型链索引、落点丢组级、残缺仍带生效值），并修正「求值链丢掉 default 层」的锚点。

未做：技能域迁移（issue 02）。`domains/skill/effective.ts` 仍是旧实现，core 尚无调用点。
