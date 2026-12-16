# dsh-mcp-pack

按工作区控制 MCP 服务器可见性的 DSH 插件。MCP 的连接、按需加载与配置都直接用 DSH 官方 `mcp-manager` / `mcp-client`；本域只保留策略、面板与遮蔽。本节只收本域独有的词；DSH 装配语义与仓库约定见[根术语表](../../../../GLOSSARY.md)。

## 术语

**行（Row）**:
官方 `mcp-manager` 清单里的一台服务器。来源只有官方：官方 Settings 的 `servers` 条目（`settings`）、插件或独立行 `register()` 的条目（`registered`）、已移除但清理未完成的记录（`retained`）。裸 `dsh-mcp-client` 行不再进入本域名册。
_Avoid_: 托管服务器、全局行、Loader 行

**行键（Row key）**:
行的稳定标识，统一为 `server:<serverName>`。策略、分组归属与残留键都按它索引。
_Avoid_: 服务器名、`own:`、`global:`

**Pack（分包）**:
一张具名的策略表，只含按工作区的覆盖决定。工作区绑一个 pack；未绑定走 `default`。`default` 是内置项，不可删除、不可改名，内容可编辑。
_Avoid_: 方案、配置组、profile

**分组（Group）**:
与 pack 正交：分组描述「哪些行是一类」，pack 描述「这些行对这些工作区是开是关」。一行最多属于一个分组。组级只有开/关一个布尔。
_Avoid_: 分类、标签

**副本（Copy）**:
以一张 pack 为底深拷贝出来的另一张 pack：组级开关与行级 `enabled` 的三态记录逐条复制，之后与原 pack 再无关联。缺省名是「原名 + 空格 + 序号」，不做尾部数字识别。副本不带任何工作区绑定。
_Avoid_: 克隆、clone、派生、继承、模板、子 pack

**绑定（Binding）**:
工作区目录 → pack 的一对一映射，键是规范化后的 cwd（反斜杠为正斜杠、剥尾斜杠、Windows 转小写）。绑定影响该目录下会话的策略求值（沿用现有语义，由写入后的重算落地到活跃会话）。删除 pack 后残留的键是悬空引用，读侧按 `default` 求值。
_Avoid_: 关联、挂载、切换

**加载方式（Loading mode）**:
只有官方每台服务器的 `toolLoading` 两档：`eager`（工具常驻）与 `on-demand`（按需加载）。它不是 pack 策略，不存 `packs.json`；空间包面板经官方 Settings 读写该字段。不再有 `dynamic` / `lazy` 两档，也没有载体之分。
_Avoid_: 模式、载体、动态插入、延迟加载、懒加载

**官方按需加载（Official on-demand）**:
官方 `mcp-client` 的 `toolLoading: on-demand`：连接在挂载时建立，工具定义不直接进模型工具列表；每台服务器只注册一个 loader `mcp__<serverName>__load_tools` 与一段目录 `On-demand tools from MCP server <serverName>`，模型调用 loader 后所选工具进入调用 agent 自己的作用域。`mcp_load` / `mcp_unload` / `mcp_call` 已删除，模型只见官方入口。
_Avoid_: 动态插入、官方 lazy、代理调用

**可见（Open）**:
按绑定 pack 求值出的 `enabled` 结果：`pack.rows ?? pack.groups ?? default.rows ?? default.groups ?? true`。它只表示本插件是否允许该工作区的模型看到这台服务器的 MCP 入口；官方配置里的 `enabled` 是另一层全局开关（见下）。
_Avoid_: 加载、开启官方服务器

**官方全局开关（Official enabled）**:
官方每台服务器的 `servers.<name>.enabled`，持久意图：`false` 时官方 manager 不挂载该服务器（不连接，也没有 loader）。由空间包面板经官方 Settings 修改；空间包策略无法把它重新打开。
_Avoid_: 托管开关、总开关

**覆盖（Override）**:
某个 pack 对某个字段有记录，取值由它决定，不再向上读。覆盖可能恰好与上层同值，此时覆盖仍然存在且有意义。
_Avoid_: 冲突、强制、改写

**求值链（Resolution chain）**:
```
enabled: pack.rows ?? pack.groups ?? default.rows ?? default.groups ?? 开
```
组级只出现在 `enabled` 这条链上。前一环存在即不读后一环。组级两环只在该行键的分组 id 仍在注册表里时参与：指向已删分组的悬空引用按未分组处理，`pack.groups` 里遗留的开关不生效。
_Avoid_: 合并规则、优先级

**三态（Tri-state）**:
开 / 关 / 跟随。键不存在即跟随，`false` 是明令关——两者不是一回事，界面上也不能共用一个按钮。`default` 没有上一层可跟（除内置缺省）。
_Avoid_: 开关

**遮蔽（Shield）**:
按工作区策略（以及域开关关闭）把被禁服务器的 MCP 能力挡在模型之外。官方 manager 仍挂载并连接服务器，空间包不阻止进程启动。三处一起施加：
1. `tools.restrict({ deny })` 遮 agent 继承到的该服务器工具（含 loader 与 eager 工具）；没有任何可见资源服务器时也遮三个资源工具。
2. agent 作用域的 `tools.guard` 在执行时按实时禁用集合拒绝：该服务器的 `mcp__<server>__*` 工具（覆盖官方已加载到 agent 自身 scope、restrict 罩不住的工具），以及三个共享资源工具中 `server` 参数指向被禁服务器的调用。
3. agent 作用域注册与官方同名的段 `mcp-resource-servers`，只列当前可见且已挂载出 provider 的服务器。
4. 被禁的服务器在 agent 作用域注册同名空段 `mcp:<server>`，顶掉官方 `mcp-client` 为每台已连接服务器注入的说明段（server instructions）。官方说明段独立于 loader 与资源工具，不随 `restrict` 消失；实测 blender 在工作区被禁时其说明仍会出现在系统提示里，故必须显式遮蔽。
_Avoid_: 屏蔽、封条、隐藏、禁用、闸门

