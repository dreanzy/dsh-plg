# dsh-plg

DeepSeek Harness 插件仓库。术语分两层：DSH 装配语义（本仓库必须遵守的外部契约）与仓库自己的组织约定。各插件包自己的领域词汇跟着包走，见 [GLOSSARY-MAP.md](./GLOSSARY-MAP.md)。

## DSH 装配语义

**插件包（Plugin package）**:
一个 npm 包，恰好贡献一个插件，通过 `package.json` 的 `dsh.bundle.patch` 成为 profile 的一层。
_Avoid_: 插件、bundle 包、组件

**Bundle**:
`dsh.bundle.patch` 声明的组合身份，安装与卸载的单位。
_Avoid_: 安装包、模块

**Entry（插件行）**:
patch 数组里的一行，`name` 指向模块，`id` 在一个 profile 内全局唯一。插件行才是启停的单位。
_Avoid_: 插件条目、节点、实例

**Patch**:
一份 YAML 数组，只能 `insert` 追加或按 `id` 整行覆盖；`config` 整体替换，绝不深合并。
_Avoid_: 配置、补丁文件、override

**Profile**:
一组 bundle 按序组成的运行配置，位于 `$DSH_HOME/profiles/<name>`。层序：`bundles` → profile 的 patch → `$DSH_HOME/cordis.patch.yml` → `--patch`。
_Avoid_: 环境、实例、配置集

**命令（Slash command）**:
用户在交互界面上以 `/name [输入]` 直接驱动的操作，经 DSH 命令注册表分发，不产生模型消息。作用单位是接收它的 agent。
_Avoid_: 指令、快捷指令、CLI 命令

## 仓库约定

**工作区（Workspace）**:
一个目录路径。插件以目录识别工作区，与 DSH `workspaceRegistry` 的记录无关：注册表只收被显式命名过的少数目录，以 `WorkspaceId` 为键，移除后重新添加同一目录会得到新 id；插件的开关要对任意 cwd 生效，因此以路径为键。注册表只在**展示**这一处参与——工作区清单按它过滤（见下条），绑定与求值链一律不用 `WorkspaceId`。
_Avoid_: 项目、工程、仓库

**工作区清单（Workspace list）**:
工作区页展示的已知目录：会话列表里的 cwd 与仍未注册的宿主工作区取交集。只列 `workspaceRegistry` 里还在的目录——删工作区只删注册，会话与目录都留着，只看会话列表就会把已删的目录一直列着（[ADR-0026](./docs/adr/0026-workspace-list-requires-registration.md)）。顺序只由路径决定，与当前会话、当前目录无关；截断决定收进哪些目录，不决定它们怎么排。取不到宿主的工作区服务时退回「不过滤」：多列几个不会出错，清空整页会让用户以为绑定丢了。
_Avoid_: 工作区列表、最近工作区、置顶目录

**会话目录（Session cwd）**:
会话**此刻**的工作目录，取值在 `workingDirectory` 投影里，`cd` 只改它。
_Avoid_: 当前路径、工作目录（会与「工作区」混用）、投影值

**工作区路径（Workspace path）**:
会话所属工作区的那份路径，取 `header.cwd`，创建后不变。pack 绑定、能力项开关与工作区清单都按它求值，不随 `cd` 漂移。
_Avoid_: 当前目录、cwd、工作目录

**Space Pack**:
合并后的单一插件包：四个域同住一条 entry、同一个版本、同装同卸（见 [ADR-0023](./docs/adr/0023-merge-four-packs-into-space-pack.md)）。它既是包名，也是用户可见的产品名。
_Avoid_: 伞包、全家桶、四合一、四个 pack 的合集

**域（Domain）**:
Space Pack 内被管理对象各自的边界：模型、技能、MCP、插件。名册、求值链、配置与启停都以域为单位；域内那张具名策略表仍叫 pack，不叫域。
_Avoid_: 模块、子系统、分区、pack（会把域与域内的表混成同一个东西）

