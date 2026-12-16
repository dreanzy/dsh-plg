# 宿主行为陷阱（MCP 域，官方 on-demand 之后）

记录本插件依赖、但不在 DSH 公开文档里的行为。每条都是实测确认或安装源码直接可读的，改动相关代码前先看这里。

基准：DSH `0.3.0-rc.2`，直接使用官方 `mcp-client` 的 `toolLoading: on-demand` 与 `mcp-manager`。

## `tools.restrict` 罩不住 agent 自己作用域里的工具

官方 on-demand 的 loader 注册在 server 作用域（agent 继承得到），可用 `restrict({ deny })` 遮；加载后的工具注册在调用 agent 自己的 `loads.scope`，`tools.restrict` 只过滤 inherited，对这些工具无效（`dsh-mcp-client/README.md` Known Limitations 与 `dsh-tools/src/index.ts` 的 restrict 实现一致）。所以「按工作区禁用的服务器被加载后不能调用」必须靠 agent 作用域 `tools.guard` 在执行链按实时禁用集合拒绝。

`restrict` 只接受当前继承表里真实存在的名字，不能提前写一个还没注册的 loader 名；官方 client 异步连上后 `tools/change` 触发重算补 deny。

## 资源面独立于工具面

官方 `dsh-mcp-resources` 在任一 mcp-client 实例激活时注册资源 provider，并在有 provider 的作用域注册三个共享工具 `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource` 与 root 段 `mcp-resource-servers`。`tools.restrict` 无法按参数区分资源属于哪台 server；所以：

- 三个资源工具按 `arguments.server` 在 `tools.guard` 里拦截被禁服务器；
- agent 作用域注册**同名**段 `mcp-resource-servers`（0.3.0-rc.2 起同层同名不抛错、最近作用域胜出），按当前可见服务器重写官方格式文本，无可见服务器时返回空串依赖渲染丢弃空段；
- 官方改段名或文本模板时，模型看到的资源名册会过时或重复。已登记 `docs/dsh-api-watch.md` 的 `mcp-resource-servers-section`。

## 不再依赖 `Entry.disabled` 与 `fiber.dispose()`

旧实现的闸门先遮蔽 `entry.disabled` 再 `fiber.dispose()`，防止 Loader 把状态写回用户 `cordis.patch.yml`。这条路径已随自研挂载一起删除：所有服务器由官方 manager 挂载，空间包不再处置 Loader fiber。官方全局停用只经 Settings 写 `servers.<name>.enabled=false`。

## 连接失败不摘除资源工具

连不上或等待授权的服务器仍是活跃实例，资源 provider 仍注册（调用时报连接错误）。判断「资源名册是否列它」用官方 manager 状态：`disabled` 与 `failed`（`reason: 'load' | 'cleanup'`）不列，其余（含 `connecting` / `reconnecting` / `waiting-*`）可能已注册 provider，按已挂载处理。

## 官方 server instructions 独立于工具与资源，restrict 遮不住

`dsh-mcp-client` 的 `registerServerContext` 给每台已连接服务器注册独立的系统提示段：段名 `mcp:<server>`，order 为 `getSectionOrder('MCP_SERVERS')`，文本是 `### MCP server: <serverName>` 加服务端说明（`connection.ts` 的 `serverInstructions`）。它不属于 loader 的 `guidance`，也不在工具或资源表里，所以 `tools.restrict`、资源 guard 都管不到——真机迁移后实测在工作区被禁的 `blender` 说明仍被追加进系统提示。因此 hooks 为每个被禁服务器在 agent 作用域注册同名空段（`text: () => ''`、`interpolate: false`），靠「最近作用域胜出」顶掉官方 root 段；启用的服务器不注册覆盖，官方说明原样可见；策略改为启用后重算释放空段，官方说明恢复。段名与排序已登记 `docs/dsh-api-watch.md` 的 `mcp-server-instructions-section`。

## 官方写配置只有 Settings 一条路

`ctx.mcpManager` 没有写配置的方法；新增/修改/删除服务器定义必须经 `ctx.settings.mutate(ns, ops, expectedRevision)` 写 `mcp-manager` 命名空间的 volatile `servers` 字典。写入：

- 要带 `expectedRevision`，过期会抛 `code === 'SETTINGS_CONFLICT'` 的 `SettingsConflictError`；
- 读视图经 `describe()` 返回的是脱敏值；本插件只改动 `servers.<name>` 的整条定义，并从现有 `value.servers[name]` 合并出完整条目，保留面板不认识的官方字段（`reconnect`、各类超时、`oauth` 等），避免 `mutate` 丢字段；
- 切换 transport 时必须删掉另一传输的字段（stdio 的 `command/args/env/cwd` 与 http 的 `url/headers` 互斥），官方 manager 的 schema 会拒绝跨传输字段；
- 删除只对用户层 `user.servers` 里存在的名字 `unset`；继承自下层的条目删覆盖会恢复继承值，不能真正删除，只能全局关。

命名空间是拥有 entry 的 id，官方 web/sdk bundle 默认是 `mcp-manager`（不是 README 示例里的 `mcp`）；自定义 profile 可能不同，`findNamespace` 先在值为 `servers` 字典的描述符中找 `mcp-manager`，否则按 schema 含 `toolLoading` 与 `servers` 找。

## `ctx.get('mcpManager')` / `ctx.get('settings')` 在 apply 时可能未就绪

