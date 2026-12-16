# 上游 API 观察清单

本项目对上游的脆弱依赖。检查 DSH 更新时先过这份清单，再做常规使用面比对。

合并（[ADR-0023](./adr/0023-merge-four-packs-into-space-pack.md)）后，下面 `位置` / `判据` 里的路径已改指 `packages/dsh-space-pack/` 下的域目录；行号是合并前的，搬移后可能偏移。

三个 scope：`@deepseek-ai/*`（插件契约主体）、`@deepseek-harness-tui/dsh-tui`（第三方 TUI 宿主，自己的版本线与仓库）、外部端点（无兼容承诺）。scope 决定去哪取新版，判据里必须写明。

三类条目：

| kind | 含义 | 判据字段 | 退役字段 |
| --- | --- | --- | --- |
| `replica` | 已手工复刻，怕上游改 | `check` | `retireWhen` |
| `fragile` | 在用，怕改名或改签名 | `check` | `retireWhen` |
| `blocked` | 想做，上游没开口 | `probe.upstream` + `probe.local` | `unblocksWhen` |

每条必有一个可执行判据和一个退役条件，缺一不收；条件达成就删，不留着。

## replica

### mcp-resource-servers-section

- 包：`@deepseek-ai/dsh-mcp-resources`
- 复刻对象：官方资源名册段的段名 `mcp-resource-servers`、排序 `MCP_SERVERS` 与文本格式：`## MCP resource servers` + `Use list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names as the server argument: ["…"].`
- 位置：`packages/dsh-space-pack/src/domains/mcp/resource-section.ts`（`resourceServersText`），由 `src/domains/mcp/hooks.ts` 在 agent 作用域以同名段顶掉官方 root 段
- 起始版本：0.3.0-rc.2（改为直接用官方 mcp-manager 后新增）
- 为什么：官方没有按 agent 过滤资源名册的入口；为了让被工作区禁用的服务器既不出现在资源名册里、也不被资源工具读取，只能同名顶掉并重写段文本。官方改段名或措辞时模型看到的资源名册会过时或重复
- 判据：比对 `dsh-mcp-resources/src/index.ts` 的 `name: 'mcp-resource-servers'`、`getSectionOrder('MCP_SERVERS')` 与 `text` 模板；确认 `test/domains/mcp/hooks.test.js` 的段文本用例仍逐字一致
- 退役：上游提供按作用域过滤资源服务器名册的公开能力后，改用该能力并删除本条与同名段副本

### mcp-server-instructions-section

- 包：`@deepseek-ai/dsh-mcp-client`
- 复刻对象：官方为每台服务器注册的 server instructions 提示段，段名 `mcp:<serverName>`，排序 `getSectionOrder('MCP_SERVERS')`，文本带 `### MCP server: <serverName>`；本地不复制正文，只在被工作区禁用时用 agent 作用域同名空段顶掉它
- 位置：`packages/dsh-space-pack/src/domains/mcp/hooks.ts`（`reconcileOnce` 内按 `mcp:<serverName>` 注册空同名段的循环）
- 起始版本：0.3.0-rc.2（真机迁移后实测 blender 被禁仍出现说明段，随即补入）
- 为什么：官方说明段独立于 loader 与资源工具，`restrict`/`guard` 遮不住；宿主若改段名、排序或不再允许 agent 作用域同名段覆盖，被工作区禁用的服务器说明会重新进入系统提示，或产生重复/空段
- 判据：比对 `dsh-mcp-client/src/server-context.ts` 的 `name` 取 `mcp:<server>` 规则与 `getSectionOrder('MCP_SERVERS')`；确认 `dsh-system-prompt` 仍按最近作用域解析同名段且空文本段被渲染丢弃；跑 `test/domains/mcp/hooks.test.js` 的说明段遮蔽与恢复用例及隔离 e2e 的 `shadowedInstructions` 断言
- 退役：官方提供按 agent 作用域过滤服务器说明段或注册可查询 server instructions 的公开接口后，改用该接口并删除本条与空段副本

### model-defineTool-shape

- 包：`@deepseek-ai/dsh-tools`
- 复刻对象：注册面 `ToolDefinition` 的对象形状 —— `name` / `description` / `parameters`（原始 JSON Schema）/ `host` / `output`（`schema` 原始 JSON Schema、`render`、`presentationMeta?`）/ `isConcurrencySafe`。0.3.0-rc.2 起 `subagent_tier` 还声明 `host: 'independent'` 与 `output.presentationMeta`
- 位置：`packages/dsh-space-pack/src/domains/model/tools.ts:12`
- 起始版本：0.2.2-rc.1
- 为什么：`@deepseek-ai/dsh-tools` 不在 `@dreanzy/dsh-space-pack` 的依赖里，只能手工构造同形状对象
- 判据：比对 dsh-tools/src/contracts.ts 的 `ToolDefinition` / `ToolOutputDefinition` / `ToolHostMode` 字段与 `src/entries.ts` 的 `assertToolDefinition`；用实际安装的 `assertSupportedJsonSchema` 与 `validateJsonSchemaValue` 校验工具参数和输出。`defineTool` 的入参是作者 DSL，不属于本地使用面（本地直接 `tools.register()` 手工定义）
- 退役：把 dsh-tools 加进依赖并改用 `defineTool`，或宿主导出构造器

### subagent-activation-spec-shape

- 包：`@deepseek-ai/dsh-subagent`
- 复刻对象：`SubagentActivationSpec` 的形状 —— `provider` / `delivery` / `label` / `prompt` / `parent` / `agentOptions` / `maxDepth` / `signal` 全部在 **spec 顶层**，没有 `request` 这一层；`signal` 与 `label` 必填（0.3.0-rc.2 起 `label` 从可选变必填），可选 `name` 是成员名。`SubagentActivation` 返回 `childId` 与 `name`，模型寻址用的是 `activation.name`。本插件不传 `cwd`，让运行时按父会话起始目录继承
- 位置：`packages/dsh-space-pack/src/domains/model/tools.ts:301`
- 起始版本：0.2.2-rc.1
- 为什么：`@deepseek-ai/dsh-subagent` 不在 `@dreanzy/dsh-space-pack` 的依赖里，spec 只能以 `Record<string, unknown>` 手工构造，没有 import 宿主类型，签名比对抓不到。形状写错时 `startActivation` 在 `spec.parent.id` 处抛 `TypeError`，探测通过、启动失败，只在真正调用工具时暴露
- 判据：比对 `dsh-subagent/src/types.ts` 的 `SubagentActivationSpec` / `SubagentActivation` 字段集、嵌套层级与可选性；确认 `signal`、`label` 仍必填，`name` 原样透传且成功结果读 `activation.name`；跑 `test/domains/model/tools.test.js` 的正常路径与取消用例
- 退役：把 `@deepseek-ai/dsh-subagent` 加进依赖并直接 import `SubagentActivationSpec` 类型，让编译器而不是测试来守这个形状

### subagent-tool-contract-parity

- 包：`@deepseek-ai/dsh-tool-subagent`
- 复刻对象：官方默认 `spawn` + `toolName: subagent` 工具的对外契约 —— 必填 `description` / `prompt`、可选 `name`；`description` 写 `spec.label`、`name` 写 `spec.name`；成功返回 `{ kind: 'activation', name: activation.name }`，模型渲染 `started subagent <name>`，`presentationMeta` 为 `{ kind, name }`；声明 `host: 'independent'`、`isConcurrencySafe: () => true`；工具随 `subagent/provider-added` / `provider-removed` 挂载注销，数值 `maxDepth` 要求 provider 的 `depthLimit` 能力。官方模型自选路由参数与 agent preset 参数属于 [ADR-0043](./adr/0043-subagent-tier-align-rc2-tool-contract.md) 有意不继承的差异，不在本条
- 位置：`packages/dsh-space-pack/src/domains/model/tools.ts`（参数、输出、执行、能力探测）与 `src/domains/model/hooks.ts`（provider 事件、挂起与重挂）
- 起始版本：0.3.0-rc.2（ADR-0043，2026-12-16）
- 为什么：本插件提供自己的 `subagent_tier` 薄适配层，只调用官方运行时的 `startActivation`，不实例化官方工具。官方改 schema、返回名、错误或挂载时机时，编译不会提醒，模型看到的工具契约会静默漂移，团队 `owner` 与远程宿主也受影响
- 判据：比对 `dsh-tool-subagent/src/index.ts` 的 `Config`、`mount()` 的 `defineTool` 参数与输出、`execute` 的 `startActivation` 入参、provider 事件监听；跑 `test/domains/model/tools.test.js` 的公开 schema、工具定义、抛错与取消用例，以及 `test/domains/model/hooks.test.js` 的 provider 晚到/注销/重挂用例
- 退役：官方工具提供可插拔的逐次路由解析钩子，或允许从插件侧配置并实例化官方工具后，删掉本地工具定义并改用官方实现

### agent-teams-is-enabled