**域开关（Domain switch）**:
按域关掉它对这个进程的**生效面**：提示词段、工具与拦截，以及绑定命令对该域的执行。命令本身常驻（一条 `/sp` 服务四个域），关掉的域只是拒绝绑定并提示去设置页开启。关闭不等于卸载——名册与配置留在原处，重开即恢复；HTTP 路由属于**配置面**，不随开关撤销，因此关闭的域仍在设置页可读可改，只是不生效。
_Avoid_: 禁用插件、卸载、隐藏

**Pack（分包）**:
一张具名的策略表，只含覆盖决定，不含成员清单。工作区只绑一个 pack，不再逐项开关 skill、插件或 MCP 行。四个领域各有一套 pack 名册，互不可见。
_Avoid_: 方案、scheme、配置集、预设

**Default pack**:
id 固定为 `default` 的 pack，不可删除、不可改名，但内容可编辑。工作区未绑定、或绑定的 pack 已不存在时用它，它承接了原来的全局层。
_Avoid_: 全局层、默认配置、兜底方案

**绑定命令（Bind command）**:
把某个域的工作区绑定改到指定 pack 的命令。四个域共用一条 `/sp`，域名做第一个参数（`/sp mcp code`），无参时打印四域现状；`default` 解绑。它只改绑定，不改 pack 内容（[ADR-0025](./docs/adr/0025-single-sp-command.md)）。
_Avoid_: pack 命令、切换命令、enable

**补全树（Completion tree）**:
第三方终端界面（dsh-tui）提供的子命令候选服务，命令可以给自己挂一棵两层树（域 → pack 名）。它是可选增强：探不到就没有候选，命令照常可用。属于脆弱依赖，登记在 [docs/dsh-api-watch.md](./docs/dsh-api-watch.md)。候选来自本地缓存：绑定命令在写后回读时补丁、切会话时按 `tui/session-switched` 校准，5 秒 TTL 只兜外部改动（[ADR-0031](./docs/adr/0031-completion-cache-patched-on-bind.md)）。
_Avoid_: 补全、自动完成、建议列表

**层（Layer）**:
决定取值的一级来源。本仓库只有两级：工作区绑定的 pack 与 default pack，后者在最底。
_Avoid_: 范围、作用域、级别

**跟随（Follow）**:
某一层对某个键没有记录，取值来自上一层。落盘表现为键不存在，而不是一个特殊的取值。default pack 没有可跟随的上一层，未记录即取内置缺省。
_Avoid_: 继承、默认、同步

**覆盖（Override）**:
某一层对某个键有记录，取值由它决定，不再向上读。覆盖可能恰好与上层同值，此时覆盖仍然存在且有意义。
_Avoid_: 冲突、强制、改写

**求值链（Resolution chain）**:
从工作区绑定的 pack 到 default pack 再到内置缺省的逐键读取顺序，前一环有记录即不读后一环。链上是否存在组级、键是集合键还是逐字段键，由各插件在自己的术语表里声明。

链有两个可分别取值的端点：**链起点**决定项开不开（为空表示只按 default 求值），**覆盖列**决定行上的原始记录、落点与档位（通常就是工作区绑定的 pack）。两者可以不同源——全局面板就是链起点为空、覆盖列仍读工作区 pack，于是「默认值」与「这个工作区把它覆盖成什么」能同屏显示。
_Avoid_: 合并规则、优先级、覆盖顺序

**生效视图（Effective）**:
一次求值给出的那份答案：每个能力项此刻是开是关、每个键的决定来自哪一层（项级、组级、内置缺省），以及每一层的原始记录。装配路径与面板读的是同一份，浏览器只把原始记录拼成显示态（跟随 / 覆盖），不再自己走一遍求值链。清单不完整时这份答案不被信任：行不带生效值，面板显示「未生效」；「未生效」只降级行，不降级「某项此刻开不开」这个回答——后者是装配路径要的，且两个域在清单残缺时的动作纪律相反。

