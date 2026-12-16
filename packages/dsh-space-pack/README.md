# @dreanzy/dsh-space-pack

把**模型、技能、MCP、插件**四个域的 pack 策略装进一个插件：一个设置页分区、一枚输入栏 chip、一条绑定命令（`/sp`）。

合并前它们是四个独立的包（`@dreanzy/dsh-model-pack` / `@dreanzy/dsh-skill-pack` / `@dreanzy/dsh-mcp-pack` / `@dreanzy/dsh-plugin-pack`）。四个包做的是同一件事的四个切面——按工作区把某个领域的可见性交给一张具名策略表。装齐之后设置页侧栏有四行、输入栏有四枚 chip，于是合成一个。决定与取舍见仓库的 [ADR-0023](../../docs/adr/0023-merge-four-packs-into-space-pack.md)。

## 三个词

- **Space Pack**：本包。一条 entry、一个版本、同装同卸。
- **域（domain）**：模型、技能、MCP、插件四者之一。名册、求值链、配置与启停都以域为单位。
- **pack**：域内那张具名策略表，按工作区绑定。四个域各有一套 pack 名册，互不可见。

## 安装

```
dsh plugin --profile <profile> add @dreanzy/dsh-space-pack
```

从源码安装：`dsh plugin --profile <profile> add "github:dreanzy/dsh-plg#<sha>&path:/packages/dsh-space-pack"`（会触发 `prepare` 构建服务端；客户端产物已入库）。

## 档位委派（subagent_tier）

模型域启用时，Space Pack 为非子智能体会话注册 `subagent_tier` 并隐藏官方 `subagent`；`subagent_fork` 保持官方原样。模型只选 `tier1`–`tier4`，路由由当前工作区 pack 的对应档位决定：档内首选探测失败才按序换备选，启动失败不换模型重试。

默认组合下，工具对外契约对齐 DSH 0.3.0-rc.2 官方 spawn `subagent`：`tier`、`prompt`、`description` 必填，`name` 可选。`description` 是显示标签，存为 `spec.label` 时只在这里加 `t1`…`t4` 前缀；`name` 是成员名，省略时由运行时分配 `agent-N`。成功返回 `{ kind: 'activation', name }`，失败按工具错误上报。子智能体继承父会话起始目录，不公开 `cwd`。

兼容边界：

- **部署基线**：只承诺官方 base 默认组合 `provider: spawn`、`toolName: subagent`。自定义 `tool-subagent` 实例配置（`agentOptions`、`agentPreset` / `allowedAgentPresets`、单实例 `maxDepth`、`modelSelection`、自定义 `toolName`）不继承；非 `spawn` provider 不支持。
- **路由权威**：档位路由是本次委派的唯一路由来源，不经过官方 `subagentModelSelection` 的模型自选允许列表，也不被官方子代理默认模型覆盖。
- **provider 生命周期**：`subagent_tier` 随 `spawn` provider 注册而挂载、注销而撤下，并同步屏蔽或恢复官方 `subagent`；provider 缺席时不注册档位工具也不屏蔽官方工具。

决定与取舍见 [ADR-0043](../../docs/adr/0043-subagent-tier-align-rc2-tool-contract.md)。

## 设置页

设置 → **Space Pack**。侧栏标签用与 chip 相同的四宫格图标。顶部四个 tab，顺序是「启用的域优先，组内 模型 > 技能 > MCP > 插件」，默认选中第一个。每个 tab 里就是原来那个域的一整页（分包 / 开关 / 工作区）。

**关闭的域仍然可以点开配置**，只是不生效：关掉的是生效面（提示词段、工具、拦截，以及该域的 `/sp` 子命令），不是配置面。

## chip

输入栏右侧只有一枚 chip，无边框；显示态按四域此刻的生效状态决定：

- **默认态**：启用的域全在 `default` pack 上 → 四宫格图标 + `默认`，中性灰、不用彩色。被关闭的域不参与判定。
- **强调态**：至少一个启用的域绑了非 `default` pack，且没有被「在输入框右侧显示入口」开关藏掉 → 浅蓝底、蓝字、无边框，文本按域拼成 `🅢 标准 | 🅿 前端`。某个域的 pack 是 `default` → 那一段省略；域被关掉或入口开关关掉 → 那一段省略；分隔符 `|` 只连接实际显示的项。字母是 emoji 负圈大写，字体不齐时按系统字形渲染。
- **回退态**：加载中、读取失败，或有非默认覆盖但全被入口开关藏掉 → 中性灰的 `SP`，不带图标。

四域开关全关、或三域的入口开关全关时不显示入口。在四域面板里保存、绑定或切换域开关后，chip 与弹层里的域摘要即时更新，不必刷新页面；通过 `/sp` 命令或外部进程改绑定不触发即时刷新，刷新页面或切会话后反映。窄容器（≤640px）下 chip 折叠为四宫格图标：默认态留灰色图标；强调态也只留图标，用浅蓝底与蓝字区分；回退态 `SP` 不折叠。点开后可查看并切换四域的 pack。

