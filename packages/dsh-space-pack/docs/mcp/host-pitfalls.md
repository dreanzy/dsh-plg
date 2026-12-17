# 宿主行为陷阱（MCP 域，官方 on-demand 之后）

记录本插件依赖、但不在 DSH 公开文档里的行为。每条都是实测确认或安装源码直接可读的，改动相关代码前先看这里。

基准：DSH `0.3.0-rc.3`，直接使用官方 `mcp-client` 的 `toolLoading: on-demand` 与 `mcp-manager`。服务器定义的增删改归官方连接器页（服务器行），本插件只读展示。

## `tools.restrict` 罩不住 agent 自己作用域里的工具

官方 on-demand 的 loader 注册在 server 作用域（agent 继承得到），可用 `restrict({ deny })` 遮；加载后的工具注册在调用 agent 自己的 `loads.scope`，`tools.restrict` 只过滤 inherited，对这些工具无效（`dsh-mcp-client/README.md` Known Limitations 与 `dsh-tools/src/index.ts` 的 restrict 实现一致）。所以「按工作区禁用的服务器被加载后不能调用」必须靠 agent 作用域 `tools.guard` 在执行链按实时禁用集合拒绝。

`restrict` 只接受当前继承表里真实存在的名字，不能提前写一个还没注册的 loader 名；官方 client 异步连上后 `tools/change` 触发重算补 deny。

## 资源面独立于工具面

官方 `dsh-mcp-resources` 在任一 mcp-client 实例激活时注册资源 provider，并在有 provider 的作用域注册三个共享工具 `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource` 与 root 段 `mcp-resource-servers`。`tools.restrict` 无法按参数区分资源属于哪台 server；所以：

- 三个资源工具按 `arguments.server` 在 `tools.guard` 里拦截被禁服务器；
- agent 作用域注册**同名**段 `mcp-resource-servers`（0.3.0-rc.2 起同层同名不抛错、最近作用域胜出），按当前可见服务器重写官方格式文本，无可见服务器时返回空串依赖渲染丢弃空段；
- 官方改段名或文本模板时，模型看到的资源名册会过时或重复。已登记 `docs/dsh-api-watch.md` 的 `mcp-resource-servers-section`。

## 不再依赖 `Entry.disabled` 与 `fiber.dispose()`

旧实现的闸门先遮蔽 `entry.disabled` 再 `fiber.dispose()`，防止 Loader 把状态写回用户 `cordis.patch.yml`。这条路径已随自研挂载一起删除：所有服务器由官方 manager 挂载，空间包不再处置 Loader fiber。官方全局停用由官方连接器页修改：旧 `servers` 字典条目写 `servers.<name>.enabled=false`，服务器行写行自己的 `disabled`。

## 连接失败不摘除资源工具

连不上或等待授权的服务器仍是活跃实例，资源 provider 仍注册（调用时报连接错误）。判断「资源名册是否列它」用官方 manager 状态：`disabled` 与 `failed`（`reason: 'load' | 'cleanup'`）不列，其余（含 `connecting` / `reconnecting` / `waiting-*`）可能已注册 provider，按已挂载处理。

## 官方 server instructions 独立于工具与资源，restrict 遮不住

`dsh-mcp-client` 的 `registerServerContext` 给每台已连接服务器注册独立的系统提示段：段名 `mcp:<server>`，order 为 `getSectionOrder('MCP_SERVERS')`，文本是 `### MCP server: <serverName>` 加服务端说明（`connection.ts` 的 `serverInstructions`）。它不属于 loader 的 `guidance`，也不在工具或资源表里，所以 `tools.restrict`、资源 guard 都管不到——真机迁移后实测在工作区被禁的 `blender` 说明仍被追加进系统提示。因此 hooks 为每个被禁服务器在 agent 作用域注册同名空段（`text: () => ''`、`interpolate: false`），靠「最近作用域胜出」顶掉官方 root 段；启用的服务器不注册覆盖，官方说明原样可见；策略改为启用后重算释放空段，官方说明恢复。段名与排序已登记 `docs/dsh-api-watch.md` 的 `mcp-server-instructions-section`。

## 官方写配置归官方连接器页

`ctx.mcpManager` 没有写配置的方法；服务器定义的新增、编辑、删除、停用由官方连接器页（`@deepseek-ai/dsh-client-ui-connectors`）写 profile 组合里的服务器行（`@deepseek-ai/dsh-mcp-manager/server`，行 id `mcp-server-<名>`，行自己的 `disabled` 作开关），不是 `mcp-manager` 的 `servers` 字典。Space Pack 只读，不再经 `ctx.settings.mutate` 写 `servers`：