- 包：`@deepseek-ai/dsh-agent-team`
- 复刻对象：团队开关的读取方式 —— `agentTeams.isEnabled(agent)` 读根会话投影里的 `team/mode` 事件；开关是**会话级**，不是工作区级
- 位置：`packages/dsh-space-pack/src/domains/model/hooks.ts:218`
- 起始版本：0.2.2-rc.3
- 为什么：`@deepseek-ai/dsh-agent-team` 不在 `@dreanzy/dsh-space-pack` 的依赖里，只能按服务名现取、按方法名现调。官方 `team:policy` 段（order 600）在团队开启时让模型用裸名 `subagent` 派成员，而本插件注册 `subagent_tier` 后会 deny 它——不读这个开关就无法只在团队开启时纠偏
- 判据：`packages/dsh-space-pack/test/domains/model/hooks.test.js` 断言 `agentTeams.isEnabled` 返回 true 时 `model-pack.team` 段文本非空、返回 false 或抛错时为空串
- 退役：官方给 `systemPrompt` 段提供「按团队模式条件注入」的声明式入口，或 `team:policy` 段本身改为引用实际可用的委派工具

### team-policy-carries-claim-flow

- 包：`@deepseek-ai/dsh-tool-agent-team`
- 复刻对象：官方 `TEAM_POLICY` 文本承担任务板的**流程**（`list → get → claim with the current revision → complete`），本插件 `model-pack.team` 只补**判据**（何时建板、`write_scopes`），不重复流程
- 位置：`packages/dsh-space-pack/src/domains/model/prompt.ts`（`TEAM_SECTION_TEXT`）
- 起始版本：0.2.2-rc.5
- 为什么：两段同题、进同一份 system prompt，靠「官方讲流程、本地讲判据」的分工避免第二个事实源。官方若删掉 claim/revision 流程（或把它挪进工具描述），本地判据就缺了执行步骤——模型会建板却不会推进
- 判据：`dsh-tool-agent-team/src/index.ts` 的 `TEAM_POLICY` 仍含 `claim with the current revision` 与 `complete`；`packages/dsh-space-pack/test/domains/model/prompt.test.js` 断言团队段不含 `claim`
- 退役：官方把流程改由工具描述或输出 schema 承载（不再依赖段文本），或官方提供可组合的团队段扩展点

### session-resolve-services

- 包：`@deepseek-ai/dsh-agents` / `@deepseek-ai/dsh-session-persistence` / `@deepseek-ai/dsh-session-query`（服务名 `agents`、`sessionPersistence`、`sessionQuery`）
- 复刻对象：把 `sessionId` 解析成工作目录的三条通道 —— `agents.get(id)` 返回的 Agent 本体（`agent.session.header.cwd`）；`sessionPersistence.stat(id)` 返回的持久化快照（`snapshot.header.cwd`，只读 header、不解压事件日志，会话不存在时返回 `undefined`）；以及 `sessionQuery.observeSession(id)` 返回的观察体（`observation.header.cwd`）。观察体只暴露 `Symbol.dispose`，没有 `.dispose()`，且必须在 `finally` 里释放
- 位置：`packages/dsh-space-pack/src/core/session.ts:37`
- 起始版本：0.2.2-rc.3；`sessionPersistence.stat` 通道 0.3.0-rc.2 加入
- 为什么：core 里第一个**主动探测宿主服务**的模块。`cwd.ts` 只吃已经拿到的对象，不探测；`session.ts` 按服务名现取、按方法名现调，形状写错时降级路径会静默失效（面板显示「未生效」而不是报错），而漏释放观察体是一条不可见的长期泄漏。非 live 会话先问 `sessionPersistence.stat`：header 是独立小文件，而 `observeSession` 在冷路径要载入完整事件日志（隔离实测 2.7–3.2 MB 会话首载 150–780 ms，`stat` 约 2 ms）；`sessionPersistence` 是上游第一方包内部使用的服务，不在插件公开 API 目录里，名字或 `header` 形状变了会静默退回较慢的观察路径
- 判据：`packages/dsh-space-pack/test/core/session.test.js` 断言三条通道的降级顺序、stat 返回 `undefined`/抛错/无 cwd 时回退观察、`Symbol.dispose` 被调用一次、释放失败只记一条带包名的 warn；确认已安装 `@deepseek-ai/dsh-session-persistence-jsonl` 的 `stat(id)` 仍不读取事件日志（实现注释 “Observe one stored session without reading its event log”）
- 退役：宿主提供官方的「sessionId → 当前工作目录或会话 header」轻量解析接口（替代 `stat` 通道），或把 `observeSession` 的释放改成显式 `dispose()` 方法；任一条落地时删除对应通道的说明，`session.ts` 不再需要该通道时整条删除

### session-header-cwd-immutable

- 包：`@deepseek-ai/dsh-session` / `@deepseek-ai/dsh-workspace`
- 复刻对象：会话所属工作区取 `SessionHeader.cwd`，并假设它**创建后不可变**。宿主把它声明为 `readonly`，`workspace.attachSession` 按它校验归属，注释原文：both inputs (stored header cwd, workspace path) are immutable。0.3.0-rc.2 起「当前目录」已由 `dsh-working-directory` 服务可变（仅 Host 可移动，模型不再能 `cd`），但 `header.cwd` 的只读与工作区归属校验不变
- 位置：`packages/dsh-space-pack/src/core/cwd.ts:22`
- 起始版本：0.2.2-rc.5
- 为什么：本项目的设计是「工作区由用户决定，模型无权变更」。UI 切换工作区是换到该工作区的 blank 会话或新建一个（`sessions.create({ workspaceId })` → `cwd = workspace.path`），不是改现有会话的 cwd。若上游哪天允许改 `header.cwd`，或把 UI 切换改成改现有会话，这条假设就破了——四个包的清单、绑定与开关会跟着模型的一次 `cd` 换目录
- 判据：确认 `dsh-session/src/types.ts` 的 `SessionHeader.cwd` 仍是 `readonly`，且 `dsh-workspace/src/entity.ts` 的 `attachSession` 仍按 `header.cwd === workspace.path` 校验；确认工作目录变更仍只改 `dsh-working-directory` 的状态而不改 `header.cwd`
- 退役：宿主提供官方的「会话所属工作区」只读接口，或明确文档化 `header.cwd` 可变

### client-workspaces-snapshot

- 包：`@deepseek-ai/dsh-api-workspace-controller`（浏览器侧注册的服务名是 `workspaces`）
- 复刻对象：`WorkspaceSnapshot` 的形状与生命周期 —— `list.getSnapshot()` 返回 `{ items: [{ path, ... }], state, phase, error }`，`state === 'idle' && phase === 'ready'` 才算就绪，`state === 'error'` 不会再来一封「好了」。另加两条上游契约：删工作区只删注册，`delete` 的注释原文 `Delete one Workspace registration without deleting its directory or Sessions`；`ctx.get(name)` 不要求 `inject`（`@deepseek-ai/cordis` 的 `reflect.ts`：Read a service from the store without the inject requirement）
- 位置：`scripts/client-shared/panel-base.js`（`workspacesServiceOf` / `workspaceSnapshotOf` / `registeredWorkspacePaths`），四个域的工作区页（含 model）都复用同一份 `listWorkspaceCwds`；model 的 `currentWorkspaceCwd` 只供 chip 与弹层解析当前会话目录，不过滤注册表
- 起始版本：0.2.2-rc.5
- 为什么：浏览器半边是单文件、不能引服务端模块，也没有类型包可引，只能按字段名现读形状。名字或取值一改，读到的就是 `undefined`，过滤静默关掉——表现正是修好之前的样子（已删工作区又冒出来），不报错。之所以不 `inject` 它：声明了它，没有这个服务的宿主上 `apply` 永不调用，整个面板跟着消失，比多列几个目录严重得多
- 判据：比对 `dsh-api-workspace-controller/lib/types/client/model.d.ts` 的 `WorkspaceSnapshot` 仍有 `items` / `state` / `phase`，`items[]` 仍有 `path`，`phase` 取值仍是 `'pending' | 'ready'`；确认 `ctx.get(name, strict=true)` 不要求 inject，未提供或提供 fiber 非 ACTIVE 时返回 `undefined`、不抛错（`@deepseek-ai/cordis` 的 `reflect.ts`）
- 退役：宿主在 `@deepseek-ai/dsh-api-workspace-controller/client` 导出可运行时校验的快照读取物，或提供「按已注册工作区过滤会话 cwd」的现成接口

### client-ctx-cross-domain-channel

- 包：`@deepseek-ai/cordis`（client boot 传给插件 `apply` 的 `ctx`）
- 依赖面：同一个 entry 内的面板与外壳之间**没有**现成的通信通道。外壳往共用的 `ctx` 上挂私有属性 `__spacePack.refreshChip()`；四域面板在自己的 `apply(ctx)` 里把写后钩子 `onWriteCommitted` 接到它上面（写盘成功且非 dryRun 时调），设置页切换域开关后也直接调它。外壳收到后重读四域摘要与三域 `showChip` 开关
- 位置：`packages/dsh-space-pack/client/shell.js`（挂载、摘要 store 与设置页开关）、`client/domains/*/panel.js`（接线）、`scripts/client-shared/panel-protocol.js` 与 `client/domains/{mcp,model}/protocol.js`（写成功后调 `onWriteCommitted`）
- 起始版本：0.2.2-rc.5（2026-12-12 实装）
- 为什么：合并 chip 之后，chip 文案、入口显隐与弹层的域摘要都要外壳重算，而四个域是**独立 IIFE**（构建期文本拼接，共享层传不过去）——它们拿到的同一个 `ctx` 是唯一现成的共享对象。宿主一旦冻结 `ctx`、换成按插件隔离的实例，或改成不可扩展的代理，这条通道就静默失效：`ctx.__spacePack` 是 `undefined`，可选链把它跳过，表现是「关了开关/切了 pack 后 chip 还是旧的」，要刷新或切会话才恢复，两边都不报错
- 判据：`test/shell.test.js` 断言 `apply` 之后 `ctx.__spacePack.refreshChip` 是函数、且调用不抛（通道被吞时那条会红），以及同一会话内 `refreshChip()` 后 chip 从默认→强调→四域全关隐藏随快照更新。真实宿主里还要手工验一次：改一次开关或绑定，chip 立刻变化
- 退役：宿主提供 client 插件间的通信（事件总线、共享状态容器），或允许同一 entry 的多个模块互相注入服务之后，改用它并删除本条

