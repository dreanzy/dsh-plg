# 0003 直接用官方 on-demand 与官方 mcp-manager

状态：已生效（2026-12-16）；决定 4 的服务器定义写入与决定 6 的旧迁移已被 [0004](./0004-server-definitions-read-only.md) 修订（2026-12-17）。取代 [0001](./0001-mode-determines-carrier.md)、[0002](./0002-gate-shadows-disabled.md)。

## 背景与决定

DSH 0.3.0-rc.2 的 `dsh-mcp-client` 已内置 `toolLoading: on-demand`：每台服务器注册 loader `mcp__<server>__load_tools` 与目录段，模型加载后工具进入调用 agent 自己的作用域。官方 `dsh-mcp-manager` 还提供按 profile 配置的服务器名册、实时状态、重连与重启。本插件自研的三档载体（`eager`/`dynamic`/`lazy`）、连接池、`mcp_load`/`mcp_unload`/`mcp_call`、名册段与闸门因此成了重复实现。

决定：

1. **模式收敛为官方两档**：`eager` / `on-demand`，就是官方每台服务器的 `toolLoading`，存官方 Settings，不存 `packs.json`。旧 `dynamic`、`lazy` 统一迁成 `on-demand`，放弃 `mcp_call` 代理与「工具列表不变」的前缀缓存特性。
2. **删除全部自研载体**：连接池、自建连接、`mcp_load`/`mcp_unload`/`mcp_call`、自有名册段、工具过滤规则（`tools`）、自定义 `description`、自建挂载与 `gate`/`suppress`。模型只看到官方 loader、官方目录段与官方资源工具。
3. **pack 策略只留可见性**：`enabled` 的行级/组级三态、分组、工作区绑定、`ui`、pack 名册。求值链与原 `enabled` 一致。行键统一 `server:<serverName>`。
4. **服务器定义与状态归官方**：面板只认 `ctx.mcpManager.list()` 的条目。读状态/重启走官方 `mcpManager`；新增、保存、改 `officialEnabled`/`toolLoading`、删用户层覆盖走 `ctx.settings.mutate` 写官方 `mcp-manager` 命名空间 `servers`，带 `expectedRevision`。`register()` 的条目只读展示。裸 `dsh-mcp-client` 行不再进入本域名册。没有官方 `mcp-manager` 时 MCP 域显式不可用，不降级。
   面板保存时自动完成凭据改写：URL 的敏感 query 参数（`token`/`apikey`/`key`/`secret` 等，分词口径同 URL 凭据补迁脚本）、userinfo、路径中敏感关键字后的段（`/token/<值>`）或像密钥的段；env / headers 中**敏感名称或值看起来像密钥**的项（`MODE=fast`、`X-Trace: trace-1` 等普通值保持明文）；stdio 的 `args` 中 `--token 值`、`--api-key=值`、`KEY=值` 与看起来像密钥的值，以及 `command`/`cwd` 中看起来像密钥的路径段。命中的明文经官方 `credentials` 服务写入 `.credentials.yaml` 的 `refs`，官方服务器配置里只写 `${credential:REF}`（`MCP_<SERVER>_<FIELD>_<KEY>`）；保存返回引用名与动作（新增/更新/复用），面板同时用模板回填输入框并提示。基础名被别的值占用时追加 `_2`、`_3`…；当前服务器已引用的基础名按轮换原地更新；同值复用。先写凭据、后写官方 Settings，Settings 失败或凭据写入失败时回滚本次新增/更新。受管凭据按服务器登记在 `state/space-pack/mcp/managed-credentials.json`（只存名字）；保存成功后若本服务器的旧引用不再被任何服务器配置使用则 `unset` 回收（删除字段、改参数名、清空值），删除服务器后同样回收该服务器的自动/迁移命名（`MCP_<SERVER>_…`）凭据；仍被其它配置引用的保留。官方设置页直接改 profile 文件，不经过此路径。
5. **只做服务器级遮蔽，且遮全工具面与资源面**：官方 manager 挂载的服务器对所有 agent 可见，因此不再阻止连接或进程启动。按工作区禁用、域关闭时：
   - `tools.restrict({ deny })` 遮继承层实际存在的该服务器工具；没有任何可见资源服务器时也遮三个资源工具；
   - agent 作用域 `tools.guard` 实时拒绝已加载到 agent 自身作用域（restrict 无效）的该服务器工具，以及资源工具中 `server` 参数被禁的调用；
   - agent 作用域注册与官方同名的 `mcp-resource-servers` 段顶掉 root 段，只列当前可见且已挂载 provider 的服务器名。
   - 每个被禁服务器在 agent 作用域注册同名空段 `mcp:<server>`，顶掉官方 `mcp-client` 注入的服务器说明段（server instructions）。该说明段不依赖 loader 是否可解析，`restrict` 遮不住；真机迁移后实测工作区被禁的 blender 说明仍进了系统提示，因此补入遮蔽范围。
6. **旧数据一次性迁移**：开发完成后先出清单供用户核对，再 `--apply` 备份并写盘；不留兼容分支。`env`/`headers` 的全部值改写成官方凭据引用并写入凭据存储。URL query 中的敏感参数由独立的补迁脚本 `scripts/migrate-mcp-url-secrets.mjs` 处理：只把参数值逐字替换为 `${credential:MCP_<SERVER>_URL_<PARAM>}` 并写入 `.credentials.yaml` 的 `refs`，保留原始编码、其它参数、顺序与 fragment；userinfo 与疑似敏感路径只告警、不自动改写。

## 考虑过的替代方案

- **保留自研 `lazy` 代理以维持前缀缓存稳定**：需要长期维护第二套连接生命周期、工具过滤与代理协议，且与官方的差异越来越大；官方 on-demand 的目录/加载已够用，接受工具列表在加载时追加导致的缓存影响。
- **只遮 loader 不管资源面**：官方 `dsh-mcp-resources` 在 rc.2 由挂载的 client 自动提供三个共享资源工具与名册段；不遮资源就等于按工作区禁用只生效一半。用 gate 摘行才能彻底消失，但那要保留自研挂载路径。
- **用 `ctx.mcpManager.register()` 承接旧 `servers.json`**：注册条目不持久、Settings 不列出也不可编辑，等于定义仍归空间包，用户无法在官方设置里管理。
- **面板只读官方状态、增删改回官方设置页**：会使现有面板的 UI 操作名存实亡；经官方 Settings Remote 同一写路径可以在保留面板的同时不产生第二份配置。

## 后果

- 被工作区禁用的服务器仍由官方 manager 连接、启动进程；遮蔽只影响模型可见性与可调用性。要彻底不连，只能在官方设置里全局停用（影响所有工作区）。
- 失去 `query` 词法过滤、按名查 schema、`mcp_unload` 卸载与启动零连接。
- `mcp-resource-servers` 段名、排序与文本格式是复刻的宿主实现细节，登记在 `docs/dsh-api-watch.md`；宿主升级需复验。
- 官方 `mcp-manager` 不存在（例如受限 headless profile）时 MCP 域不可用；面板给出原因。
- 验收：`test/domains/mcp/` 覆盖策略、官方适配（读视图/写 Settings/错误映射）、遮蔽（restrict/guard/资源段/域关闭/冷启动 tools/change）、迁移脚本；隔离 e2e 覆盖通过面板路由保存官方服务器定义并生效。