只有能力项族（技能、插件、MCP）有生效视图。模型域的被管理对象是路由而不是可开关的能力项，它的显示态是另一种东西，不在这条定义内（[ADR-0003](./docs/adr/0003-model-scheme-over-agent-preset.md)）。
_Avoid_: 求值结果、快照、视图模型

**能力项（Item）**:
一个可开关单元，以稳定键索引。skill 用名字，插件用包名，MCP 用行键。
_Avoid_: 条目、开关、节点

**残留键（Stale key）**:
策略文件里存在、但当前名册里找不到对应能力项的键。它与「孤儿」的分界是：孤儿是「有东西但认不出归属」，残留键是「有决定但没有东西」。保留而不自动删除，因为卸载再装回来时决定还在；清理按能力项粒度，一次删掉它在所有 pack 里的项级键、组级键与分组归属。
_Avoid_: 孤儿、失效项、脏数据、无效配置

**当前名册（Current roster）**:
一次求值里「此刻真实存在的能力项」的集合：插件用当前 profile 装了的包名，skill 用宿主快照，MCP 用官方 `mcp-manager` 清单里的服务器。它只覆盖当前 profile，不跨 profile 汇总——别的 profile 装没装，对这里的开关没有决策价值。
_Avoid_: 全量清单、可用项、已安装列表

**一包一 entry**:
每个插件包只贡献一条 entry，让分发、版本、启停三者对齐。
_Avoid_: 多入口包、伞包

**共享核心（Shared core）**:
`dsh-space-pack` 内的 `src/core/`：四域共用的服务端骨架（会话目录、装配记账、求值链、名册框架、草稿操作、生命周期骨架、快照记账、落盘规则、路由注册骨架）。合并前它是一份独立发布的 `@dreanzy/dsh-pack-core`，现已内联（[ADR-0023](./docs/adr/0023-merge-four-packs-into-space-pack.md)）；收什么、不收什么的边界仍按 [ADR-0007](./docs/adr/0007-shared-core-package.md)。
_Avoid_: 共享内核、公共库、工具包

**名册框架（Roster framework）**:
读 `packs.json` 时与条目形状无关的那一段：读 JSON、判顶层、按 id 排序、上限截断、空 id 跳过、`default` 缺席时补一个空 pack。框架住 `src/core/` 的 `roster.ts`，条目解析（`parsePack`）与 `ui` 段（`parseUi`）由各包以回调注入。
_Avoid_: 解析器、加载器、parsePacks

**草稿操作（Draft ops）**:
作用在名册草稿上的纯函数：写或删一个键、取一张 pack、查重名、造 id、查上限、造组 id、校验名字。只吃参数、不吃闭包状态，住 `src/core/` 的 `draft.ts`。
_Avoid_: 工具函数、辅助函数、helper

**生命周期骨架（Lifecycle skeleton）**:
三域（技能、模型、插件）共用的 per-agent 编排，住 `src/core/` 的 `lifecycle.ts`：一张状态表与「哪一格属于哪个 agent」、两个事件入口、补施加、全表重算、全释放。落地内容（注册遮蔽副本、限制工具、选会话路由）仍在各域的 `apply` 里；**域关闭的语义与计划去重也留域内**——它们在模型与技能上相反。MCP 不接：它按服务器名与工作区策略在 MCP 域 `hooks.ts` 内自行按 agent 记账并去抖（见 [ADR-0035](./docs/adr/0035-agent-lifecycle-into-core.md) 与 [MCP ADR-0003](./packages/dsh-space-pack/docs/mcp/adr/0003-use-official-on-demand-and-manager.md)）。
_Avoid_: 生命周期管理、编排层、钩子框架

