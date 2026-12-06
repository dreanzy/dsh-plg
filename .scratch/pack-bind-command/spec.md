# 工作区绑定命令

## 背景

四个 pack 插件（skill / plugin / mcp / model）的策略面板是 Web 客户端面板，TUI 那一侧的面板接口是另一套（`tuiPanels.register`），所以 TUI 里看不到这些面板。用户在终端里换工作区的 pack，目前只能手改 `$DSH_HOME/packs/<领域>/workspaces.json`。

DSH 的命令注册表（`ctx.commands`）是两端共用的：TUI 把注册表命令并进 `/` 菜单与 `?` 帮助，Web 也一样。本特性把「改当前工作区的绑定」做成四条斜杠命令。

## 目标

1. `/pack-skill`、`/pack-plugin`、`/pack-mcp`、`/pack-model`：不带参数时弹出选择面板列出本工作区可见的 pack，选中即绑定。
2. 带参数时直接绑定，不弹面板；参数为 `default` 时解绑。
3. 写入沿用各包既有的 `applyCommands` 事务，写完立刻跑各包自己的生效动作。
4. 没有命令服务/问答服务的进程（headless）仍能装配，命令缺席或退化成文本列表。

## 不做

- 不做单条 `/pack <领域>` 命令。同层重名注册会抛错，一条命令只能由一个包拥有，跨包分派会把四个包重新粘成一个（见 [ADR 0004](../../docs/adr/0004-pack-over-workspace-layer.md)）。
- 不做 pack 生命周期命令（新建/改名/删除/复制）。删除不可逆，面板专门设计了「删除的确认态」，命令里没有那道防线。列表里看到没有合适的 pack 时，去面板建。
- 不做逐项开关命令。项级决定属于 pack 内部，面板才是它的编辑面。
- 不在 TUI 里注册 `tuiPanels` 面板。一套状态两套 UI 会分叉。
- 不新增 npm 依赖。

## 术语

**绑定命令（Bind command）**：
把某领域的工作区绑定改到指定 pack 的斜杠命令，一个领域一条。

**选择面板（Question panel）**：
命令向用户要一个结构化答案时弹的那层，答复走 DSH 问答服务（`ctx.userQuestions`）。选中即作答，取消即中止整条命令。

## 通用设计

### 命令面

| 命令 | 领域 | 写入文件 |
| --- | --- | --- |
| `/pack-skill` | skill | `packs/skill/workspaces.json` |
| `/pack-plugin` | plugin | `packs/plugin/workspaces.json` |
| `/pack-mcp` | mcp | `packs/mcp/workspaces.json` |
| `/pack-model` | model | `packs/model/workspaces.json` |

语法（四条一致）：

| 输入 | 行为 |
| --- | --- |
| `/pack-skill` | 弹选择面板 |
| `/pack-skill <pack 名>` | 直接绑定 |
| `/pack-skill default` | 解绑（与绑到 default 等价，落盘不留键） |

描述用英文（进 `/` 菜单与 `?` 帮助，与 TUI 内置命令一致），结果文本用中文。`input.hint` 给 `[pack name]`。

### 目标工作区

一律取 `header.cwd`（`@dreanzy/dsh-pack-core` 的 `cwdFromAgent`），不读 `workingDirectory` 投影。理由：绑定键、面板 chip、模型侧求值读的都是它；读投影会让命令改到另一个目录，而面板显示没变。

结果文本里必须打印实际被写的路径，避免「我 cd 过，怎么绑的是旧的」。

### 列表内容

面板选项（`AskUserQuestionOption`）：

- `label`：pack 名，逐字等于 pack 的 `name`（label 是答案值，不能带修饰）。
- `description`：`当前` 或 `默认` 标记 + 该 pack 相对 default 的覆盖条数（如 `关闭 3 项 / 开启 1 项`）。
- 顺序：当前绑定的 pack 第一，其余按名字，`default`（解绑）最后。

`default` 的 label 用 `default` 而不是中文名，因为它是保留 id。

### 选择面板的调用

```ts
ctx.userQuestions.ask({
  agent,                                        // 命令 handler 带来的接收 agent
  ...(signal === undefined ? {} : { signal }),  // handler 有中止信号就透传
  questions: [{ id: 'pack', header: '绑定 <领域>', question: '<cwd> 用哪个 pack？', options }],
})
```

必须带 `agent`：Web 端只把带存活 agent 的请求路由给随产品交付的回答者；不带 agent 的请求在 Web 里可能无人接。

答案处理：

- `selected[0]` 是 pack 名 → 继续绑定。
- `selected` 为空且无 `custom`（用户跳过）→ 按取消处理。
- `custom` 非空 → 按名字解析，解析不到就报「没有名为 X 的 pack」。
- 抛 `ASK_CANCELLED` / `ASK_ABORTED` → 输出「已取消，绑定未改动」，退出码为 error 结果但不写盘。

### 降级

探测 `ctx.get('userQuestions')` 拿不到服务，或 `ask()` 报 `NO_PROVIDER`：

- 打印编号列表（`1. 美术（当前）— 关闭 3 项`）与一句「用 `/pack-skill <名字>` 绑定」。
- 不报错、不写盘。

