# 工具遮蔽补齐：完整目录、PTC 根、晚注册与 MCP 域

> 状态：MCP 部分已被 [MCP ADR-0003](../packages/dsh-space-pack/docs/mcp/adr/0003-use-official-on-demand-and-manager.md) 修订（2026-12-16）。插件域与「不依赖带 scope 的 `getAll(agent)`、用 `tools/change` 补晚注册工具」仍有效；MCP 域的旧 `denyFor` 实现已删除，现为：对官方 `mcp-manager` 挂载的服务器按工作区策略做服务器级遮蔽——继承工具用 `restrict({ deny })`，已加载到 agent 自身 scope 的工具与资源工具用 `tools.guard` 实时拒绝，资源名册与官方说明段用同名空/过滤段顶掉。以下为历史决策记录。

DSH 0.3.0-rc.2 上补齐 space-pack 插件域与 MCP 域的工具遮蔽，改动在 `src/domains/plugin/` 与 `src/domains/mcp/`。修订 [ADR-0040](./0040-upgrade-dsh-0.3.0-rc.2.md) 第 2 条与「后果」里「PTC 根下 MCP 遮蔽与插件域工具裁剪不生效」的部分：两域都不再依赖带 scope 的 `getAll(agent)` 列工具名。

## 背景

1. **冷启动目录残缺**：目录扫描有 5 秒预算。DSH 重启后缓存可能尚未写出或只扫到一部分（`complete: false`）。`applyOne` 在 `read()` 返回 null 时跳过，但残缺目录仍照常计算；预热只 `load()` 一次就 `bootstrap()`。恢复的会话拿不到停用包的归属名，`deny` 为空，不施加限制且不报错。实测：真实 `dsh-blender-plugin@3.0.6` 所在 `blender` 组已关（`g5:false`），工具仍随恢复会话出现；面板补扫到完整目录后也只更新面板，不重算 hook。
2. **PTC 根不可见绑定**：`ptc` preset 的根是 `PtcToolRegistry`，`getAll(agent)` 只列 `run_code`。`denyFor` 拿 `getAll` 的名字做「当前可见」过滤，`hidden` 恒空。实测停用 `@deepseek-ai/dsh-tool-jobs` 后 `standard` 的 `job_*` 消失，而 `ptc` 会话的 `run_code` 程序里 `tools.job_list` / `tools.job_kill` / `tools.job_output` 全在。0.3.0-rc.2 的 `restrict({deny})` 接受未知名，PTC 绑定经 `ToolsService.visible(scope)` 解析、同样受 `restrict` 约束。
3. **工具晚注册**：hook 原先只在 `agent/created`、`bootstrap`、`reapply` 重算。插件若在会话创建之后才注册工具，`visible` 里没有它，之后 `tools/change` 也不触发重算，同样漏遮。
4. **MCP 域同样卡在可见视图上**：`src/domains/mcp/hooks.ts` 的 `denyFor` 原来读 `getAll(agent)`。PTC 根下只返回 `run_code`，按 `mcp__<server>__` 前缀筛出空名单，`run_code` 程序仍可调 `mcp__*` 工具。native 根下还有第二面：限制一施加，被遮的 `mcp__*` 名字就从 `getAll(agent)` 消失，下一轮重算算出空名单、`key` 改变，于是释放限制、工具又出现——隔离里以 `mode: eager → dynamic` 实测到工具每几秒反复出现又消失。`mcp-client` 注册的工具在全局层，这份名单本来就不该从该 agent 的可变视图推导。

## 决定

