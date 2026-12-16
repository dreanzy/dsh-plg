# mcp 落地用安装指纹跳过同计划重装，并用 tools/change 替代 1500 ms 定时器

> 状态：已被 [MCP ADR-0003](../packages/dsh-space-pack/docs/mcp/adr/0003-use-official-on-demand-and-manager.md) 取代（2026-12-16）。MCP 域改为直接用官方 `mcp-client` 的 `toolLoading: on-demand` 与官方 `mcp-manager`，不再注册自研名册段、不再做连接池/工具注册；遮蔽的安装指纹与 `tools/change` 去抖保留在新的 `src/domains/mcp/hooks.ts` 中。以下为历史决策记录。

## 背景与决定

`packages/dsh-mcp-pack/src/hooks.ts` 原先有两条相互纠缠的缺陷：

1. **每次事件无条件重装。** `reconcileOnce` 不做「计划变没变」的判断，直接 `reconciler.apply(agent.id, build)`。而 `reconcile` 的契约是「先释放旧资源、再施加新的」，于是每个 `agent/created`、每次策略保存、每次清单变化都会把名册段与掩码拆了重装一遍。
2. **用 1500 ms 定时器赌连接完成。** `mcp-client` 是异步连上之后才注册工具的，`agent/created` 那一刻全局工具表常常还是空的，`restrict({ deny })` 没有名字可遮蔽。原代码挂一个 1500 ms 的定时器补一次重算，注释明确拒绝订阅 `tools/change`，理由是「那会让每次注册都触发一轮重算」。

第 2 条的拒绝理由恰恰是第 1 条的后果：没有指纹，订阅就得每轮重装，所以只能猜时间。慢连接（远程 server，工具表晚于 1.5 s）下那一次重算仍算出空 `deny`，此后没有事件再触发，掩码**永不生效**。

决定：

1. `AgentScope` 增加 `key`，值为 `JSON.stringify([shielded, deny])`。`reconcileOnce` 求值后先比 `key`，相同直接返回旧 scope，不调用 `reconciler.apply`。
2. 删除 1500 ms 定时器，改为订阅 `tools/change`，去抖 200 ms 后对全部已落地 scope 重跑一轮。
3. **指纹的判断留在调用方**，不进 `core` 的 `apply`。

用 `JSON.stringify` 而不是 `join(',')`：server 名与工具名都可能含分隔符，`['a,b']` 与 `['a','b']` 的 join 结果相同，计划变更会被误判成没变（`dsh-skill-pack` 的同名判断已因这个理由用了 `JSON.stringify`，见其 `hooks.ts:393-395`）。

## 考虑过的替代方案

**给 `core` 的 `reconciler.apply` 加 `fingerprint` 参数。** 否掉，尽管这是本轮讨论中的初版决定。事实核查显示另外两个包**已经把这条判断放在调用方**，并都写了注释锁死这个位置：`dsh-skill-pack/src/hooks.ts:392`「计划没变就跳过：这条判断留在调用方，reconcile 只管落地」，`dsh-plugin-pack/src/hooks.ts:434` 同义。往 core 里加指纹会造出两套并存的机制，且要改 `test/reconcile.test.js` 两条锁死「先释放后施加」的断言——那正是 ADR-0012 拒绝过的那类「为一种情形给共享核心引入两套语义」。

**保留定时器，改成重试或延长。** 否掉。仍是时间竞猜：`restrictableNames` 什么时候非空，只有工具表自己知道。

**不订阅 `tools/change`，改在 `agent/pre-step` 补。** 否掉。那是 waterfall 事件，每个回合都要付一次读盘成本，而且漏掉「一个回合都没有的空白会话」。

## 后果

- **契约变化**：重复 `agent/created` 且计划相同时不再重装。原注释写的「重算必须幂等：重复事件只重建一次，旧的段与旧的掩码先释放」不再成立——新语义是「同计划不装」，比「重建一次」更省也更稳。`test/hooks.test.js` 那条「重复 created 释放旧段」随之改写成「同计划不重装」，释放覆盖由 `agent/disposed` 那条测试继续守着。
- `tools/change` 是**全局未过滤**通知，本插件自己调 `restrict` 也会收到。指纹让落地成为 no-op，但读盘仍会发生，所以去抖 200 ms 把一次风暴合并成一轮；上界是每 200 ms 一次读盘。
- 慢连接现在能补上掩码：工具表稳定后 200 ms 内落地。工具表**始终**不出现的会话仍没有掩码，那是宿主时序问题。
- **在装机环境里这条修复不可观测。** 实测 10 台 server 全是 lazy（`off/lazy` 8 台、`on/lazy` 2 台），`mcp_load` 之前不注册工具，可收窄集里没有它们，`deny` 恒空——`restrict` 从未真正施加（`diag.json` 的 `hidden: 0`）。而闸门 `run()` 对「非 `enabled && eager`」一律 `suppress`，包括「禁用 + eager」，所以正常路径构造不出「已挂载却没被摘掉」的情形。

  结论：本轮真正生效的是第 1 条（消除每次事件无条件重装），第 2 条的「补上缺失的遮蔽」是**兜底**而非主路径。`restrict` 只在闸门失败（loader 不可用、`suppress` 抛错）时才有对象。这一点原先被 `index.ts` 里一句「闸门对『禁用 + eager』的行不摘」掩盖了，已改正。
- `scripts/mutation.mjs` 增加一条变异（用 `void previous` 顶掉指纹判断），已实测能注入、能编译、被 `test/hooks.test.js` 抓住。

## 参考

- [ADR-0012](./0012-reconciler-release-before-build.md)：reconcile 的「先释放后施加」契约，及为什么不为可叠加资源引入第二套顺序。
- [ADR-0019](./0019-dsh-engines-fence.md)：`tools.view` 依赖的另一半答案——把升级拦在 preflight。
