# MCP 域只读化并迁移到官方服务器行

状态：已与用户逐条确认并已实施（2026-12-17，两轮 7 问全部同意）。决策记录见 [MCP ADR-0004](../../packages/dsh-space-pack/docs/mcp/adr/0004-server-definitions-read-only.md)。

## 背景

DSH 0.3.0-rc.3 的官方连接器 bundle `@deepseek-ai/dsh-client-ui-connectors` 在「插件 → 连接器 → 自定义 MCP 服务器」提供新增、编辑、删除、停用开关与测试连接。它管理 profile 组合里的独立行 `@deepseek-ai/dsh-mcp-manager/server`（行 id `mcp-server-<serverName>`，行开关是行 `disabled`，行 config 不接受 `enabled`），而不是 `mcp-manager` 的 `servers` 字典。行与字典条目共用服务器名命名空间，同名并存时行启动失败。

Space Pack 此前经 `ctx.settings.mutate` 写 `mcp-manager` 的 `servers` 字典（还带自动凭据改写与回收）。本机 `web` profile 的字典里有 10 台（argus、blender、context7、joplin、rea、unity、unity-8081、unity-8082、wecom-doc、wecom-msg），全部 `toolLoading: on-demand`、无 `enabled:false`；`headless` profile 没有。这 10 台不会出现在官方连接器页。

## 已确认的决定

1. **只读边界**：只把「服务器定义与官方全局配置」改为只读。删除 `/api/mcp-pack/servers` 的写操作（新增、保存、官方全局开关、`toolLoading`、删除、重启连接）与自动凭据改写、受管凭据回收；面板服务器区块只读展示。Space Pack 自己的工作区可见性策略照旧可写：pack 名册、行级/组级三态、分组、工作区绑定、界面项。
2. **迁移目标**：把 `web` profile 里 `mcp-manager` 的 `servers` 字典逐条转成 `@deepseek-ai/dsh-mcp-manager/server` 行（`id: mcp-server-<名>`），同一次编辑删掉字典中的同名条目，让它们出现在官方「自定义 MCP 服务器」里可改。
3. **执行形态与范围**：新一次性脚本 `scripts/migrate-mcp-to-server-rows.mjs`，参数指定 profile；默认只出清单不写盘，`--apply` 才备份并写盘；冲突中止不覆盖；只迁 `web`。先 dry-run 给用户核对清单，确认后 `--apply`。
4. **旧迁移物**：新脚本落地且 `web` 实际迁移后，删除 `scripts/migrate-mcp-to-official.mjs`、`scripts/migrate-mcp-url-secrets.mjs` 与 `state/space-pack/mcp/managed-credentials.json`（只记引用名；凭据值留在 `.credentials.yaml` 的 `refs` 不动）。
5. **只读清单数据源与停用行**：经官方 `ctx.configEditor.configuration()` 读全部 `@deepseek-ai/dsh-mcp-manager/server` 行（含停用与未启动），只读展示 transport、地址或命令、`toolLoading`、官方停用态；这些行并入名册：停用的行仍在只读清单里，策略键继续有效、不成为残留键。读不到 `configEditor` 时退化为只用 `mcpManager.list()` 的名字与状态。
6. **加载方式保真**：迁移照抄 `toolLoading`（10 台都保留 `on-demand`）；Space Pack 只读展示、不再代写。官方连接器表单没有该选项（保存已有行时保留未展示字段），官方页新建的服务器默认 `eager`。
7. **策略行键不变**：仍按服务器名索引为 `server:<服务器名>`，不跟随官方行 id `mcp-server-<名>`；`packs.json`、`groups.json` 不需要改写。官方删行或改名后旧键按残留键处理。

## 验收

- 服务端：`/api/mcp-pack/{global,workspace,apply,diag}` 保留；`/servers` 删除；无服务器定义写路径与凭据改写/回收代码残留；只读名册包含停用/未启动的服务器行；`configEditor` 缺失时退化不崩。
- 客户端：MCP 面板无新增/编辑/删除/停用/重启服务器控件；保留只读清单（含官方停用态与指引文案）和全部策略写面（行级 TriState、pack、分组、绑定、残留键清理）；重新生成 `client/client.js`。
- 迁移：新脚本测试通过；对真实 `web` 只读 dry-run 输出 10 条清单、文件字节不变；用户核对后才 `--apply`；写后有备份与校验。
- 收口：`pnpm test` 与 `pnpm e2e` 通过；旧迁移脚本、旧测试与 `managed-credentials.json` 在 `web` 实际迁移后删除；README、API 观察清单、ADR/术语表与新行为一致。