## fragile

### mcp-server-name-pattern

- 包：`@deepseek-ai/dsh-mcp-client`
- 依赖面：`serverName` 的约束 `SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/`（本地逐字复刻在 `packages/dsh-space-pack/src/domains/mcp/official.ts` 的 `SERVER_NAME_PATTERN`，用于面板入参校验）
- 起始版本：0.2.2-rc.1（复刻）；0.3.0-rc.2 起入口不再导出该常量
- 为什么：宿主对 `serverName` 的约束，超出即无法挂载；常量已不在入口，只能按上游源码比对
- 判据：比对 `dsh-mcp-client/src/config.ts` 的 `SERVER_NAME_PATTERN` 字符集与长度
- 退役：上游提供公开名校验入口后，改用入口并删除本条

### tools-getall-root-scope

- 包：`@deepseek-ai/dsh-tools`
- 依赖面：`tools.getAll(scope?)` 只列所选根注册表的可见条目：native 根列全表，PTC 根只有 `run_code`，无公开 API 列 PTC 绑定；`restrict({ deny })` 接受尚无来源提供的名字（0.3.0-rc.2 起不校验未知名）且只隐藏继承工具；`guard(fn)` 在调用作用域注册执行前拒绝，返回精确 disposer，覆盖自身作用域工具
- 位置：`packages/dsh-space-pack/src/domains/mcp/hooks.ts`（`inheritedToolNames` / `denyNamesFor`）、`src/domains/plugin/hooks.ts`、`src/domains/plugin/routes.ts`
- 起始版本：0.3.0-rc.2
- 为什么：两域的遮蔽都不再依赖带 scope 的 `getAll(agent)` 列工具名（见 [ADR-0041](./adr/0041-plugin-shield-cold-catalog-and-ptc-root.md)）：插件域在 PTC 根下按完整目录里停用包的声明名/唯一候选名直接 deny（2026-12-15 实测 ptc 会话停用 `dsh-tool-jobs` 后 `run_code` 的 `tools` 不再含 `job_*`）；MCP 域用不带 scope 的 `getAll()` 列继承层里实际存在的 `mcp__*` 名字，只对真实存在的名字发 `restrict({ deny })`；同名资源工具也按该表遮。已加载到 agent 自身 scope 的工具不在此表，由 `tools.guard` 实时拒绝。带 scope 的视图在 PTC 根只返回 `run_code`、在 native 根会被自己的限制清空，都不能用来算 deny。
- 判据：确认 `dsh-tools` 的 `get(name, scope?)` / `getAll(scope?)` 仍公开且返回 ToolDefinition；确认 PTC 根下 `getAll(agent)` 只有 `run_code`、`getAll()`（unscoped）仍列全局层工具；确认 `restrict({ deny })` 仍接受目录里声明、当前不可见的名字，`guard(fn)` 仍返回 disposer 且拒绝自身作用域同名工具；跑 `test/domains/plugin/hooks.test.js` 的 PTC、自身作用域工具与 guard 失败用例及 `test/domains/mcp/hooks.test.js` 的遮蔽用例
- 退役：上游提供列出全部作用域工具（含 PTC 绑定）的公开 API 后，改用该 API 并删除本条


### agent-created-serial-dispatch

- 包：`@deepseek-ai/dsh-agent`（派发）/ `@deepseek-ai/dsh-agent-loop`（发布时机）
- 依赖面：`agent/created` 是 **serial** 派发，监听器被逐个 `await`；任一监听器抛错会让**会话创建失败**
- 位置：`packages/dsh-space-pack/src/domains/mcp/hooks.ts`（`onCreated`）、`packages/dsh-space-pack/src/domains/skill/hooks.ts:414`、`packages/dsh-space-pack/src/domains/plugin/hooks.ts:19`
- 起始版本：0.2.2-rc.5（本机实测）
- 为什么：三个包的 `onCreated` 都挂在会话创建路径上。派发语义从 serial 改成 parallel 不会让任何测试变红，只会让「降级」变成「偶发创建失败」。详见 `packages/dsh-space-pack/docs/mcp/host-pitfalls.md` 与 `packages/dsh-space-pack/docs/skill/host-pitfalls.md` 的对应节。
- 判据：确认 `dsh-agent` 的派发实现仍逐个 `await` 监听器，且失败会冒泡到 `agents.create`；grep 宿主的 `serial(` 与 `"agent/created"` 调用点。
- 退役：宿主公开「创建期监听器失败只记录、不影响创建」的契约后，本条删除。

### prompt-section-scope-precedence

- 包：`@deepseek-ai/dsh-system-prompt`
- 依赖面：`systemPrompt.section(spec)` 按作用域层取用：0.3.0-rc.2 起**同层同名不再抛错，后注册胜出**，渲染取最近作用域优先；空文本的段在渲染阶段仍被丢弃；`replacement` 省略时宿主自动生成「上一版不再适用」的通知
- 位置：`packages/dsh-space-pack/src/domains/mcp/hooks.ts`（名册段）、`packages/dsh-space-pack/src/domains/model/hooks.ts`（委派段与团队段）
- 起始版本：0.2.2-rc.5（0.3.0-rc.2 改为后注册胜出）
- 为什么：MCP 域现在在 agent 作用域注册与官方同名（`mcp-resource-servers`）的段，靠「最近作用域胜出」顶掉 root 的资源名册段；无可见服务器时返回空文本，依赖渲染阶段丢弃空段，从而不列出任何资源服务器。model 域仍用自有命名段 `model-pack.*`，无同名冲突。若上游改回同层同名抛错、改优先级方向或让空文本也渲染，资源名册遮蔽就失效或露出空段。详见 `packages/dsh-space-pack/docs/mcp/host-pitfalls.md`。
- 判据：确认宿主对同层同名不再抛错、后注册胜出；确认渲染作用域优先级；确认 `renderPrompt` 仍跳过 `text.length === 0` 的段；确认 agent 作用域的同名段能顶掉官方 root 段，且空文本的同名段不会回退显示 root 文本；model 的 `model-pack.*` 仍不与上游同名。
- 退役：宿主提供「按 agent 过滤段」的公开能力后，本条与遮蔽段机制一并删除。

### mcp-manager-service-shape

- 包：`@deepseek-ai/dsh-mcp-manager`
- 依赖面：Host 服务 `ctx.mcpManager` 的 `list()` 返回 `{ name, configured, status, authorization? }`，`restart(name)` 重建实例；`ctx.get('mcpManager')` 为可选探测（未挂载返回空），不把官方包加入编译依赖
- 位置：`packages/dsh-space-pack/src/domains/mcp/official.ts`（`managerOf` / `readOfficial` / `restartServer`）
- 起始版本：0.3.0-rc.2（改为接官方 manager 后新增）
- 为什么：面板的服务器名册、可编辑判断与状态全部来自该视图。服务名、方法签名或视图字段改名会表现为面板不可用或把所有条目当成未知；本地是鸭子类型调用，编译器不会提醒
- 判据：比对 `dsh-mcp-manager/src/index.ts` 的 `list()`/`restart()` 与 `src/types.ts` 的 `McpManagedServerView`；跑 `test/domains/mcp/official.test.js` 的四类行用例
- 退役：把 `@deepseek-ai/dsh-mcp-manager` 加进依赖并直接用其公开类型/服务契约后，删除本条（仍保留运行时行为测试）

### mcp-settings-servers-shape