## 域开关

落在 `$DSH_HOME/config/space-pack/space/settings.json`：

```json
{ "version": 1, "domains": { "model": true, "skill": true, "mcp": true, "plugin": true } }
```

作用域是**整台机器**（不按 profile、不按工作区）：插件是否启用是机器级概念。文件缺席时四个域全开；坏 JSON 不会被覆盖写，只降级为全开。

## 命令

一条 `/sp`，域名做参数。四个域：`mcp`、`skill`、`model`、`plugin`。

| 输入 | 行为 |
| --- | --- |
| `/sp` | 打印四个域各自的当前 pack |
| `/sp <域>` | 列出该域可见的 pack（带覆盖摘要） |
| `/sp <域> <pack 名>` | 把当前工作区绑到该 pack |
| `/sp <域> default` | 解绑 |

域被关掉时命令仍可用，但对该域的绑定会拒绝并指向设置页。

## 落盘

自有文件按宿主 `dshPath` 类别落在 `$DSH_HOME/<category>/space-pack/` 下：

```
$DSH_HOME/config/space-pack/model/     packs.json  prompts.json  workspaces.json
$DSH_HOME/config/space-pack/skill/     packs.json  groups.json   workspaces.json
$DSH_HOME/config/space-pack/mcp/       packs.json  groups.json   workspaces.json
$DSH_HOME/config/space-pack/plugin/    packs.json  groups.json   workspaces.json
$DSH_HOME/config/space-pack/space/     settings.json
$DSH_HOME/cache/space-pack/plugin/     catalog.json
$DSH_HOME/state/space-pack/logs/       bind-command.log  skill-pack-diagnose.log
```

MCP 域只在这里存 pack 策略。服务器定义、加载方式（`toolLoading`）与官方全局开关归官方 `mcp-manager`：写入 profile 的 `cordis.patch.yml` 中 `id: mcp-manager` 条目的 `servers`，面板与 `/sp mcp` 读官方 `ctx.mcpManager` 清单；`${credential:REF}` 引用的值在 `$DSH_HOME/.credentials.yaml` 的 `refs`。在 Space Pack 面板新增或编辑服务器时，明文 key/token 可以直接填：URL 的敏感 query 参数、userinfo、敏感关键字后的路径段与看起来像密钥的路径段，env / headers 中敏感名称（如 `AUTHORIZATION`、`API_KEY`）或看起来像密钥的值，以及 stdio 的 `--token 值`、`--api-key=值`、`KEY=值` 参数与看起来像密钥的路径段，保存时经官方 `credentials` 服务自动写入 `.credentials.yaml` 的 `refs`，并把配置改写为 `${credential:REF}`（`MCP_<SERVER>_<FIELD>_<KEY>`）；普通值如 `MODE=fast`、`X-Trace: trace-1` 保持明文。保存响应回填模板，官方 Settings 写入失败时回滚本次凭据改动；删除服务器或移除字段/改参数名后，自动回收不再被任何服务器配置引用的自动生成凭据（`state/space-pack/mcp/managed-credentials.json` 只记录归属，不存值）。MCP 面板底部的运行期自检来自 `/api/mcp-pack/diag` 实时读取，不再写 `state/space-pack/mcp/diag.json`；该诊断里的 `timings` 是最近 40 次服务器定义操作的耗时日志（新→旧，`save-server`/`remove-server` 含 `precheck`/`planCredentials`/`writeCredentials`/`writeSettings`/`cleanupCredentials`/`readBack` 各阶段，`servers-route` 含 `handlerMs`/`afterWriteMs`），同时以 `dsh-mcp-pack timing {...}` 写入宿主 info 日志，不含凭据值。旧 `servers.json` 与旧三档策略由一次性脚本 `scripts/migrate-mcp-to-official.mjs`、`scripts/migrate-mcp-url-secrets.mjs` 迁移。

旧路径（`$DSH_HOME/packs/` 与 `$DSH_HOME/logs/` 下的两份插件日志）在插件启动时自动复制一次：
只补新路径缺失的文件、校验字节、绝不覆盖已有新文件，全部完成后写
`$DSH_HOME/state/space-pack/migrations/home-v1.json`。旧文件不删，验收后可手工清理。

## 从旧四包迁移

1. 卸载旧包：`dsh plugin remove @dreanzy/dsh-model-pack @dreanzy/dsh-skill-pack @dreanzy/dsh-mcp-pack @dreanzy/dsh-plugin-pack`；
2. 安装本包。

旧包与新包**不要同装**：会出现五个设置页分区与五枚 chip，命令名也会撞。旧包已 `npm deprecate`，仓库里的旧包目录已删除（ADR-0024）；registry 上的 0.4.0 仍可安装。

## 状态

**0.x**：合并后的接口尚未冻结，0.2 可能调整形态（域开关的字段、chip 的省略规则）。按稳定版接线的人请先钉版本。