同旧 `agents` 陷阱：`apply` 阶段直接 `get` 可能拿到空。所有读取按请求现取并容忍缺失；`context.inject(['mcpManager'], …)` 与 `['settings']` 就绪后补一次 `reconcileAll` 与诊断刷新。官方 mcp-manager 不在 → MCP 域显式不可用（R8），不抛到插件装配期。

## `serverName` 与官方互斥

官方 manager 里 configured（Settings `servers` 字典）与 registered（插件 `register()`）共享同一个 `serverName` 命名空间，重名写入会被拒绝。面板保存前若目标是 registered/retained 条目，直接给出可读 bad-request，不尝试覆盖。SECRET 模板原样保存在定义里，实际值只在凭据存储中；面板读到的 `config` 不包含 OAuth/重连等非展示字段。

## URL 模板与凭据文件

官方 `mcp-manager` 传给 `mcp-client` 的 `expandTemplates: true` 才会展开 `${credential:REF}`（裸 `mcp-client` 配置默认 `false`），`url` 与 `env`/`headers` 一样按 `.credentials.yaml` 的 `refs` 值逐字替换、不做 URL 编解码；补迁脚本 `scripts/migrate-mcp-url-secrets.mjs` 把 query 敏感参数原始编码文本存为 `${credential:MCP_<SERVER>_URL_<PARAM>}` 的 ref 值，因此引用语法、`expandTemplates` 或替换语义变化会让 URL 失配；官方 `dsh-credentials-local` 拒绝空字符串 ref 值，POSIX 下还要求凭据文件仅 owner 可读写（0600）。

面板的 `saveServer`（`official.ts`）保存时自动把明文凭据改写成 `${credential:REF}`。命中范围：URL 敏感 query 参数（大小写/分隔符分词后匹配，与 `scripts/migrate-mcp-url-secrets.mjs` 的 `isSensitiveParamName` 同口径，`monkey`、`author` 不误伤）与 userinfo；URL 路径中敏感关键字（`/token/<值>`）后的段与看起来像密钥的段；env / headers 中名称敏感（`API_KEY`、`Authorization` 等）或值看起来像密钥（`looksLikeSecretValue`：`Bearer …`、`sk-…`、JWT、长十六进制/长随机串等）的项，`MODE=fast`、`X-Trace=trace-1`、`Accept=application/json` 保持明文；stdio 的 `args` 中 `--token 值`、`--api-key=值`、`KEY=值`、URL 参数、像密钥的裸值，以及 `command`/`cwd` 中像密钥的路径段（`URL 路径` 的关键字段任意长度都转，文件路径只转看起来像密钥的段）。命名 `MCP_<SERVER>_<FIELD>_<KEY>`（args 为 `_ARG_<FLAG>` 或 `_ARG_<序号>`，路径为 `_URL_PATH_<n>`/`_CWD_<n>`），基础名被别的值占用时追加 `_2`、`_3`…，当前服务器已引用的基础名（轮换）原地更新，同值复用；空值与已含 `${credential:` 的值原样保留。明文提交到 Host 后只存在于内存与凭据存储，不写 profile patch；返回值只含引用名与动作（added/updated/reused）以及模板化定义 `fields`，供面板回填输入框。

顺序是先写凭据、后写官方 Settings；Settings 失败会 `unset` 新增引用或恢复被更新引用的旧值（`describe().source === 'file'` 用旧值回写，否则 `unset` 恢复环境回退），任一步失败返回 `bad-request`。没有任何明文需要转换时不依赖 `credentials` 服务；有明文而服务缺失则报错不保存。

受管凭据登记在 `state/space-pack/mcp/managed-credentials.json`（`{ version: 1, servers: { <server>: [ref…] } }`，只有引用名）。保存成功后，登记过的 ref 若不再出现在任何官方 `servers` 配置的字符串里则 `unset` 并从登记移除——由此回收移除字段/改参数名/清空值留下的 orphan；删除服务器时还会把旧配置里匹配 `MCP_<SERVER>_…` 的引用（含迁移脚本生成的 `MCP_JOPLIN_URL_TOKEN` 这类未登记引用）一起认领再清理。仍被任意其它服务器配置引用的 ref 不删；删除或保存失败不触发回收；`unset` 失败保留登记，后续保存/删除重试。清理错误不影响已成功的保存/删除。官方设置页直接写 `cordis.patch.yml` 时不经过此路径；`command`/`args`/`cwd` 中的极短普通值或非敏感名字的短 token 可能不被识别而保持明文。

## PTC 模式

与官方文档一致：已加载工具进入调用 agent 的 scope；PTC 程序在启动时绑定工具，`run_code` 里新加载的工具从下一段程序起可调用。guard 注册在 agent 作用域，对该 agent 的普通与 PTC 调用都生效。

## 事件与降级

- `agent/created` 是 serial 派发，监听器抛错会让**会话创建失败**。`onCreated` 整条包 try/catch，失败只 warn。
- `tools/change` 是全局未过滤通知，本插件自己安装 restrict/guard 也会触发；去抖（80ms）后重算全部已落地 agent，并用「禁用集 + 可见资源 + deny + 域开关」指纹挡住结论未变的重装。
- 还订阅 `mcp-manager/status` 与 `settings/document-updated`（官方状态或 Settings 变化后补重算）；`agent/disposed` 释放该 agent 的段、掩码与守卫。
- `exec.agent` 与 `agent/created` 的 agent 未必是同一对象；hook 记账按 id 兜底。

## 事件负载形状

`loader/entry-init` 在 `options` 赋值之前发出（仍被插件域使用），必须等下一个 microtask 再读 `name` 与 `config`。