- `applyOne` 把 `complete === false` 视为未就绪：不改快照、不施加、不释放上一轮，只 `warnOnce('catalog-incomplete')`。
- `loadCompleteCatalog`（catalog.ts）循环 `load()` 最多 4 次、间隔 250ms，拿到 `complete !== false` 返回，否则返回 null；`index.ts` 只在非 null 时 `bootstrap()`，null 时 warn 一次，由面板路由补算。
- 路由后台扫描把目录从残缺/缺失补到完整时调用一次 `deps.reapply()`（每份 feed 状态一个 `completeApplied` 标记），避免每次读面板都重算。
- `denyFor` 增加 `ptcRoot` 参数（`getAll` 恰为 `{run_code}`）：跳过 `visible` 过滤，直接按完整目录里停用包的 `tools ∪ 唯一候选名` 生成 `deny`；`owners` 里仍有开着包就跳过的冲突规则、`LOCKED_TOOLS` 排除保持。
- 监听 `tools/change`，尾随去抖 50ms 后对已登记会话 `applyAll()`；上一轮还在飞就记下 `again` 标记，结束后再跑一次。自己 `restrict` 引发的 `tools/change` 因名单未变在 `key === state.key` 处跳过。
- MCP 域的 `denyFor` 统一改读不带 scope 的 `getAll()`（unscoped 根，web / headless 上是 native），列出全局层的 `mcp__*` 名字后按 `mcp__<server>__` 前缀筛。该视图不受任何 agent 自己的限制影响，native 与 PTC 根下名单都稳定；去掉原来的 PTC `shortcut:`。unscoped 根不可用时照旧降级为空。
- MCP 域 `tools/change` 的去抖从「首个事件后 200ms 只跑一次」改为尾随去抖（每个事件重置 200ms）加在飞补跑：一轮重算期间到来的事件记一个标记，结束后再排一轮，不并发也不丢；卸载后不再排期。调度语义与 plugin 域一致。

## 考虑过的替代方案

### PTC 根继续用 `getAll` 的名字算 deny

不可行。没有公开 API 列 PTC 绑定，见观察项 `tools-getall-root-scope`（退役条件仍是上游提供列举 API）。

### 所有根都不再按 `visible` 过滤

会改变 native 根既有的保守语义（当前未挂载的名字预先进掩码，同名工具以后出现会被直接关掉）。只限 PTC 根做例外。

### 预热无限重试

目录永不完整时会空转。4 次后交给路由补算或按未完整降级。

### MCP 域只在 PTC 根下特判改用 unscoped 视图

不够。native 根继续读 `getAll(agent)` 仍会被自己的限制清空而释放掩码；两域统一从不变的全层视图推导才同时消掉 PTC 漏遮与 native 振荡。

## 后果

- 冷启动恢复的会话不再因目录未就绪而漏遮；代价是目录始终残缺时保守地不施加插件域限制（面板同样显示「未生效」），有面板请求触发的完整扫描会补上。`manual` 的残缺手写目录不重扫，会一直视为不完整。
- PTC preset 下插件域工具遮蔽恢复生效。PTC 根下 `getAll` 只返回 `run_code`，复验 `stuck` 恒为空，面板不能靠它标「关不掉」；归属仍依赖静态扫描与唯一候选名，认不出归属的孤儿工具依旧管不到。
- `tools/change` 重算会在宿主工具变化后多一轮已登记会话的轻量重算，晚注册的工具在安静 50ms 后被补遮。
- MCP 域在 native 与 PTC 根下都按稳定的全局名单施加遮蔽：2026-12-15 在真实 rc.2 隔离环境把托管行从 `eager` 切到 `dynamic`，`standard` 会话的假全局工具 `mcp__probe__echo` 消失，`ptc` 会话 `run_code` 的 `tools` 里同步消失；切回 `eager` 两边恢复。它仍只兜住「已挂载在全局层的 `mcp__*` 工具」：按需行的常规路径由闸门与池负责，全局层没有那些工具时 `deny` 自然为空，agent 作用域里的按需副本不受 `restrict` 约束也不在遮蔽范围。
- MCP 域注册风暴期间的多次 `tools/change` 合并为安静 200ms 后的一次重算；工具变化后遮蔽最迟约 200ms 补上，重算进行期间到达的事件在结束后再补跑。
- `tools-getall-root-scope` 仍保留（宿主事实没变：带 scope 的 PTC 视图只列 `run_code`，没有公开 API 列绑定）；退役条件仍是上游提供列举 API 后改用并删除两域的变通。