### 生效边界

绑定写完之后必须走各包自己的生效动作，否则「命令说改了、会话里没变」。

| 领域 | 写后动作 | 当前会话是否立即生效 |
| --- | --- | --- |
| skill | `reapply()` | 是（遮蔽注册/释放） |
| plugin | `reapply()` | 是（工具掩码与提示词段重建） |
| mcp | `state.refresh()` → `reconcileAll()` → `gate.reconcile()` → `syncMounts()` | 是（可能触发重连） |
| model | `syncDefaultModel()` + `refreshBlankSessions()` | 否：只影响新会话与之后派发的子智能体 |

model 领域的结果文本要多一句「当前会话的模型不变，新会话生效」。

### 落点

`@dreanzy/dsh-pack-core` 新增 `bindCommand.ts`：一个 `registerBindCommand()`，吃下列参数，负责解析、面板、`default` 解绑、报错措辞、结果文本、可选命令树注册。

```ts
interface BindCommandSpec {
  readonly ctx: unknown                       // 宿主 ctx（取 commands / userQuestions / 注册树）
  readonly domain: 'skill' | 'plugin' | 'mcp' | 'model'
  readonly command: string                    // 'pack-skill' 等
  readonly title: string                      // 面板标题与结果文本用
  readonly loadState: (cwd: string | null) => Promise<BindView>
  readonly bind: (cwd: string, packId: string | null) => Promise<void>
  readonly summary: (packId: string) => string  // 覆盖条数；不实现则省略
}
```

`BindView` 至少含 `{ binding: string | null, packId: string, packName: string, packs: readonly { id, name, builtin }[] }`。

四个包各在 `apply()` 里加一段可选嵌套注入：

```ts
context.inject(['commands'], () => { registerBindCommand({...}) })
```

不要加进 `export const inject`：headless 与测试 profile 没有命令服务，声明成硬依赖会让插件起不来（与 `connection` 的处理一致）。

### 补全树（可选增强）

探测到 `tuiCommandTrees`（第三方 TUI 的 host 服务）时，为四条命令各注册一棵树：`children(['/pack-skill', '<前缀>'])` 返回 pack 名候选，`descriptions` 给中文说明。探测不到就跳过，不影响命令本身。

这层是**脆弱依赖**：该服务不是 DSH 官方接口。实现时必须往 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 加一条，写明 `probe`（服务存在性与 `register` 形状）与 `unblocksWhen`（官方命令补全接口落地）。

## 验收

单测（每包各一份，走 core 的纯函数与各包 handler）：

1. 无参 → `ask()` 的 options 等于本工作区可见 pack 集合，`default` 在最后，当前绑定带标记。
2. 带参 → 写入 `workspaces.json`，且调用了该包的写后动作。
3. `default` → 解绑，落盘不留键。
4. 未知名字 → 不写盘，输出含名字的报错。
5. 无 `userQuestions` → 打印编号列表，不抛错。
6. 用户跳过 / `ASK_CANCELLED` → 不写盘，输出「已取消」。
7. 目标路径取 `header.cwd`：造一个 `workingDirectory` 投影与 `header.cwd` 不同的 agent，断言写的是后者。

端到端（`pnpm e2e`）：

1. 隔离 profile 里四个命令都出现在 `commands.list()`。
2. 直接调 handler 绑定 → `workspaces.json` 出现该键；再调一次 `default` → 键消失。

变异（`pnpm mutation`）：至少两条真会出错的变异——把绑定写到 `packs.json`；把 `default` 当成普通 pack 写入。

## 风险与未验证

1. **中文 pack 名**：面板 label 与补全树都直接塞中文。TUI 的补全 token 过滤器（`isCommandCompletionToken`）只作用于本地命令分支，插件树不经它；但中文在补全里插入是否顺滑未实机验证。
2. **命令执行期弹面板**：代码路径成立——TUI 在 host 侧注册 `user-questions/request` 瀑布，owner 是当前 channel（带 `agentId`），请求带当前 agent 即命中；UI 侧 `Chat` 无条件渲染 `AskUserQuestionPanel`，不看回合状态。尚未实机跑通。
3. **TUI 版本差**：旧版走 `registerProvider` 单席位，新版走瀑布。命令只调 `ask()`，两条路都在，无需分支。
4. **命令期取消**：用户 Esc 后必须保证零落盘。这条要在单测里钉死（第 6 条）。
5. **四包各自加命令**：命令注册表同层重名会抛错。四条名字互不相同，但如果将来有人再加一条 `pack-*`，得先查这里。
## 变更记录

2026-12-06（0.2.0）：本规范的目标 1 作废。四条命令 `/sp-skill`、`/sp-plugin`、`/sp-mcp`、`/sp-model` 已合并为一条 `/sp <域> <pack>`，无参不再弹选择面板，而是打印四域现状。合并后「四个包各持 owner」的约束消失（ADR-0023），单命令分派成为包内路由。决定与取舍见 [ADR-0025](../../docs/adr/0025-single-sp-command.md)；本文件的历史内容保留，作为当时决策的记录。