- 包：`@deepseek-ai/dsh-mcp-manager`、`@deepseek-ai/dsh-settings`、`@deepseek-ai/dsh-credentials-local`
- 依赖面：官方 `config.servers` 是 `mcp-manager` entry 的 volatile 字段；经 Host `ctx.settings.describe()` 发现命名空间（默认 id `mcp-manager`），用 `ctx.settings.mutate(ns, [{op:'set'|'unset', path:['servers', name,...]}], expectedRevision)` 写入；条目字段含 `transport/command/args/env/cwd/url/headers/enabled/toolLoading` 等；迁移脚本（`scripts/migrate-mcp-to-official.mjs` 处理 `env`/`headers`，`scripts/migrate-mcp-url-secrets.mjs` 补迁 URL query 敏感参数）直接写 `.credentials.yaml` 的 `refs`。官方 `mcp-manager` 对 `mcp-client` 开启 `expandTemplates: true`，`url`/`env`/`headers`/`command`/`args`/`cwd` 字符串中的 `${credential:REF}` 按 `refs` 值逐字替换；补迁的 URL 引用名为 `MCP_<SERVER>_URL_<PARAM>`，存储原始 URL 编码文本，不做 decode/re-encode，使展开后 URL 与原值逐字相同。面板保存时本地自动把 URL 敏感 query/userinfo/路径段、env/headers 的敏感名称或像密钥的值、stdio args 敏感参数与像密钥的路径段改写成 `${credential:REF}` 并写入官方凭据存储（见下一条 `mcp-credentials-service-shape`）；普通值（`MODE=fast`、`X-Trace=trace-1`）保留明文。官方设置页直接写 `cordis.patch.yml` 时不经过面板，不会自动改写
- 位置：`packages/dsh-space-pack/src/domains/mcp/official.ts`（`findNamespace` / `saveServer` / `patchServer` / `removeServer`）、`scripts/migrate-mcp-to-official.mjs`、`scripts/migrate-mcp-url-secrets.mjs`
- 起始版本：0.3.0-rc.2（改为经 Settings 写官方配置后新增）
- 为什么：官方 manager 不提供写配置方法，配置写入只能借 Settings 的路径写与修订检查。命名空间 id、`volatile` 标记、`servers` 形状或凭据文件结构变化会让保存/迁移被拒或写错位置
- 判据：确认 `mcp-manager/src/entry.ts` 的 `ServerEntrySchema` 字段与 `index.ts` 的 `Config.servers` 仍为 volatile；确认 `dsh-settings` 的 `describe/mutate` 签名与 `SettingsConflictError` 不变；确认本机安装里 mcp-manager 的 entry id（bundle 默认为 `mcp-manager`）；确认 `dsh-mcp-manager` 传给 `mcp-client` 的 `expandTemplates` 仍为 `true` 且 `mcp-client` 仍把 `url` 纳入模板字段、`TOKEN` 语法为 `${credential:[A-Za-z_][A-Za-z0-9_]*}`，`dsh-credentials-local` 仍只接受非空字符串 `refs` 且 POSIX 下要求 owner-only；跑 `official.test.js`（含自动凭据改写与回滚用例）、`migrate.test.js`、`migrate-url-secrets.test.js` 与隔离 e2e 的保存用例
- 退役：官方 manager 提供直接写服务器配置的公开 API 后，改走该 API 并删除 Settings 依赖条目；迁移完成后迁移脚本与对应条目一并删除

### mcp-credentials-service-shape

- 包：`@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-credentials-local`
- 依赖面：Host 可选服务 `ctx.get('credentials')`（`CredentialProvider`）：`resolve(ref)` 返回 `{ value, source } | undefined`（store 优先、环境回退）、`describe(ref)` 返回 `{ configured, source?, writable?, masked? }`（`source: 'file'` 表示存在 provider 管理的可写值）、`set(ref, value)` 写入 `.credentials.yaml` 的 `refs` 并拒绝空字符串、`unset(ref)` 移除托管值恢复环境回退；ref 名须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`。本地提供者负责文件锁与热重载
- 位置：`packages/dsh-space-pack/src/domains/mcp/official.ts`（`credentialsOf`、`CredentialPlanner`、`looksLikeSecretValue`、`convertUrlToTemplates`、`convertArgsToTemplates`、`sweepManagedCredentials`、`saveServer` 的写入/回滚与 `removeServer` 的回收）；受管归属存 `state/space-pack/mcp/managed-credentials.json`；`dsh-space-pack` 未把 `@deepseek-ai/dsh-credentials` 列为依赖，使用鸭子类型调用
- 起始版本：0.3.0-rc.2（面板保存自动把明文 key/token 写入凭据存储后新增）
- 为什么：UI 保存服务器定义时明文自动写进 `refs` 并把官方配置改成模板；移除字段/改参数名/删服务器后又要 `unset` 不再引用的受管引用。服务名、方法签名、`source` 取值或 ref 语法变化会导致自动写入失败、冲突换名失效、失败回滚把原本来自环境的引用误写进 store（或该删未删），或回收误删仍被引用的凭据；凭据服务缺失时含明文的保存会显式报错
- 判据：比对 `dsh-credentials/src/index.ts` 的 `CredentialProvider` 抽象方法签名与 `REF_PATTERN`；比对 `dsh-credentials-local` 的 `describe` 中 `'file'`/`'env'` 来源；确认 `ctx.get('credentials')` 在 web profile 可用、`set`/`unset` 后 `.credentials.yaml` 的 `refs` 即刻更新且 `resolve` 能读到；跑 `test/domains/mcp/official.test.js`（fake credentials：新增/复用/轮换/冲突/回滚/服务缺失/字段移除与删除服务器回收/仍被其它配置引用时保留）与隔离 e2e 的自动写入与删除回收用例（真实凭据服务，核对 `.credentials.yaml` 与 profile patch 无明文）
- 退役：上游提供「保存服务器配置时声明并托管凭据」的公开 API 后，改走该 API，删除 `CredentialPlanner` 及本条（保留行为测试）

### skills-register-cache-invalidation

- 包：`@deepseek-ai/dsh-skill`
- 依赖面：`skills.register()` 会让 `skills.get()` 的缓存失效；同层同名 **first-wins**，后来者只告警并得到 no-op disposer
- 位置：`packages/dsh-space-pack/src/domains/skill/hooks.ts`（`registerShadows` 与 `verifyShadows`）
- 起始版本：0.2.2-rc.5（本机实测）
- 为什么：遮蔽副本的每条路径都建立在「注册即生效、读回要重查」上；若宿主改成缓存不失效，`verifyShadows` 的复验会读到旧值，「关不掉」变成静默失败。first-wins 决定「必须先释放旧副本再注册新的」这一顺序。详见 `packages/dsh-space-pack/docs/skill/host-pitfalls.md`。
- 判据：确认 `register` 之后 `get`/`snapshot` 能读到新注册的那一份；确认同层重名返回的 disposer 是 no-op 且有 warning。
- 退役：宿主提供带版本号的注册/读取契约后，本条删除。

### agents-service-not-ready-at-apply

- 包：`@deepseek-ai/dsh-agent`
- 依赖面：`ctx.get('agents')` 不要求 inject，在插件 `apply` 阶段服务未就绪时返回 `undefined`（不抛错），必须用 `ctx.inject(['agents'], …)` 等就绪回调
- 位置：四个域的 `index.ts`（`context.inject(['agents'], …)` 里挂 `bootstrap`）与各域 `hooks.ts` 的 `bootstrap`
- 起始版本：0.2.2-rc.5（本机实测）
- 为什么：恢复的会话不会再收到 `agent/created`，补施加只能靠 `agents.list()`。同步 `get` 拿到 `undefined` 时若直接 `return`，补施加整段静默跳过——插件装上了但老会话没有工具。详见 `packages/dsh-space-pack/docs/mcp/host-pitfalls.md` 的「`ctx.get('agents')` 在 apply 时可能未就绪」。
- 判据：确认 `ctx.inject` 的回调在服务就绪后才跑；确认 `agents.list()` 能枚举当前全部活跃 agent。四域各有一条装配层用例钉住「`apply` 期不枚举、`inject` 回调触发后才枚举」（`test/domains/{skill,model}/…`；mcp 由 hooks 的 `bootstrap` 用例覆盖）。
- 退役：宿主保证 `apply` 阶段所有声明依赖的服务已就绪后，本条删除。
- 备注（2026-12-12）：此前只有 mcp 用 `inject` 形态，skill / model / plugin 在 `apply` 期直接调 `bootstrap()`。那一步实际上空跑（`get` 拿到 `undefined`），而三处注释都写着「重载后补一次施加」——承诺没有兑现，也没有第二次机会。现已统一成 mcp 的形态；三域原先静默的降级分支（服务在册却没有 `list()`、枚举抛错）也各补了一条 warn。


### tui-command-trees

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：`ctx.get('tuiCommandTrees')` 上的 `register({ root, children })`，返回 disposer；`children(canonicalPath)` 返回 `{ name, description }` 节点数组。
  1. `root` 必须与命令注册名逐字相同，且匹配 `^[a-z][a-z0-9_-]*$`；重复注册抛错。
  2. `children` 是**同步**调用，读盘来不及——候选只能来自本地缓存，缓存空了补全就消失（不影响执行）。
  2.2 **`children` 每个渲染帧都会被调**（`PromptInput.js` 里草稿以 `/` 开头时在组件体内重算候选，`command-completions.js:199` → `childrenFor`，无前端缓存；2026-12-11 源码取证）。所以 `children` 里**不准读盘、不准写日志**——同步 `appendFileSync` 一次都不行，它按帧节奏跑。缓存怎么更新见 [ADR-0031](./adr/0031-completion-cache-patched-on-bind.md)。
  2.1 子项候选还要过 `isArgumentCompletionToken`（`commands.js`）：只接受 `[a-z0-9_.:@/-]`，其余字符的候选被它**静默丢掉**。所以本地把非法字符换成 `_` 再给候选，命令解析按别名兜底（`completionName` / `matchChoice`）。
  3. 注册走 `requirePluginCaller` + `activationFiber`，但校验的是 service 自己的 ctx，第三方插件在激活期调用能通过。2026-12-06 在真实 profile 实测：拿到 service、register、两层 `children`、`dispose` 后返回空，全部正常。
  3.1 **取服务要试两条路，不能只信 `ctx.get`**。2026-12-08 在 dsh-tui 0.20.2 实测（插件加载顺序排在 dsh-tui bundle 之后）：`apply` 期 `ctx.get('tuiCommandTrees')` 返回 `undefined`；挂 `inject(['tuiCommandTrees'])` 之后，回调里 `ctx.get('tuiCommandTrees')` 返回的壳**没有 `register` 方法**，而同一回调拿到的 ctx 上 `ctx.tuiCommandTrees` 属性访问是真服务，`register` 成功、Tab 出候选。所以 `packages/dsh-session-cleanup/src/tree.ts` 先当场试一次，取不到就挂 inject 兜底，每条来源都试「属性访问」与 `get()` 两种形态，结果写进 `/session-cleanup status` 输出末行。
- 位置：`packages/dsh-space-pack/src/core/bindCommand.ts`（`registerCommandTrees`）、`packages/dsh-session-cleanup/src/tree.ts`（带 inject 兜底与双路取值）
- 起始版本：0.20.2
- 为什么：DSH 官方的命令注册表只有 `name` / `description` / `input.hint`，没有参数枚举或子命令。`/sp <域> <pack>` 要能 Tab 出 pack 名，只能借 TUI 这个非官方服务；它一变，表现是补全消失而不是报错，最难发现。
- 判据：从实际运行的 `dsh-tui` 引擎读 `lib/types/dsh-adapter/command-trees.d.ts` 的 `TuiCommandTreeProvider`（`root` / `children` / `descriptions`）与 `CommandCompletionNode`（`name` / `description` / `aliases` / `example`）字段集；在 `lib/bundle` 中按源码注释 `// src/dsh-adapter/command-trees.ts` 定位运行时（0.21.3 为 `lib/bundle/chunks/chunk-LSKCKH64.js`；引擎包不再有独立的 `lib/dsh-adapter/command-trees.js`），确认 `register` 仍校验 root 正则、`children` 仍同步返回数组；跑 `node --test test/core/bindCommand.test.js` 的「补全树」三条
- 上游在哪查：npm `@deepseek-harness-tui/dsh-tui` 的 dist-tag，与 `api.github.com/repos/ccch1mneyyy/dsh-TUI/releases`；形状以装机文件为准
- 退役：DSH 官方命令注册表提供参数枚举或子命令机制（ADR-0022 的「何时重新考虑」同一条），或 TUI 把 `tuiCommandTrees` 写成对外稳定契约

