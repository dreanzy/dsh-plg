# 升级到 DSH 0.3.0-rc.2，删除 dsh-lsp-lens

适配 DSH 0.2.2-rc.5 → 0.3.0-rc.2 的破坏性变更。修订 [ADR-0019](./0019-dsh-engines-fence.md)（上界抬到 `<0.4.0-0` 的时机到了）。用户要求：硬破坏与需审查项一并处理；`dsh-lsp-lens` 在新分支废弃删除；dst 暂不跟（忽略其 peer 阻塞），Node 由用户自行升级；3 个包补上 `engines.dsh`。

## 决定

1. **版本声明**：4 个保留包 `engines.dsh` 统一 `>=0.3.0-rc.2 <0.4.0-0`，`engines.node` 跟上游 `^24.22.3 || >=26.13.1`；`@deepseek-ai/dsh-atomic-write` / `@deepseek-ai/dsh-home-paths` 依赖改 `^0.3.0-rc.2`；`@deepseek-ai/schemastery` 升 `~3.20.0`。下限抬到 rc.2 是因为旧工具 API 已删，新代码在旧宿主上不成立；旧宿主被 preflight 干净拒绝。
2. **工具读取面**：`tools.view` / `definitions` / `schemas` 已删。mcp 域 `denyFor` 改用 `tools.getAll(scope)` 取可见工具，按 `mcp__<server>__` 前缀算 deny；plugin 域统一走 `getAll`，删两档读取与只靠 `schemas` 的分支。`restrict({deny})` 新版不校验未知名，删掉解析旧错误文案 `names unknown global tool` 的重试分支。PTC 根下 `getAll()` 只有 `run_code`，无公开 API 列绑定——该根下遮蔽不生效，记入观察清单 `tools-getall-root-scope`。
3. **模型目录**：客户端 `remote.session.modelCatalog()` → `remote.models.catalog()`，注入加 `remote.models`（保留 `remote.session` 供 `session.list`）；`llm/adapters-updated` 是 remote 事件，改 `ctx.remote.$on`。
4. **`/open-web` 登录 URL**：`connection.authenticatedUrl()` 已移除；token 走宿主 `webserver/entry-url` 事件，地址先 `webApp.getAdvertisedUrl()` 再 `webServer.getOrigin()`，取不到 token 时退回裸地址。
5. **删除 `@dreanzy/dsh-lsp-lens`**：包目录、术语表条目、`e2e-lens` 脚本与 npm 脚本、发布清单条目、观察清单三条 lsp 条目一并删除。历史 ADR 不改写。随之不再需要 `fs/observed` 的 actor 参数等新能力。
6. **系统提示词段**：0.3.0-rc.2 同层同名不再抛错、后注册胜出、渲染最近作用域优先、空文本仍丢。mcp 遮蔽继续按作用域优先成立；观察条目改 `prompt-section-scope-precedence`。
7. **设置分区在插件页重复出现**：新版 `PluginManagerPage` 按 `section.module` 把 `settings.section` 分区画到插件详情页，注册选项无排除字段——属官方预期，不规避。
8. **dst 阻塞**：npm 最新 dsh-tui 0.21.2 的 peer 最高 `0.3.0-rc.1`，不含 rc.2。TUI 侧服务（tuiStatus / tuiScenes / tuiCommandTrees 等）在 dsh-tui 发兼容版前不可用；保留原实现与观察条目 `dsh-tui-peer-freeze`，等上游发版。

## 考虑过的替代方案

### 保留 lsp-lens 再适配

否决（用户要求）。其为破坏性最大、收益相对独立的一个包；`fs/observed` 新三层签名与 `agent/pre-step` 都只是可选改进，删除后不留半适配状态。

### PTC 根下自记 MCP 工具注册清单

否决。插件只能看到自己注册的名字，看不到 PTC 绑定，自记清单会与宿主实际绑定漂移；记录为已知局限，等上游提供列全部作用域工具的公开 API。

## 后果

- 旧宿主（0.2.2 线）安装会被 `engines.dsh` 拒绝。
- 删除 lsp-lens 后，依赖诊断回灌的用户失去该能力（包未再发布新版本）。
- PTC 根下 MCP 遮蔽与插件域工具裁剪不生效（观察项已登记）。
- 若 profile 装了 dsh-tui 0.21.2 或更早，TUI 相关插件的服务探测全部失败，插件降级但不崩。
- e2e 脚本新增 `DSH_BIN` 覆盖：升级验证指向隔离安装的新版 `lib/bin.js`，本机全局仍是 0.2.2-rc.5。