- 只读名册经 `ctx.get('configEditor').configuration()` 读全部服务器行（筛 `entry.options.name === '@deepseek-ai/dsh-mcp-manager/server'`，读 `entry.options.id`、`entry.options.config` 与 `entry.disabled`）；停用行不在 `mcpManager.list()` 里，但仍出现在 `configuration()` 里；
- 旧 `servers` 字典条目不在服务器行里，其展示字段仍经 `ctx.settings.describe()` 读 `mcp-manager` 命名空间的 `value.servers`（`describe()` 返回脱敏值）；读不到 `configEditor` 时退化为只列 `mcpManager.list()`；
- 行与字典条目共用 `serverName` 命名空间，同名并存时行启动失败；官方连接器表单没有 `toolLoading` 选项，保存已有行时保留该字段，经官方页新建的服务器按官方默认 `eager`。

命名空间是拥有 entry 的 id，官方 web/sdk bundle 默认是 `mcp-manager`（不是 README 示例里的 `mcp`）；自定义 profile 可能不同，`findNamespace` 先在值为 `servers` 字典的描述符中找 `mcp-manager`，否则按 schema 含 `toolLoading` 与 `servers` 找。

## `ctx.get('mcpManager')` / `ctx.get('settings')` / `ctx.get('configEditor')` 在 apply 时可能未就绪

同旧 `agents` 陷阱：`apply` 阶段直接 `get` 可能拿到空。所有读取按请求现取并容忍缺失；`context.inject(['mcpManager'], …)`、`['settings']` 与 `['configEditor']` 就绪后补一次 `reconcileAll` 与诊断刷新（`configEditor` 仍是可选探测，缺失时只列 `mcpManager.list()`）。官方 mcp-manager 不在 → MCP 域显式不可用（R8），不抛到插件装配期。

## `serverName` 与官方互斥

官方 manager 里 configured（旧 Settings `servers` 字典条目）与 registered（插件 `register()`，含服务器行）共享同一个 `serverName` 命名空间，重名注册会被拒绝；服务器行与字典条目同名并存时行启动失败。Space Pack 不再写入服务器定义，只读名册按 `mcpManager.list()` 与服务器行合并展示。SECRET 模板原样保存在定义里，实际值只在凭据存储中；只读面板读到的 `config` 只含展示字段，不包含 OAuth/重连等非展示字段。

## URL 模板与凭据文件

官方 `mcp-manager` 传给 `mcp-client` 的 `expandTemplates: true` 才会展开 `${credential:REF}`（裸 `mcp-client` 配置默认 `false`），`url` 与 `env`/`headers` 一样按 `.credentials.yaml` 的 `refs` 值逐字替换、不做 URL 编解码；引用语法、`expandTemplates` 或替换语义变化会让带引用的 URL 失配；官方 `dsh-credentials-local` 拒绝空字符串 ref 值，POSIX 下还要求凭据文件仅 owner 可读写（0600）。

`${credential:REF}` 模板与 `refs` 里的值原样保留：迁移脚本 `scripts/migrate-mcp-to-server-rows.mjs` 只把 `servers` 字典条目转成服务器行（`toolLoading` 与模板照抄），不写、不改写、不回收凭据。Space Pack 不再自动改写明文凭据，也不再写 `state/space-pack/mcp/managed-credentials.json`（旧的面板自动改写与受管凭据回收随 ADR-0004 删除）；凭据由官方连接器页或用户自己维护。

## PTC 模式

与官方文档一致：已加载工具进入调用 agent 的 scope；PTC 程序在启动时绑定工具，`run_code` 里新加载的工具从下一段程序起可调用。guard 注册在 agent 作用域，对该 agent 的普通与 PTC 调用都生效。

## 事件与降级

- `agent/created` 是 serial 派发，监听器抛错会让**会话创建失败**。`onCreated` 整条包 try/catch，失败只 warn。
- `tools/change` 是全局未过滤通知，本插件自己安装 restrict/guard 也会触发；去抖（80ms）后重算全部已落地 agent，并用「禁用集 + 可见资源 + deny + 域开关」指纹挡住结论未变的重装。
- 还订阅 `mcp-manager/status` 与 `settings/document-updated`（官方状态或 Settings 变化后补重算；不新增对 `configEditor` 的订阅）；`agent/disposed` 释放该 agent 的段、掩码与守卫。
- `exec.agent` 与 `agent/created` 的 agent 未必是同一对象；hook 记账按 id 兜底。

## 事件负载形状

`loader/entry-init` 在 `options` 赋值之前发出（仍被插件域使用），必须等下一个 microtask 再读 `name` 与 `config`。