### tui-session-switched

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：cordis 事件 `tui/session-switched`，载荷 `{ kind: 'new' | 'resume' | 'rewind' | 'fork', sessionId, previousSessionId? }`，声明在 `lib/types/dsh-adapter/extension-events.d.ts` 的 `declare module '@deepseek-ai/cordis'` 的 `Events` 里；它是「live session 已替换」的 fire-and-forget 通知，监听器抛错只被记录、不外传。`resume` 也在内，切回已 park 的会话同样触发。
- 位置：`packages/dsh-space-pack/src/core/bindCommand.ts`（`sessionSwitched`：用 `agents.get(sessionId)` 的 `header.cwd` 校准补全树的工作区）
- 起始版本：0.20.2
- 为什么：`agents.list()` 是 registration order（`dsh-agent` 的 `store` 是 `Map`），`list()[0]` 是最早创建、还活着的会话，不是前台会话；`agents` 服务也没有 `active()` / `current()`。多工作区并行时靠下标猜工作区，会安静地显示别的工作区的「当前值」。这是唯一准确的「前台换了」信号。
- 判据：从实际运行的 `dsh-tui` 引擎的 `lib/types/dsh-adapter/extension-events.d.ts` 确认 `Events` 里仍有 `'tui/session-switched'(event: TuiSessionSwitchedEvent): void | Promise<void>`，且 `TuiSessionSwitchedEvent` 仍含 `sessionId`；在 TUI 里切换一次工作区/会话，确认 `$DSH_HOME/state/space-pack/logs/bind-command.log` 里的 `trees refresh cwd=` 跟着变
- 上游在哪查：npm `@deepseek-harness-tui/dsh-tui` 的 dist-tag，与 `api.github.com/repos/ccch1mneyyy/dsh-TUI/releases`；形状以装机文件为准
- 退役：宿主提供「当前前台会话」的查询服务（`agents` 上可现取，而不是事件）——那时本条删除，改为每次检索现取
- 备注（2026-12-11）：**未做运行期打点验证**。类型与 client 侧派发代码都在，但没在真实 TUI 里确认过一次切换会派发。不派发时退回「只靠 `/sp` 校准」：功能仍成立，只是切到新工作区后要先执行一次命令。同日的实测：删掉 `agent/created` 监听、只留本事件时，重启后第一次 `/sp` 的候选为空（`apply` 与 `inject(['agents'])` 回调跑的时候还没有会话，首个会话也不是一次「切换」）。所以 `agent/created` 仍留着，只做冷启动填充——见 `bindCommand.ts` 的 `agentCreated`。

### tui-status-field-ownership

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：`tuiStatus.setField` 只在**调用 activation 自己的上下文**里被接受。宿主走 `requirePluginCaller` → `assertLiveContext` 检查 `AsyncLocalStorage` 里的 activation token；会话事件派发期间栈上是**事件源**的 token，插件监听器里的写入被判 `stale activation`——不抛错，只在宿主 logger 留一行 warn 并返回空 disposer。落笔因此只能在插件上下文里做（`ctx.effect` 里创建的定时器、取数的异步续体）
- 位置：`packages/dsh-tui-opencode-usage/src/index.ts`（`dirty` / `write` / `FLUSH_MS`；决定见 [ADR 0038](./adr/0038-footer-write-from-plugin-context.md)）
- 起始版本：0.20.2
- 为什么：这依赖的是宿主的实现细节，不是契约文档里的承诺。表现是"底栏要等下一次轮询才出现"，而插件自己的日志显示 `render visible=true` 已发出——同一份代码从定时器里调用就成功、从事件回调里调用就被拒，最容易误判成"投影没就绪"
- 判据：`OPENCODE_USAGE_DEBUG=<文件>` 复现"切到新工作区"，看日志里的 `write text=… landed=true`，并比对 `~/.dsh-tui/effect-ledger.jsonl` 是否出现对应的 `status-field` 记录；两处不一致即为被拒（`landed=false`）
- 退役：宿主文档化"任何上下文都能写"，或提供不检查 activation 上下文的写入面；那时删掉标脏与落笔定时器，直接写

### tui-status-setfield-budget

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：三样东西。
  1. **方法签名**（`status.d.ts:213`）：`setField(key: string, text: string | number | boolean | undefined, options?: TuiStatusFieldOptions, identity?: Context): () => void`。`text` 传 `undefined` 或空文本是清除，`identity` 省略记 `undeclared`，返回值是按 token 判定的 disposer（本插件不用它，清除走 effect 清理）。参数增删是 `TypeError`。
  2. **`TuiStatusFieldOptions` 的字段名**：本插件传 `slot` / `tone` / `maxCells` / `detail`；宿主另有 `minColumns` / `onClick`。这个对象是可选参数，**字段改名或写错不会报错**，宿主按默认值渲染——静默失准。
  3. **六个上限常量**（0.21.3 实际引擎 `lib/bundle/chunks/chunk-3XVJI2A4.js:1021-1030`，源码注释 `// src/dsh-adapter/status.ts`；旧布局的独立 `status.js` 已不在引擎包内）：`TEXT_CELLS 200` / `MAX_FIELDS 6` / `MAX_FIELDS_PER_OWNER 2` / `FIELD_CELLS_DEFAULT 16` / `FIELD_CELLS_MAX 32` / `FIELD_DETAIL_CELLS 160`。超字段数（6 或每插件 2）是**整次调用被拒**，只留一行 warn；`maxCells` 超 32 被 `Math.min` 夹到 32；文本与 `detail` 超限被截断。另外宿主在**相邻插件字段之间硬插 ` · `**（`FieldLine`，不可配置），所以本插件只用一个字段把整串拼好。
- 位置：`packages/dsh-tui-opencode-usage/src/index.ts`（`write`、effect 清理、`FIELD_CELLS`、`inject`）、`packages/dsh-session-cleanup/src/status-field.ts`（运行时 inject + 双路取值）
- 起始版本：0.20.2
- 为什么：整个底栏只有这一个外部依赖，而它是最安静的一类——上限被拒只留一行 warn，签名一变整个 TUI 起不来
- 判据：从实际运行的 `dsh-tui` 引擎读 `lib/types/dsh-adapter/status.d.ts` 的 `TuiStatusRuntime.setField` 签名与 `TuiStatusFieldOptions` 字段集；从 `lib/bundle` 中 `// src/dsh-adapter/status.ts` 代码块（0.21.3 为 `lib/bundle/chunks/chunk-3XVJI2A4.js:1021-1030`）确认 `TEXT_CELLS === 200`、`MAX_FIELDS === 6`、`MAX_FIELDS_PER_OWNER === 2`、`FIELD_CELLS_DEFAULT === 16`、`FIELD_CELLS_MAX === 32`、`FIELD_DETAIL_CELLS === 160`；复跑 `DSH_TUI_HOME=<dsh-tui> node --test test/admission.test.js`（未设 `DSH_TUI_HOME` 时整条 skip，看到 skip 不等于通过）
- 上游在哪查：npm `@deepseek-harness-tui/dsh-tui` 的 dist-tag，与 `api.github.com/repos/ccch1mneyyy/dsh-TUI/releases`；两者都只作「有新版本」的信号，形状仍以装机文件为准
- 退役：宿主提供"同一激活多段字段"或段内着色的公开面，本插件不再需要拆两段时删除
- 备注（2026-12-08）：**取服务要试两条路**。只把 `tuiStatus` 写进 `export const inject` 再 `ctx.tuiStatus.setField(...)` 的做法依赖「插件与 TUI 服务在同一棵树且依赖已声明」；用运行时 `ctx.inject(['tuiStatus'], cb)` 的场景下，`ctx.get('tuiStatus')` 可能只给一个没有 `setField` 的壳，而 `cb` 参数上的 `ctx.tuiStatus` 属性访问才是本体。`packages/dsh-attachment-cleanup` 先试属性访问、再试 `get()`，两条都失败也不抛，把原因交给 `/session-cleanup status` 输出的末行。

