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

## 设置页

设置 → **Space Pack**。顶部四个 tab，顺序是「启用的域优先，组内 模型 > 技能 > MCP > 插件」，默认选中第一个。每个 tab 里就是原来那个域的一整页（分包 / 开关 / 工作区）。

**关闭的域仍然可以点开配置**，只是不生效：关掉的是生效面（提示词段、工具、拦截，以及该域的 `/sp` 子命令），不是配置面。

## chip

输入栏右侧只有一枚 chip，文本按域拼：

- 某个域的 pack 是 `default` → 那一段省略；
- 某个域被关掉 → 那一段省略；
- 全默认 → 显示 `Space Pack`。

例：`🅼模型pack|🅢技能pack|🅲mcp pack|🅿插件pack`（字母是 emoji 负圈大写；字体不齐时按系统字形渲染）。点开是四域当前绑定的只读清单。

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
$DSH_HOME/config/space-pack/mcp/       packs.json  groups.json   workspaces.json  servers.json
$DSH_HOME/config/space-pack/plugin/    packs.json  groups.json   workspaces.json
$DSH_HOME/config/space-pack/space/     settings.json
$DSH_HOME/cache/space-pack/plugin/     catalog.json
$DSH_HOME/state/space-pack/mcp/        diag.json
$DSH_HOME/state/space-pack/logs/       bind-command.log  skill-pack-diagnose.log
```

旧路径（`$DSH_HOME/packs/` 与 `$DSH_HOME/logs/` 下的两份插件日志）在插件启动时自动复制一次：
只补新路径缺失的文件、校验字节、绝不覆盖已有新文件，全部完成后写
`$DSH_HOME/state/space-pack/migrations/home-v1.json`。旧文件不删，验收后可手工清理。

## 从旧四包迁移

1. 卸载旧包：`dsh plugin remove @dreanzy/dsh-model-pack @dreanzy/dsh-skill-pack @dreanzy/dsh-mcp-pack @dreanzy/dsh-plugin-pack`；
2. 安装本包。

旧包与新包**不要同装**：会出现五个设置页分区与五枚 chip，命令名也会撞。旧包已 `npm deprecate`，仓库里的旧包目录已删除（ADR-0024）；registry 上的 0.4.0 仍可安装。

## 状态

**0.x**：合并后的接口尚未冻结，0.2 可能调整形态（域开关的字段、chip 的省略规则）。按稳定版接线的人请先钉版本。
