# 会话清理插件（dst）spec

Status: ready-for-agent

一条 `/session-cleanup` 命令 + 一个全屏 scene，在 dst 里删除会话：单个或批量，两次 `Ctrl+D` 确认。删除动作借 archive-manager 挂在 `workspaceRegistry` 上的 `deleteSession`。动机与取舍见 [ADR-0030](../../docs/adr/0030-session-cleanup-as-own-entry.md)，术语见 [GLOSSARY.md](../../packages/dsh-session-cleanup/GLOSSARY.md)（已并入 [ADR-0039](../../docs/adr/0039-merge-cleanup-packages.md)）。

## 目标

1. 在 dst 里能删 DSH 会话——这是 dst 目前做不到的事（`/resume` 的删除键对 DSH 后端被 `!dshBackend` 排除）。
2. 支持批量：空格多选，一次删多个。
3. 不改 dsh / dst 源码。
4. 借 archive-manager 作后端，本插件只做 dst 前端。

## 非目标

- 不做归档（archive-manager 的 web 侧已有；本插件只有删除）。
- 不做跨工作区视图。
- 不做已归档会话的清理（`deleteArchivedSessions` 那条路不用）。
- 不做设置项（超时、开关在 v1 都写死）。
- 不改 `/resume` 的任何行为。

## 形态

- 包：`packages/dsh-tui-session-cleanup/`，包名 `@dreanzy/dsh-tui-session-cleanup`，一包一 entry。
- 命令：`/session-cleanup`，无参数，打开 scene。
- scene：`ctx.tuiScenes.register({ id: 'session-cleanup', component })`，由命令 `open()` 打开。
- 插件入口 `inject`: `tuiScenes`、`tuiPluginHost`、`workspaceRegistry`、`sessions`（`sessionProjections` 视需要）。

## 数据源

- 首屏：`channel.cachedSessions()`（与 `/resume` 同一份快照）。
- 刷新：`channel.listSessions()`；删除后重拉一次。
- 过滤：照抄 dst 的 `visibleWorkspaceSessions` 四道条件，再按 cwd 与**工作区范围**比较：
  1. `archived !== true`
  2. `hasPrompt !== false`（空会话：只记了启动策略、还没有真人消息）
  3. `kind.kind !== 'subagent'`（形状是对象，判成 `kind === 'subagent'` 会一条都匹配不上）
  4. 不是当前会话的 fork 祖先
- 路径比较不引 dst 内部模块（`normalizeWorkspaceCwd` 未导出）：去尾分隔符，Windows 上忽略大小写。
- 工作区来源：当前会话 `channel.sessionId` 在列表里的 `cwd`；找不到时退回 `channel.cwd`。
- 排序：最近活动降序。字段是 `SessionSummary.updatedAt`（数字毫秒，日志 mtime 与本机 last-used 的较大者）。
- 顶栏计数照 `/resume` 的口径：`N 运行中 · 共 N`，只数列表里的行。被 `/resume` 藏起来的会话不显示、不计数——一个界面两个数字，正是要消灭的困惑。

同源是硬要求：`/resume` 少一行，这里也必须少一行。不自己扫 `sessionPersistence` 目录。

## 交互

| 键 | 行为 |
| --- | --- |
| `↑` / `↓` | 移动焦点（不改变选择集） |
| 直接打字 | 过滤；`Backspace` 删字符 |
| `空格` | 切换当前行选中，焦点下移一格 |
| `Ctrl+D` | 无选中 → 对焦点行进入**待删态**；有选中 → 对选择集进入待删态 |
| 待删态下 `Ctrl+D` | 执行删除 |
| 待删态下 `esc` / 其他任意键 / 10 秒无操作 | 退出待删态，复原 |
| 鼠标点一行 | 聚焦该行并切换选中（受保护行不响应） |
| 鼠标悬停一行 | 铺 dst 的 `userMessageBackgroundHover` 底色，表示可点 |

视觉照 dst 的两个契约：`components/design-system/ListItem.js`（悬停底色 `userMessageBackgroundHover`、可点行）与 `components/sessions/SessionListRow.js`（会话行）：

- 焦点 `❯` 用 `success`（非焦点 `subtle`），标题 `bold`。
- **选中是两行一起变色**：标题行与描述行都随焦点走 `success`，描述行非焦点时 `dimColor`。
- **删不掉的行永远红**：当前 / 运行中 / 被占用三者的状态格、标题、徽标一律 `error`，焦点不会把它们染绿。dst 只给「占用」上红，因为那一屏的语义是「进不去」；这一屏的语义是「删不掉」，三种都删不掉，红得一致才说得通。
- 悬停底色 `userMessageBackgroundHover` **只在非焦点行**铺：焦点行已经是绿的，再铺底色会让「键盘选中」与「鼠标划过」看起来一样。
- 已选 `✓` 用 `success`；描述行非焦点时用 dim。
- 状态格恒占一列：占用 `⊘`（`error`）、运行中 `✽`（`suggestion`）、其余 `∙`。
- 受保护原因紧跟标题，与 dst 同形：`占用 pid 63968`、`当前`；不做整行暗化——dst 也不暗化。
- fork 用 `⑃`（`planMode`），子代理 `⑂` 不会出现（已在列表层排除）。
- 标题图标 `▣` 与标题本身用 `remember` 色（`SessionSupervisor.js:499`）。