### attachment-cleanup-client-overlay

- 包：`@deepseek-ai/dsh-client-ui-layout`（提供 `slots`）+ 宿主 client boot（`window.__ModuleLoader__`）
- 依赖面：三样。
  1. 槽名 `shell.overlay` 与注册签名 `ctx.slots.inject(name, () => ctx.slots.register({ name, id, order }, Component))`（`dsh-space-pack/client/client.js` 同形）。
  2. manifest 的 `dsh.client.inject` 包名清单：漏一个，对应的 `ctx.slots` 就是 `undefined`（`inject` 决定服务在不在 `ctx` 上）。
  3. 只有声明了 `dsh.client` 的包才会被编进 `__DSH_BOOT__`。
- 位置：`packages/dsh-session-cleanup/client/panel.js`、`packages/dsh-session-cleanup/package.json`（`dsh.client`）
- 起始版本：0.2.2-rc.5
- 为什么：宿主**没有** UI 通知服务（全量服务名里无 notify / notification / toast / banner / hint），GUI 提醒只能自己画一个 overlay。槽名或注册签名一变，表现是「提醒永远不出现」——不报错、不打日志，最难发现。
- 判据：`node --test test/client.test.js` 的槽位契约三条；`node scripts/e2e-cleanup.mjs` 断言包名进了 boot 图的 HTML；从装机 `dsh-client-ui-layout` 读槽名清单确认 `shell.overlay` 仍在
- 上游在哪查：npm `@deepseek-ai/dsh-client-ui-layout` 的 dist-tag；形状以装机文件为准
- 退役：宿主提供通用的 UI 通知/浮层 API，本插件不再自己注册槽位

### attachment-cleanup-boot-hook

- 包：`@deepseek-ai/cordis-plugin-loader`
- 依赖面：`ctx.loader.await(): Promise<void>`。「启动完成后跑一次」只有这一个入口：宿主没有 `ready` / `app/boot` / `before-ready` 事件，唯一应用级事件 `app-boot/config-reload` 只在配置重载时触发。官方先例 `dsh-settings/src/index.ts:235`。
- 位置：`packages/dsh-session-cleanup/src/index.ts`（`context.inject(['loader'], ...)` 里 `await loader.await()` 后延时 3 秒刷底栏）
- 起始版本：0.2.2-rc.5
- 为什么：本仓库此前没有 `loader.await` 先例。它一变，底栏字段就停在不刷新——静默，且只在 TUI 里看得出。
- 判据：确认 `cordis-plugin-loader` 的 `Tree.await` 仍导出且返回 Promise；`node --test packages/dsh-session-cleanup/test/index.test.js` 在假 ctx 缺 `loader` 时仍不抛（降级路径）
- 上游在哪查：npm `@deepseek-ai/cordis-plugin-loader` 的 dist-tag 与类型文件
- 退役：宿主提供启动完成事件或生命周期钩子

### connection-fetch-register-shape

- 包：`@deepseek-ai/dsh-client-connection`（提供 `connection` 服务；0.3.0-rc.2 之前一度被写作 `dsh-connection`，该包不存在）
- 依赖面：`ctx.get('connection').fetch.register({ path, methods, requestBody: 'buffered', fetch })`，返回 disposer（0.3.0-rc.2 为 `() => Promise<void>`）；**HTTP 状态恒为 200**，结论在 `{ ok, value }` / `{ ok, error }` 信封里（非 2xx 会让客户端丢掉 body）。`ctx.get(name, strict=true)` 不要求 inject，未提供或提供 fiber 非 ACTIVE 时返回 `undefined`、不抛错；抛错发生在 `ctx.<name>` 属性访问而 inject 依赖未就绪时。
- 位置：`packages/dsh-session-cleanup/src/routes.ts`、`packages/dsh-space-pack/src/core/routes.ts`
- 起始版本：0.2.2-rc.5
- 为什么：GUI 提醒的**唯一记账点**是这条路由；它一变，toast 不出现而命令与底栏都正常，症状看起来像客户端的问题。
- 判据：`node scripts/e2e-session-cleanup.mjs` 断言 `POST /api/session-cleanup/reminder` 返回 200、`ok: true`、同日第二次 `show: null`、`state.json` 落在 `$DSH_HOME/dsh-cleanup`
- 上游在哪查：npm `@deepseek-ai/dsh-client-connection` 的 dist-tag；形状以 `dsh-client-connection/lib/types` 为准
- 退役：宿主导出路由注册的公开类型，本插件改为 import 类型约束

### tui-session-projection-model-selection

- 包：`@deepseek-ai/dsh-session-projection` / `@deepseek-ai/dsh-agent` / `@deepseek-ai/dsh-session`（**不含 dsh-tui**：`sessionProjections` 是官方服务，在 `dsh-session-projection/src/index.ts:32` 声明）
- 依赖面：用 `ctx.sessionProjections.getProjections(session, ['modelSelection']).values` 与 `onChanged` 读 **wire view** `{ lastUsed, next }`（内部 state 是 `{ lastUsed, pending }`；`snapshot` 已弃用）；**投影优先，Agent 的 `model.current()` 只兜底**（见 [ADR 0032](./adr/0032-model-selection-projection-first.md)）；**不用**默认模型，读不到就不显示；当前会话靠 `ctx.sessions.list()` 的进入顺序与 `~/.dsh-tui/session-mounts.json` 认定；子代理用 `session.header.parentSession` 区分
- 位置：`packages/dsh-tui-opencode-usage/src/index.ts`（`fromProjection` / `fromAgents` / `syncSession`）、`packages/dsh-tui-opencode-usage/src/mounts.ts`
- 起始版本：0.2.2-rc.5
- 为什么：`dsh-tui` 的 16 个 `ctx.tui*` 里没有模型服务，插件只能借 DSH 核心的投影与 Agent 路由。投影一旦不再随切换更新，就会退化成 Agent 兜底，而 Agent 的 live 路由在切 provider 后可能滞后——表现是"切到 opencode-go 后底栏一直空白"，不报错；`OPENCODE_USAGE_DEBUG=<文件>` 是唯一探针
- 判据：确认 `dsh-agent` 的 `modelSelection` 投影 **wire view** 仍为 `{ lastUsed, next }`（内部 state 为 `{ lastUsed, pending }`；读取走 `getProjections(...).values`，不是内部 `stateOf`），且切换模型会写 `model/selection` 事件；`dsh-agent` 的 Agent 仍暴露 `model.current()`；`dsh-session` 的 `list()` 仍返回进入顺序（0.3.0-rc.2 起 `sessions` 服务由 `dsh-session-store` 提供）
- 退役：`dsh-tui` 公开"当前会话的模型"读取面后，改用它并删除本条

### opencode-go-usage-endpoint

- 包：外部（`opencode.ai`，非 `@deepseek-ai/*`）
- 依赖面：`GET /inference/go/v1/usage` 返回 `{ usage: { rolling, weekly, monthly } }`，每项 `{ percent: 0-100, resetsAt, status }`；`GET /inference/go/v1/models` 的 `cost.multipliers[].when` 决定峰谷档
- 位置：`packages/dsh-tui-opencode-usage/src/index.ts:34`、`:35`；解析在 `packages/dsh-tui-opencode-usage/src/usage.ts` 与 `packages/dsh-tui-opencode-usage/src/peak.ts`
- 起始版本：2026-12-04 实测（`percent` 为整数，rolling/weekly/monthly 各一）
- 为什么：订阅服务的私有接口，没有任何兼容承诺。窗口改名、`percent` 改成小数或字符串、`multipliers` 换形状，表现都是"字段消失"或"峰谷档恒为 off"——不报错
- 判据：`node .tmp/opencode-usage/probe-usage.mjs` 看三个窗口仍带 `percent/status/resetsAt`；`curl https://opencode.ai/inference/go/v1/models` 看 `cost.multipliers` 仍在
- 退役：opencode 发布带版本的公开用量 API 后，改为按该 API 实现并删除本条

### web-gui-open-services

- 包：`@deepseek-ai/dsh-host-webserver` + `@deepseek-ai/dsh-web-app` + `@deepseek-ai/dsh-host-authentication-token`
- 依赖面：`ctx.webServer.getOrigin()`、`ctx.webApp.getAdvertisedUrl()`、`ctx.emit(server, 'webserver/entry-url', base, entries)`（认证插件贡献带 token 的入口 URL）；旧宿主回退 `connection.authenticatedUrl(base)`（0.3.0-rc.2 已删）
- 位置：`packages/dsh-tui-web-gate/src/index.ts`（`resolveTarget`）
- 起始版本：0.2.2-rc.5（0.3.0-rc.2 改走 `webserver/entry-url`）
- 为什么：`/open-web` 的整个价值就是「现取端口 + 现拼 token」。插件用 `ctx.get()` 结构式取服务、没有 import 宿主类型，所以任一方法改名或改签名都不会编译报错，只会让命令返回「拼登录 URL 失败」或「没启用 web 服务」——一句看不出根因的中文。
- 判据：`packages/dsh-tui-web-gate/test/open-web.test.js` 断言 entry-url 带 `?token=`、advertised URL 作 base、无贡献回退裸地址；同时 grep 宿主 `dsh-host-webserver/src/index.ts` 的 `getOrigin`、`dsh-web-app/src/index.ts` 的 `getAdvertisedUrl`、`dsh-host-authentication-token/src/index.ts` 的 `webserver/entry-url` 仍在
- 退役：上游提供「打开本进程 Web GUI」的公开命令或服务端点后，改为调用它并删除本条

