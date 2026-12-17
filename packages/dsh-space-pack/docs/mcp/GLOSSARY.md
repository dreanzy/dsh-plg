# dsh-mcp-pack

按工作区控制 MCP 服务器可见性的 DSH 插件。MCP 的连接、按需加载与服务器定义都归 DSH 官方（`mcp-manager` / `mcp-client` / 连接器页）；本域只保留工作区可见性策略、只读面板与遮蔽。本节只收本域独有的词；DSH 装配语义与仓库约定见[根术语表](../../../../GLOSSARY.md)。

## 术语

**行（Row）**:
一台 MCP 服务器。来源只有官方：`mcpManager.list()` 列出的条目（Settings 的 `servers` 条目为 `settings`，插件或**服务器行** `register()` 的为 `registered`，已移除但清理未完成的为 `retained`），以及官方配置里停用或未启动的**服务器行**（不在 `list()` 里，读官方服务器行配置得到）。裸 `dsh-mcp-client` 行不再进入本域名册。
_Avoid_: 托管服务器、全局行、Loader 行

**服务器行（Server row）**:
profile 组合里 `@deepseek-ai/dsh-mcp-manager/server` 的独立行，官方「插件 → 连接器 → 自定义 MCP 服务器」增删改的单位。行以 `serverName` 加一个 `servers` 条目的字段声明服务器，行 id 为 `mcp-server-<serverName>`；行自己的 `disabled` 是开关，行不接受 `enabled`。行在自身生命周期内 `register()` 服务器；停用的行被卸载，不在 `mcpManager.list()` 里。
_Avoid_: 独立行、插件行、自定义连接器

**行键（Row key）**:
行的稳定标识，统一为 `server:<serverName>`，不跟随官方服务器行的行 id `mcp-server-<名>`。策略、分组归属与残留键都按它索引。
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
只有官方每台服务器的 `toolLoading` 两档：`eager`（工具常驻，官方默认）与 `on-demand`（按需加载）。它不是 pack 策略，不存 `packs.json`；值在官方配置里（旧 `servers` 字典条目或**服务器行**的 `config.toolLoading`），Space Pack 面板只读展示，不再经面板写入。不再有 `dynamic` / `lazy` 两档，也没有载体之分。
_Avoid_: 模式、载体、动态插入、延迟加载、懒加载

**官方按需加载（Official on-demand）**:
官方 `mcp-client` 的 `toolLoading: on-demand`：连接在挂载时建立，工具定义不直接进模型工具列表；每台服务器只注册一个 loader `mcp__<serverName>__load_tools` 与一段目录 `On-demand tools from MCP server <serverName>`，模型调用 loader 后所选工具进入调用 agent 自己的作用域。`mcp_load` / `mcp_unload` / `mcp_call` 已删除，模型只见官方入口。
_Avoid_: 动态插入、官方 lazy、代理调用

**可见（Open）**:
按绑定 pack 求值出的 `enabled` 结果：`pack.rows ?? pack.groups ?? default.rows ?? default.groups ?? true`。它只表示本插件是否允许该工作区的模型看到这台服务器的 MCP 入口；官方启用态是另一层全局开关（见下）。
_Avoid_: 加载、开启官方服务器

**官方全局开关（Official enabled）**:
官方每台服务器的启用意图：`servers` 字典条目写 `servers.<name>.enabled`，**服务器行**写行自己的 `disabled`（取反）。为关时不挂载该服务器（不连接，也没有 loader）。由官方连接器页修改；空间包策略无法把它重新打开。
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
MCP 域是否可用只看官方 `mcp-manager` 是否挂载：不可用时面板提示需要官方 manager，本域不提供降级载体。服务器定义本就只读，官方 `settings` 的可用性不再是面板可写性的条件。
_Avoid_: 降级模式、fallback

**残留键（Stale key）**:
策略里有、当前官方 manager 清单里没有对应行的行键。通用定义见[根术语表](../../../../GLOSSARY.md)。本域的名册是官方 `mcpManager.list()` 的服务器名；行被删掉后，`packs.json` 里针对它的 `enabled` 记录与分组归属都成了残留键。
_Avoid_: 孤儿、失效项、脏数据

**一次性迁移（One-time migration）**:
从 `mcp-manager` 的 `servers` 字典（旧的面板写入形态）迁到官方**服务器行**的显式操作：逐条把字典条目转成 `@deepseek-ai/dsh-mcp-manager/server` 行（`id: mcp-server-<名>`），同一次编辑里删掉字典中的同名条目；`enabled: false` 改为行 `disabled: true`，`toolLoading` 与 `${credential:REF}` 模板原样保留。脚本用参数指定 profile，默认只出清单，`--apply` 才备份并写盘，冲突中止不覆盖。旧的 `servers.json` 迁移脚本与自动凭据改写、受管凭据回收随之下线（[ADR-0004](./adr/0004-server-definitions-read-only.md)），运行代码不留兼容分支。
_Avoid_: 兼容层、双写、旧格式支持