待删态文案必须包含：

1. 总数：`将删除 5 个会话`
2. 被过滤隐藏的数量（若 > 0）：`其中 2 个被过滤隐藏`
3. 前 3 个名字，多了以 `…` 结尾

## 守卫

三道，都在进入待删态之前生效。被拦下的行显示原因，不可选中。

1. **当前会话**：scene 打开时绑定的会话 id。删它会抽掉正在用的日志。
2. **运行中的会话**：`ctx.get('sessions').get(id)` 存在且 `agent.busy === true` / `status === 'running'` / `session.running`。
3. **被占用的会话**：手读 `%USERPROFILE%\.dsh-tui\session-mounts.json`，取本进程 pid 之外仍活着的 owner（`process.kill(pid, 0)`）。

> **降级口径**：读不到 ledger 时不阻断删除，只在行上标 `?未知`。这是 best-effort 守卫，记录方式见下文「已知局限」。
> 判活跟随 dst 的口径：宁可误判为占用（删不掉），也不误判为空闲（删坏）。

## 执行与失败

- 串行：`for` 循环逐条 `await`。archive-manager 的 `deleteSession` 内部已有 `enqueueOperation`，并发只会堆积。
- 单条失败不中断，收集 `{ id, name, reason }`。
- 执行中：底部一行 `删除中 3/8`，键盘除 `esc` 外全部忽略；`esc` 在删除中**无效**（避免留下半删状态）。
- 结束后：`成功 6 / 失败 2`，失败项列出名字与原因（原因取异常的 `message`，截断到 200 字符）。

## 退出与刷新

- 全部成功 → `close()` 回对话 + toast `已删除 N 个`。toast 走 `ctx.tuiToast.show`；服务缺失时静默（删除已经落定，不该因为通知不出去而回滚）。
- 有失败 → 停在 scene，显示失败清单；`esc` 退出。
- 退出前重拉一次列表（有失败时用得上）。

## 后端缺失

`ctx.get('workspaceRegistry')?.deleteSession` 不是函数时（archive-manager 没装 / 被禁用 / patch 没生效）：

- 命令照常注册、照常可发现。
- scene 打开后顶部红字：`后端不可用：archive-manager 的 deleteSession 未挂载`。
- 所有删除键禁用；列表照常可看。

不静默消失，也不退回 `channel.deleteSession`（那条路对 DSH 后端是死的）。

## 文案与 i18n

zh / en 两份，跟随 dst 的 locale，`/lang` 切换立即生效。命令描述走 `cmd-desc-session-cleanup` 的形制，与现有插件一致。

## 包结构

```
packages/dsh-tui-session-cleanup/
├── package.json        dsh.bundle.patch + engines（dsh >=0.2.2-rc.1 <0.3.0-0）
├── cordis.patch.yml    insert 一条 entry
├── GLOSSARY.md
├── src/
│   ├── index.ts        插件入口：命令注册 + scene 注册
│   ├── scene.ts        全屏列表（不用 JSX：只经注入的 React 建元素）
│   ├── guards.ts       三道守卫
│   ├── listing.ts      取列表 + 工作区过滤 + 排序
│   └── i18n.ts         zh/en
└── test/
```

## 验收判据

已由包内测试覆盖（22 条，`node --test --test-isolation=none test/`）：

1. `apply` 在三种降级下都不抛、命令照常注册并回报 error：服务全缺（假 ctx 的 `get` 抛错版）、scene 注册被拒、`open` 返回 false。
2. 列表：同工作区、排除子代理、按 `updatedAt` 倒序、查询同时匹配标题与 id、空标题用 id 前 8 位兜底。
3. 守卫：三道优先级（当前 > 运行中 > 占用）、账本解析对坏数据的三种形态、读不到账本时不阻断。
4. 文案：占位符替换、缺语言回退英文、语言探测的优先级。

需要手动（dst 是交互式全屏，自动驱动会违反「终端只允许 TUI 写」）：

5. `/session-cleanup` 能打开 scene，列表条数等于 `/resume` 同一工作区的条数。
6. 用**临时会话**验证单删与批量：两次 `Ctrl+D` 生效，`esc` / 别的键 / 10 秒超时都能退出待删态。
7. 受保护行不可选中（当前会话、运行中、另一终端占用的会话）。
8. `/resume` 行为零变化（同一个会话列表、同样键位）。

## 已知局限

- **端到端是手动的**：原因见上；`dsh --profile dsh-tui --dump-config` 能静态确认 entry 与 inject 进了组合树，但那不证明插件在真实 cordis 里 apply 成功——这一步只有起 dst 才知道。
- **占用检测读私有文件**：`%USERPROFILE%\.dsh-tui\session-mounts.json` 不是 dst 的公开契约（`package.json` exports 里没有 `sessionMounts`）。路径或形状变了，守卫会静默失效。已登记为 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 的 `tui-session-mounts-occupancy`（`fragile`），判据与退役条件在那一条里。
- 待删态 10 秒是写死的，无配置。
- 只处理一个工作区，跨工作区清理要反复进出。