### tern-ctl-browser-open

- 包：外部（Tern，`docs.stencil.so/tern`，非 `@deepseek-ai/*`）
- 依赖面：`TERM_PROGRAM=tern` 判定宿主；`tern ctl browser open <URL>` 在 pane 内免端点、由 daemon 转给「显示该 pane 的窗口」，答复一行 JSON `{"ok":true}` / `{"ok":false,"error":"…"}`。转发目标是 daemon 挑的（焦点窗口显示该会话时优先，否则最近连接的），`ctl` 没有窗口参数，`--control` 端点只监听 `127.0.0.1`，所以插件侧无法指定窗口
- 位置：`packages/dsh-tui-web-gate/src/index.ts`（`inTern`、`browserBlockCommand`、`parseBlockReply`）
- 起始版本：Tern 0.9.x（2026-12 文档）
- 为什么：`tern ctl` 与 `browser` 命令族是控制端点，面向脚本与自动化，无兼容承诺。改名或改答复形状不会报错，只会让 `/open-web` 静默退回系统浏览器——用户看到的是"Tern 里没打开"，看不出是上游变了
- 判据：比对 [browser 脚本命令页](https://docs.stencil.so/tern/scripts/browser.html) 仍有 `browser open`，[handshake 页](https://docs.stencil.so/tern/protocol/handshake.html) 仍写 `TERM_PROGRAM=tern`；`packages/dsh-tui-web-gate/test/open-web.test.js` 断言 argv 与答复解析
- 退役：Tern 给出「在 pane 内开浏览器块」的正式程序接口（协议、SDK 或 CLI 的稳定命令）后，改用它并删除本条

### dsh-tui-peer-freeze

- 包：`@deepseek-harness-tui/dsh-tui` → `@deepseek-ai/dsh-agent` 等 40+ 个
- 依赖面：`peerDependencies` 把每个 `@deepseek-ai/*` **逐个列举成精确版本**（形如 `^0.1.0-rc.6 || … || 0.2.2-rc.5`），不是 semver 区间
- 位置：`packages/dsh-tui-opencode-usage/package.json`、`packages/dsh-tui-web-gate/package.json`（两者都**没有**声明 `dsh-tui` 的 peer；engines 已随 0.3.0-rc.2 升级加 dsh 与 node）
- 起始版本：0.20.2（dsh-tui）/ 0.2.2-rc.5（dsh）
- 为什么：这条决定「dsh 能不能升」。dsh 一升到 0.2.3，dsh-tui 0.20.2 的 peer 全断，而本仓库两个插件包没写这条约束——装机不报警，升级后才发现 TUI 起不来。它是升级可行性判据，比「dsh-tui 改了什么」更早
- 判据：读装机 `dsh-tui/package.json` 的 `peerDependencies`，对当前 dsh 版本的每个 `@deepseek-ai/dsh-*` 判是否落在 `||` 列举里；不在就是升级会断
- 退役：上游把 `peerDependencies` 改成 semver 区间（如 `^0.2.2`），不再逐版本列举
- 备注（2026-12-15 复核）：本机 dsh-tui 已升到 0.21.3；其 `peerDependencies` 对 `@deepseek-ai/dsh-*` 的 39 条逐项列举均含 `0.3.0-rc.2`（cordis `^4.0.1` 覆盖 4.2.0，schemastery `^3.18.1` 覆盖 3.20.0），DSH 0.3.0-rc.2 的 peer 阻塞已解除。条目保留：仍逐版本列举（退役条件未达），且两个插件包未声明 dsh-tui peer。旧备注「0.21.2 最高只到 0.3.0-rc.1」已被 0.21.3 取代。

### tui-session-mounts

- 包：`@deepseek-harness-tui/dsh-tui`（私有文件 `~/.dsh-tui/session-mounts.json`）
- 依赖面：`{ version, owners: [{ pid, startedAt, sessionIds }] }`；插件按 `process.pid` 取本进程挂着的**会话集合**——它是 attached + parked 后台会话的并集，**没有顺序语义**，所以只用于「本进程是否还挂着它」与「只有一个挂载会话时的初值」，不能当成"屏幕上的那个会话"
- 位置：`packages/dsh-tui-opencode-usage/src/mounts.ts`
- 起始版本：0.20.2
- 为什么：TUI 没向插件公开本进程挂着了哪些会话。`session-mounts.json` 只是集合，没有顺序语义，只能回答"还挂着吗"与单会话时的初值。它是私有文件，变了只表现为"退回启发式"，不报错
- 判据：`/resume` 切一个会话后，`session-mounts.json` 里本进程 pid 的 `sessionIds` 包含它
- 退役：`dsh-tui` 公开挂载账本的读取面（如导出 `readSessionOwners`）后，改用它并删除本条

### tui-session-switched-notification

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：`tui/session-switched` 是 **fire-and-forget 通知**（`ctx.dispatchNotification`），载荷 `{ kind, sessionId, previousSessionId, cwd }`；它不在 `TUI_DECISION_EVENT_NAMES` 里，所以不需要 `session.switch.intercept` 授权就能 `ctx.on`
- 位置：`packages/dsh-tui-opencode-usage/src/index.ts`（订阅）
- 起始版本：0.20.2
- 为什么：这是唯一能直接说"屏幕会话变了"的信号。名字与 `tui/session-switch`（决策事件，veto-only、需授权）只差时态，容易被混为一谈——把通知当成决策来订阅会永久 pending
- 判据：`OPENCODE_USAGE_DEBUG=<文件>` 启动后看 `switch subscription via host:` 一行。实测 0.20.2：`ctx.get('tuiPluginHost', false)` 与 `ctx.tuiPluginHost` 都是 `undefined`（`host=false`），补的 `ctx.inject(['tuiPluginHost'])` 回调也从未触发，`session-switched` 日志 0 条。结论：该服务在第三方插件上下文里不可见，`/resume` 只能靠 `session/created` 与 `session/event`
- 备注（2026-12-14）：上一条只对一半。启动日志显示 `ctx.inject(['tuiPluginHost'])` 的回调**会执行**、也确实拿到了 host（`dsh-tui-extensions` 另打了一行 `direct subscription … denied`）。真正拦下订阅的是身份：`subscribeDecision` 走 `requireComponentIdentity`，包根没有 `dsh-plugin.json` 就报 `ComponentIdentityError: the calling activation has no verified dsh-plugin.json Component identity`。补齐 manifest（`requires.contracts` 含 `tui.dsh/v1alpha1#DecisionEvents`）后应能订阅，属未验证的后续改动；当前切会话靠 `session/created` + `session/event` + 3 秒对账，落笔延迟已由 ADR 0038 压到 ≤120ms
- 退役：存在更正式的"当前会话"读取面后，本条与挂载账本条目一起删


### tui-session-mounts-occupancy

- 包：`@deepseek-harness-tui/dsh-tui`（同一份私有文件 `~/.dsh-tui/session-mounts.json`，**另一个读取面**）
- 依赖面：`owners: [{ pid, startedAt, sessionIds }]` 里的**其他** owner——取 pid ≠ 本进程、且 `process.kill(pid, 0)` 仍成功的那些记录，其 `sessionIds` 即「被占用的会话」
- 位置：`packages/dsh-session-cleanup/src/session/guards.ts`
- 起始版本：0.20.2
- 为什么：删会话前必须知道「另一个 dst 终端是否正在写这份追加日志」。`deleteSessionCore` 只处理本进程的 live 会话，对别的进程按冷会话直接 `rm`，对方还拿着已删目录里的 fd 继续写。dst 没有公开的占用查询（`package.json` exports 里没有 `sessionMounts`，`readSessionOwners` 不可 import），只能手读这份私有 ledger
- 判据：`session-mounts.json` 的顶层仍是 `{ version, owners: [...] }`，`owners[]` 仍带 `pid` 与 `sessionIds`；且 `pair two dst terminals` 时删除端能从文件里认出对方 pid 为活。形状变了的表现是「读不出 owner、全部判为空闲」——静默失效，不报错
- 退役：dst 把占用查询作为公开 API 交出来（`channel` 上的 `occupancyOf`、或导出的 `readSessionOwners`）；那时改用 API 并删除本条
- 备注：与 [`tui-session-mounts`](#tui-session-mounts) 是同一文件的两个用途，**不要合并**——那条关心本进程挂着谁（`pid === process.pid` 的记录），本条关心别的进程是否还占着（`pid !== process.pid` 且活着）；两块读取面先后公开时只删对应的一条

### tui-session-summary-updated-at

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：`SessionSummary.updatedAt` = `Math.max(derived.modifiedAt 或 facts.modifiedAt, ~/.dsh-tui/last-used.json 的 MRU 记账, createdAt)`——空会话清理拿它当「多久没动过」的判据
- 位置：`packages/dsh-session-cleanup/src/session/blank.ts`（`BLANK_MIN_AGE_MS` / `isBlankCandidate`）
- 起始版本：0.20.2
- 为什么：`hasPrompt === false` 的会话在 `/resume` 里被过滤掉，基本不会被 MRU 记账 touch，所以这条口径只会「多留」，是删空会话时唯一安全的现成时间。一旦 dst 把记账改成「每次枚举都写」，所有空会话的 `updatedAt` 都会变成当下，7 天阈值等于永不命中——表现是「一个都清不掉」，不报错
- 判据（2026-12-15 在 0.21.3 复核）：实际引擎不再分发独立 `src/*.js`，在 `lib/bundle` 中按源码注释定位（0.21.3：`lib/bundle/chunks/extensions-5IXX4WWY.js:1215` 的 `summaryOf`；`lib/bundle/chunks/chunk-THORXHG4.js:63` 起的 `src/sessionHistory.ts`）。确认 `updatedAt` 仍是 `Math.max(derived.modifiedAt 或 facts.modifiedAt, lastUsed[id] ?? 0, createdAt ?? 0)`。`last-used.json` 在 0.21.3 **已不只由 `/resume` 写入**：`touchSession` 还在新会话绑定、后台挂起、改名等入口调用；但枚举读取 `summaryOf` 本身不写它。结论「只会多留」仍成立：多点写入只会让时间更新；只有将来枚举也写才会让空会话永不过期。
- 退役：dst 公开「最后一次真人活动时间」（如 `lastPromptAt`）后改用该字段并删除本条

### projcache-per-record-layout

- 包：`@deepseek-ai/dsh-session-projection-cache`
- 依赖面：`<DSH_HOME>/storages/session_projcache/sessions/<key>.json`，**一个会话一个文档**（per-record），表键 = 文件名去掉 `.json`；两种键形态都见过（裸 uuid 与 `session-` 前缀）
- 位置：`packages/dsh-session-cleanup/src/session/orphans.ts`
- 起始版本：dsh 0.2.2-rc.5
- 为什么：孤儿投影没有官方的「列出/清理」入口，只能读这个目录判断哪一行没有会话了。删除优先走 `sessionProjectionCache.requireTable().delete(key)`，但 `requireTable` 是 **private**，取不到就退回删 per-record 文件；两条路都依赖包内布局。删错了也不会丢数据（缓存自愈），所以它是 `fragile` 而不是 `replica`
- 判据：读装机 `dsh-session-projection-cache/lib/index.js` 的 `projectionCacheDomainSpec`，确认仍是 `tables: { sessions: domainTable(...) }` 且注释仍写 per-record；确认文件仍在 `<root>/session_projcache/sessions/` 下按会话分文件；并在跑起来的 ctx 上确认 `ctx.sessionProjectionCache` 仍有 `requireTable`
- 退役：内核提供「列出并清理孤儿投影」的公开 API（或把 `requireTable` 变成公开面）后改用它并删除本条

### dst-session-index-hasprompt

- 包：`@deepseek-harness-tui/dsh-tui`
- 依赖面：`<DSH_TUI_HOME>/session-index.json` 里每个会话的 `derived.hasPrompt`（schema v4），与 Host 的 `sessionPersistence.list()` 合起来才能算出「空会话候选数」
- 位置：`packages/dsh-session-cleanup/src/session/host-sessions.ts`
- 起始版本：0.20.2
- 为什么：`hasPrompt`（这条会话有没有过真人消息）**没有** Host 服务。dst 自己解析日志后缓存在这个私有索引里，scene 侧的 `channel.cachedSessions()` 是唯一权威来源，而底栏与提醒路由拿不到 scene props。未命中索引的会话一律按 **有** prompt 处理——这条偏保守的判据只会让候选数偏小，不会误报空
- 判据（2026-12-15 在 0.21.3 复核）：在 `lib/bundle` 中按源码注释定位（0.21.3：`lib/bundle/chunks/extensions-5IXX4WWY.js:932` 起 `SCHEMA_VERSION = 4`、`INDEX_FILE = session-index.json`，`readEntry` 仍读 `derived.hasPrompt`；同文件 `:1228` 的 `summaryOf` 仍是 `hasPrompt: derived?.hasPrompt ?? true`）。确认索引仍为 `{ version: 4, … }`、条目仍有 `derived.hasPrompt` 且回退值没有反转为 `?? false`。形状变了的表现是「底栏永远不报空会话」——静默偏小，不报错
- 退役：Host 或 dst 给出「空会话候选」的直接投影（不需要插件读私有索引）后，改用它并删除本条
- 类型：`probe`

### tui-settings-section-write-op

- 包：`@deepseek-harness-tui/dsh-tui`（`tuiSettingsSections`）+ `@deepseek-ai/dsh-settings`（`settings.mutate`）
- 依赖面：`register({ ns, title, fields: [{ path, label, kind }] })` 声明式设置节；表单初值来自 Host `settings.describe()` 的 `value`，保存走 `settings.mutate(ns, [{ op:'set', path:[...], value }])`
- 位置：`packages/dsh-session-cleanup/src/index.ts`（注册设置节）、`src/settings.ts`（Config 的四项）
- 起始版本：0.20.2 / dsh 0.2.2-rc.5
- 为什么：`TuiSettingsFieldWrite` 只有 `{kind:'set'|'clear'}`，**没有**自定义 get/set 钩子；`tuiSettings` 服务在 dst 进程内、第三方插件拿不到。所以设置只能声明成插件的 `Config`（schemastery + `.volatile()`）交给 Host，插件侧靠 `config.field.get()` 读活值。若上游改掉 volatile 的活引用语义（或只投影非 volatile 字段），表现是「设置页改了不生效」
- 判据：`node --test` 的 `readConfig` 用例覆盖 `{get()}` 活引用；上线前在真机上改一次 `candidateDays` 并确认 `/session-cleanup status` 立刻反映新值（不重启）。变了的表现是改完仍是旧值
- 退役：dst 或 Host 提供「插件自管的设置读写钩子」（Section 上出现自定义 read/write）后，改用钩子并删除本条
- 类型：`probe`

### client-remote-models-catalog

- 包：`@deepseek-ai/dsh-api-settings-controller`（`models` Remote namespace）+ `@deepseek-ai/dsh-api-gateway`（客户端 `remote.<ns>` 服务）
- 依赖面：客户端 `ctx.remote.models.catalog()` 返回 `{ ok, value: { groups, failures } }`；服务名 `remote.models` 是独立注入项（与 `remote`、`remote.session` 并列）
- 位置：`packages/dsh-space-pack/client/domains/model/panel.js`（`createCatalog.load` 与 `inject`）、`client/domains/model/protocol.js`（`createHost` 回退取 `ctx.get('remote.models')`）
- 起始版本：0.3.0-rc.2（0.2.3-alpha.3 起从 `remote.session.modelCatalog` 迁移）
- 为什么：模型下拉的全部数据来自它；命名空间或服务名一变，`ctx.remote.models` 为 undefined，面板只显示「宿主没有提供模型目录」而不会抛错
- 判据：`test/domains/model/client-label.test.js` 断言目录走 `remote.models.catalog` 且能经 `$on` 重读；真机设置页模型下拉非空
- 退役：宿主在客户端导出带类型的 remote 服务读取物，或把模型目录并入稳定 API 后，可按类型约束并删除本条

### client-remote-llm-adapters-event

- 包：`@deepseek-ai/dsh-api-gateway`（remote events）
- 依赖面：`llm/adapters-updated` 是 remote event，只经 `ctx.remote.$on(event, cb)` 下发（返回取消订阅函数）；本地 `ctx.on` 收不到
- 位置：`packages/dsh-space-pack/client/domains/model/panel.js`（适配器变化订阅）
- 起始版本：0.3.0-rc.2
- 为什么：事件名或 `$on` 消失时模型目录不会随适配器增删刷新，只表现为下拉过期
- 判据：`client-label.test.js` 的「模型目录走 remote.models.catalog，适配器变化经 remote.$on 触发重读」；真机新增/禁用 provider 后下拉自动更新
- 退役：宿主提供可观察的模型目录订阅（`remote.models` 自带变更通知）后改用它并删除本条

### session-route-write-seam

- 包：`@deepseek-ai/dsh-agent`（`agent.model.select`）
- 依赖面：会话路由的写入只走 `agent.model.select(selection)`；它向会话日志 append 一条 `model/selection`，入参由本插件 `selectionOf(route)` 组装为 `{ provider, model }` 或 `{ provider, model, reasoningEffort }`，不改 `agentDefaultModel`。
- 位置：`packages/dsh-space-pack/src/domains/model/hooks.ts`（`applySessionRoute`）与 `src/domains/model/pack.ts`（`selectionOf`）
- 起始版本：0.2.2-rc.1；0.3.0-rc.2 复核仍在（官方 `dsh-headless/src/index.ts` 自己也调用它）
- 为什么：会话与空白会话跟随 pack 都靠这一条写面。若它被删、改名或改入参形状，新会话会停在宿主默认模型，用户看到「pack 已保存但没生效」，编译和单测都不会报。rc.2 新增的 `agentDefaultModel.saveSelection()` 与 `session.selectModel` 会顺带写入进程级默认模型，本插件为保持工作区隔离有意不使用（ADR-0003）。
- 判据：比对装机 `dsh-agent/src/model-selection.ts` 的 `AgentModel.select(selection: Readonly<ModelSelection>): void`；确认它仍只 append 会话事件。跑 `test/domains/model/hooks.test.js` 的 select 参数、恢复/创建期选择与切 pack 刷新用例；真机切 pack 后新会话的 `request/header.config` 跟随 pack。
- 退役：官方提供按会话或按工作区生效、且不写全局默认值的模型选择 API 后，改用该 API 并删除本条。

## blocked

当前无条目。