**名册段（Resource servers section）**:
遮蔽的第三处：官方 `mcp-resource-servers` 段在本工作区的同名副本，列出当前工作区可见的资源服务器名。无可见服务器时为空，依赖宿主丢弃空段。
_Avoid_: 清单、门控段、MCP 目录（那指官方 on-demand 每台服务器的目录段）

**可用性（Availability）**:
MCP 域是否可用只看官方 `mcp-manager` 是否挂载：不可用时面板提示需要官方 manager，`/sp mcp` 返回同一原因，本域不提供降级载体。官方 `settings` 不可用只让服务器定义变成只读。
_Avoid_: 降级模式、fallback

**可编辑（Editable）与可删除（Removable）**:
`editable`：该行在官方 Settings `servers` 里有定义，可经面板保存或改全局开关；`registered` / `retained` 只读展示且仍可按策略遮蔽。`removable`：官方 Settings 的用户层 `user.servers` 有该条目，可删用户覆盖；继承自下层的条目只能覆盖或全局停用，删覆盖只会恢复继承值。
_Avoid_: 托管、自管、内置行

**残留键（Stale key）**:
策略里有、当前官方 manager 清单里没有对应行的行键。通用定义见[根术语表](../../../../GLOSSARY.md)。本域的名册是官方 `mcpManager.list()` 的服务器名；行被删掉后，`packs.json` 里针对它的 `enabled` 记录与分组归属都成了残留键。
_Avoid_: 孤儿、失效项、脏数据

**一次性迁移（One-time migration）**:
从旧的自研载体迁到官方 manager 的显式操作：旧 `mode`（`eager` → `eager`，`dynamic`/`lazy` → `on-demand`）写进官方 `toolLoading`；旧 `servers.json` 定义写进官方 Settings 命名空间的 `servers`，每个 `env`/`headers` 值改写为 `${credential:MCP_<SERVER>_<FIELD>_<KEY>}` 并写入官方凭据存储；URL query 中的敏感参数（`token`、`apikey`/`api_key`/`api-key`、`key`、`secret`、`auth`、`password` 等，大小写不敏感）由独立的 `scripts/migrate-mcp-url-secrets.mjs` 补迁，仅把参数值逐字替换为 `${credential:MCP_<SERVER>_URL_<PARAM>}` 并写入 `.credentials.yaml` 的 `refs`，保留原始编码、其它参数、顺序与 fragment，userinfo 与疑似敏感路径只告警不自动改；`packs.json` 与 `groups.json` 的行键从 `own:`/`global:` 统一为 `server:`，行策略只留 `enabled`。脚本默认只出清单，`--apply` 才备份并写盘。运行代码不留兼容分支。
_Avoid_: 兼容层、双写、旧格式支持

**自动凭据改写（Auto credential rewrite）**:
Space Pack 面板保存服务器定义时的行为：URL 敏感 query 参数（`token`/`apikey`/`key`/`secret` 等，分词口径同 URL 补迁脚本）、userinfo、URL 路径中敏感关键字后的段或看起来像密钥的段；env / headers 中**敏感名称或值看起来像密钥**的项（普通 `MODE=fast`、`Accept=application/json`、`X-Trace=trace-1` 保持明文）；stdio 的 `args` 中 `--token 值`、`--api-key=值`、`KEY=值` 与像密钥的裸值，以及 `command`/`cwd` 中像密钥的路径段。命中的明文经官方 `credentials` 服务自动写入 `.credentials.yaml` 的 `refs`，并把配置替换为 `${credential:REF}` 模板（`MCP_<SERVER>_<FIELD>_<KEY>`）；返回值只列引用名与动作（新增 / 更新 / 复用），不回显值，保存后表单回填模板并提示。空值与已有模板保持原样。基础引用名已被别的值占用时追加 `_2`、`_3`…；当前服务器已引用的基础名（轮换 token）原地更新；同值复用不重写。先写凭据、后写官方 Settings，后者失败则回滚本次凭据改动。官方设置页直接编辑不经过此路径。
_Avoid_: 明文保存、手工引用、拒绝明文

**受管凭据（Managed credential）**:
由自动凭据改写生成、按服务器登记在 `state/space-pack/mcp/managed-credentials.json` 的引用名（只记名字，不记值）。用于回收 orphan：保存成功后若某个受管 ref 不再被任何官方 `servers` 配置的字符串引用，就 `unset` 并从登记移除；删除服务器时，旧配置里匹配 `MCP_<SERVER>_…` 的自动/迁移命名 ref 也会被认领后再判断。仍被任意其它服务器配置引用的不删；保存/删除失败不回收；`unset` 失败保留登记等下次重试。`unset` 只删除 provider 托管存储中的值，之后若存在环境变量回退由官方恢复生效。
_Avoid_: 孤儿凭据、自动清理、refs 列表
