# 03 插件域切到 adapter

Status: ready-for-human

Blocked by: 02（已完成）

## 内容

与 02 同形：`src/domains/plugin/effective.ts` 缩成 adapter，删掉五个私有函数与行循环；插件域没有 `hidden`，返回值直接是 core 的 `Effective`。

迁移后删除 `test/domains/plugin/effective.test.js` 中与 core 重复的用例，或整体并入 `test/core/effective.test.js`——两域现在共用一份实现，重复用例不再有额外约束力。

## 验收

- 插件域全部用例通过（含 `effective.test.js:48-56` 的「global 只走 default 层而填充列仍读绑定 pack」）。
- 删掉差分用例，`pnpm mutation` 的跨域同形变异随之更新。
## 完成（2026-12-05）

- `src/domains/plugin/effective.ts` 从 184 行降到 47 行：只留 `PolicyState` 投影。`Effective` / `EffectiveRow` / `EffectiveDiff` 全部从 core re-export，`hooks.ts` 与 `routes.ts` 的 import 未动。
- 删掉 `test/core/effective-parity.test.js`（12 条迁移期差分，退役条件达成）。
- `test/domains/plugin/effective.test.js` 只剩两条 adapter 投影约束：global 时链只走 default 而覆盖列仍读绑定 pack、目录残缺时行不带值但 `isOpen` 照旧。「链的四个落点」已由 core 用例覆盖，删掉。
- 变异表新增「global 视图也从工作区链起跳」，目标为插件域 adapter 的投影条件；这句写错会让全局面板的开关列显示成工作区覆盖值。
- 验证：`tsc` 通过；space-pack 全量 914 条 0 失败（1 跳过，比迁移前少 13 条——删掉的都是重复用例）；`e2e.mjs` 85/85（1 跳过）；`mutation.mjs server --no-e2e` 16/16。

## 本次迁移总账

| | 迁移前 | 迁移后 |
|---|---|---|
| 核心 | 无 `effective.ts` | `core/effective.ts` 188 行 |
| 技能域 | 184 行实现 | 55 行 adapter |
| 插件域 | 184 行实现 | 47 行 adapter |
| 规则副本 | 两份（关键函数逐字相同） | 零 |

MCP 不动（issue 04）。模型域按 ADR-0003 排除。