**快照记账（Snapshot bookkeeping）**:
域快照的缓存记账，住 `src/core/` 的 `snapshot-cache.ts`：entry 表、cwd → 键反查、在飞单飞、世代号、三种失效（全量 / 按 cwd / 按 cwd + scope）。求值本身由各域以 `compute` 交进来；MCP 域改为直接用官方 `mcp-manager` 后不再使用这份快照记账，现由技能域使用。世代号那条不变式——「失效之后不许回填旧值」——补全缓存原先也漏了，修在 `bindCommand.ts`（[ADR-0036](./docs/adr/0036-snapshot-cache-into-core.md)）。
_Avoid_: 缓存层、通用缓存、快照合并

**源码安装**:
用户以 `github:<owner>/<repo>#<sha>&path:/packages/<pkg>` 安装，触发该包的 `prepare` 构建。
_Avoid_: git 安装、裸装

**待保存改动（Pending change）**:
点控件时只记下、还没写盘的意图。它随面板一起存在，关掉面板即消失；队列里同一个键只留最后一次取值。面板内显示待保存的值，面板外的同一状态（例如 chip 上的 pack 名）仍显示真实值。
_Avoid_: 草稿、缓冲区、未提交事务

**确认条（Pending bar）**:
面板底部常驻的那一条，把待保存改动交代清楚：改了几项、可以从最后一项开始往回撤、可以整批放弃、可以保存。它不飘走，因为待保存改动本身就一直存在。
_Avoid_: 提示条、toast、浮窗

**试算（Dry run）**:
把一批命令应用在内存里、给出与真写完全同一种视图，但不落盘。求值仍由服务端算，浏览器不复制求值链；命令是绝对状态，重复试算不会累积副作用。
_Avoid_: 预览、模拟、本地预演

**删除的确认态（Armed delete）**:
不可逆删除的第一段：按钮变成「确认」并进入危险态，再点一次才执行，超时或点别处复原。删除不参与待保存改动，因此确认态是它唯一的缓冲。
_Avoid_: 二次确认、弹窗确认

**界面基调（UI baseline）**:
多个插件面板共用的一套视觉约定：变量来源、开关语义、高亮方式。规格以代码为准，理由与红线见 [docs/ui-baseline.md](./docs/ui-baseline.md)。
_Avoid_: 设计系统、主题、样式规范

**团队模式（Team mode）**:
DSH 官方 Agent Teams 的开关，挂在**根会话**上，不是工作区维度：`agentTeams.isEnabled(agent)` 读根会话投影里的 `team/mode` 事件，默认关闭。开启后模型多出四个共享任务板工具（`team_task_create` / `list` / `get` / `update`）与一段协作提示词。团队成员不是另一种实体——它就是子智能体，用创建子智能体的工具创建，名字即子智能体的名字。
_Avoid_: 多智能体、协作模式、团队配置

**成员（Teammate）**:
团队模式下参与共享任务板的子智能体。与普通子智能体没有类型差别：同一个 `ctx.subagents` 创建、同一套名字、同一份工作目录与文件系统。区别只在它出现在任务板的 `owner` 字段里，并且能读写同一块任务板。因此「按档位路由成员」不需要新机制——创建成员的工具本身就是按档位路由的那个。
_Avoid_: 队员、协作代理、团队成员（与「团队模式」混用）

**成员名（Agent name）**:
模型寻址子智能体用的成员身份：根为 `lead`，子智能体取创建时指定的 `name`，省略时由运行时生成 `agent-N`。任务板的 `owner`、`send_message` 与 `list_agents` 都以它为准；它不同于只供展示的**显示标签**。
_Avoid_: 子代理 ID、会话 ID、名字

**显示标签（Label）**:
子智能体的简短展示文字，由创建工具的 `description` 提供并保存在目录里，供界面辨认与目录展示，不承担寻址或任务归属。
_Avoid_: 昵称、成员名、name

**检查点（Checkpoint）**:
子代理在长任务中途落盘的进度文件，路径由父代理在委派时给出（约定 `./.tmp/subagent/<task>#<agent>.md`）。只记三类东西：已确认事实（带 `文件:行`）、已排除的假设、当前卡点。它服务失败恢复，不是交付物；交付文档不写这个目录。
_Avoid_: 中间文档、草稿、过程日志、落盘文档
