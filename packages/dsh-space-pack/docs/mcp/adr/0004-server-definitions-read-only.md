# 0004 服务器定义只读，现有定义迁到官方服务器行

状态：已生效（2026-12-17）。修订 [0003](./0003-use-official-on-demand-and-manager.md) 的决定 4 与决定 6。

## 背景与决定

DSH 0.3.0-rc.3 的官方连接器 bundle `@deepseek-ai/dsh-client-ui-connectors` 在「插件 → 连接器 → 自定义 MCP 服务器」提供了服务器的新增、编辑、删除、启用开关与测试连接。它管理的是 profile 组合里的独立行 `@deepseek-ai/dsh-mcp-manager/server`（`id: mcp-server-<serverName>`，行自己的 `disabled` 作开关），不是 `mcp-manager` 的 `servers` 字典。Space Pack 再提供服务器定义的增删改、官方全局开关、加载方式与凭据改写，就是与官方页面重复。

决定：

1. **服务器定义面只读**：MCP 域不再写服务器定义与官方全局配置。删除 `/api/mcp-pack/servers` 的写操作（新增、保存、官方全局开关、加载方式、删除、重启连接），以及随附的自动凭据改写与受管凭据回收；面板的服务器区块只读展示，增删改与测试交给官方「插件 → 连接器」页。
2. **工作区可见性策略仍归 Space Pack 且可写**：pack 名册、行级与组级三态、分组、工作区绑定、界面项保留原语义与写面。官方没有按工作区控制可见性的能力，这部分不是重复。
3. **现有定义迁到官方服务器行**：把 profile 里 `mcp-manager` 的 `servers` 字典逐条转成 `@deepseek-ai/dsh-mcp-manager/server` 行（`id: mcp-server-<名>`），同一次编辑里删掉字典中的同名条目——行与字典条目共用服务器名命名空间，同名并存时行启动失败。
4. **迁移脚本是一次性的、显式的**：脚本进 `scripts/`，用参数指定 profile，默认只出清单不写盘，`--apply` 才备份并写盘；遇同名行或其他冲突就中止，不覆盖；只迁移显式指定的 profile。先对 `web` profile dry-run 给用户核对，确认后才 apply。
5. **旧迁移物下线**：新脚本落地且 `web` 实际迁移完成后，删除 `scripts/migrate-mcp-to-official.mjs`、`scripts/migrate-mcp-url-secrets.mjs`，以及 `state/space-pack/mcp/managed-credentials.json`（只记自动改写生成的引用名，不含值；凭据值本身留在 `.credentials.yaml` 的 `refs`，被模板引用的照常生效）。
6. **只读清单读官方服务器行**：经官方 `ctx.configEditor.configuration()` 读全部 `@deepseek-ai/dsh-mcp-manager/server` 行（含停用与未启动），展示 transport、地址或命令、`toolLoading`、官方停用态；这些行并入名册，停用的行仍在只读清单里、策略键继续有效，不变成残留键。读不到 `configEditor` 时退化为只用 `mcpManager.list()` 的名字与状态。
7. **加载方式迁移保真**：迁移照抄 `toolLoading`（现有 `web` 的 10 台均为 `on-demand`），不改运行行为；Space Pack 只读展示，不再代写。官方连接器表单没有该选项（保存已有行时保留未展示字段），经官方页新建的服务器按官方默认 `eager`。
8. **策略行键不变**：仍按服务器名索引为 `server:<服务器名>`，不跟随官方行 id `mcp-server-<名>`；`packs.json`、`groups.json` 不需要改写。官方删行或改名后旧键按残留键处理。

## 考虑过的替代方案

- **保留面板写，经 Settings 写 `servers` 字典**（[0003](./0003-use-official-on-demand-and-manager.md) 决定 4 的做法）：官方连接器页只列、只改服务器行，不看也不改字典条目；两套写入面并存就要长期维护自动凭据改写与回收，还要逐字段追官方表单。现在选择让服务器定义只有一个写入口。
- **整个 MCP 页只读，包括 pack 策略**：官方没有按工作区的可见性控制，一并只读等于 MCP 域只剩展示。

## 后果

- 服务器定义的增删改、测试连接、行停用都在官方「插件 → 连接器」页；Space Pack 面板只读展示服务器清单与状态。
- 官方连接器表单没有 `toolLoading` 选项；现有服务器的加载方式随行原样保留，Space Pack 不再代写。新建服务器默认 `eager`，要按需加载需直接改 profile patch。
- 官方停用的服务器行不在 `mcpManager.list()` 里，Space Pack 靠读服务器行配置仍能看到它；它仍参与名册与策略键，但官方不挂载，策略对它不产生运行效果。
- 只读面板新增对官方 `configEditor` 服务与服务器行形状的依赖；读不到时退化，只列 `mcpManager.list()` 的条目。

## 实施记录

2026-12-17：`web` profile 的 10 条 `servers` 字典条目已迁为 `@deepseek-ai/dsh-mcp-manager/server` 行（全部 `toolLoading: on-demand`，无停用行），原字典键删除；迁移前文件逐字节备份在 `$DSH_HOME/state/space-pack/mcp/backup-<时间戳>/profiles/web/cordis.patch.yml`。旧迁移脚本 `migrate-mcp-to-official.mjs`、`migrate-mcp-url-secrets.mjs` 及其旧测试、`state/space-pack/mcp/managed-credentials.json` 已删除。
