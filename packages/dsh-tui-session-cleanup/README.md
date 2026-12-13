# @dreanzy/dsh-tui-session-cleanup

在 dsh-tui（dst）里删除会话。补的是 dst 缺的那一格——DSH 内核不是 `AgentBackend`、没有会话 catalog，所以 `/resume` 对 DSH 会话根本没有删除入口。

两条命令，同样的删除通道，不同的颗粒度：

| 命令 | 作用 | 范围 |
| --- | --- | --- |
| `/session-cleanup` | 按会话逐条挑、批量删 | 当前工作区，与 `/resume` 同源 |
| `/session-blank-cleanup` | 按工作区清**空会话** | 跨工作区，只收满 7 天没动过的 |

删除动作不自己实现，借已装的 Archive Manager：它把 `deleteSession` 挂在 `workspaceRegistry` 上，本插件只做前端。

## 前置

profile 里必须装着 `@michengai/dsh-archive-manager`（1.6 以上）。它没装、被禁用、或 patch 没生效时，两条命令都照常能打开，但顶栏会红字写「后端不可用」，所有删除键拒绝执行。

## `/session-cleanup`

TUI 里输入 `/session-cleanup`。

| 键 | 行为 |
| --- | --- |
| `↑` / `↓` | 移动焦点 |
| 直接打字 | 过滤（标题与 id） |
| `Backspace` | 删字符 |
| `空格` | 切换当前行选中，焦点下移一格 |
| `Ctrl+D` | 进入待删态（无选中 → 焦点那一行；有选中 → 全部已选） |
| 待删态下 `Ctrl+D` | 执行删除 |
| 待删态下 `esc` / 其他任意键 / 10 秒无操作 | 取消，复原 |
| `esc`（列表态） | 退出 |
| 鼠标点一行 | 聚焦并切换选中（受保护行不响应） |
| 鼠标悬停一行 | 铺底色，表示可点 |

待删态文案会写清：将删几个、其中几个被当前过滤隐藏、前三个名字。被过滤隐藏的已选项照样会删——选择集不受过滤影响。

## `/session-blank-cleanup`

清**空会话**：只写了启动策略、从未有过 `user/message` 的会话。本机实测它们占全部会话的 36%，一个 700 字节左右，散在三十来个工作区。

一屏一行一个工作区，不是一行一个会话——几百个空会话逐条列出来没人看得完：

```
▣ 空会话清理  只删满 7 天没动过的 · 跨工作区   24 个工作区 · 212 个 · 160 KB
❯ TsProjects\dsh-plg      60 个 ✓
  最旧 11-23 · 45 KB
  Learnings\dsh           56 个 ✓
  最旧 11-07 · 41 KB
──────────────────────────────
另有 282 个空会话未满 7 天，本次不动
```

| 键 | 行为 |
| --- | --- |
| `↑` / `↓` | 移动焦点 |
| `空格` | 切换整个工作区的选中 / 取消 |
| `O` | 选中 / 取消底部的**孤儿投影**行（默认不选，见下一节） |
| `Ctrl+D` | 进入待删态（写明将删几个、多大、涉及几个工作区） |
| 待删态下 `Ctrl+D` | 执行删除 |
| 待删态下其他键 / 10 秒无操作 | 取消 |
| `esc`（列表态） | 退出 |
| 鼠标点一行 | 聚焦并切换选中 |

与 `/session-cleanup` 的三处不同：

1. **打开即全选**，`空格` 用来取消不想清的工作区。
2. **跨工作区**，不按当前会话的目录过滤。
3. **删完留屏**：列表刷成 0 行，底部显示「已删除 N 个空会话（X KB）」，自己按 `esc` 走。`/session-cleanup` 仍是成功即 toast + 关闭。

**7 天门槛**：只收 `updatedAt` 超过 7 天的空会话。未满阈值的只在底部提示个数，没有强制清理的开关。这个口径在 dst 里含 `~/.dsh-tui/last-used.json` 的 MRU 记账，所以只会「多留」，不会「少删」——已在 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 登记为 `tui-session-summary-updated-at`。

**分批**：每 10 个让出 50ms。archive-manager 的 `deleteSession` 一次发一条 `api-session/removed`，包内没有节流（1.6.0 已核）；一次删两百个不节流会把渲染层的侧栏打崩（archive-manager #142 的 React #185）。

**源头的漏还没堵**：dst 每次启动与 `/new` 都会新建一个空会话（[dsh-TUI#2228](https://github.com/ccch1mneyyy/dsh-TUI/issues/2228)），所以这条命令是定期要重跑的，不是一次性的。

## 孤儿投影清理（同一个屏里的 `O`）

同一屏底部固定一行：

```
   O 孤儿投影   527 条 · 22 MB
     会话已不在、缓存行还在（纯缓存，删了只多一次冷读重放）
```

按 `O` 选中它，它就和选中的空会话一起进入待删态；不按就完全不参与。**默认不选**——删它是另一类操作。

**孤儿投影是什么**：`<DSH_HOME>/storages/session_projcache/sessions/` 下每个会话一份的投影缓存行，而对应的会话已经不在了。清理前本机实测 527 条 / 22 MB，比空会话占的空间大五十倍——历史上凡是没走 `deleteSession` 的删除（手工删目录、旧工具）都会留下它，内核自己从不回收。

**为什么敢删**：内核把这个包写成 `a fold shortcut, never an authority`——它只是重放的加速缓存，`ver` 不匹配就丢弃重算。删掉的行最坏让下次冷读多花一点重放时间，不会丢任何对话内容。

**走哪条通道**：优先 `sessionProjectionCache.requireTable().delete(key)`（同时清内存与磁盘）；这个成员是 private，取不到时退回直接删 per-record 文件。两条路都已在 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 登记为 `projcache-per-record-layout`。

它**不依赖 archive-manager**：后者没装或被禁用时，空会话删不了，但孤儿投影照样能清。


## 受保护会话

两类命令共用同一套守卫。三类会话删不掉：

- **当前**：本终端正绑定的会话。
- **运行中**：本进程内 agent 还在跑的会话。
- **占用**：另一个 dst 终端 mount 着的会话（行上显示 `占用 pid N`）。两个进程往同一份追加日志里写会永久毁掉 transcript。

`/session-blank-cleanup` 里受保护的会话不阻断整行——组行上标 `N 个受保护`，删除时跳过它们。删前会**重读一次占用账本**：待删态最多挂 10 秒，这期间别的终端可能刚把某个会话挂上；被挡下的会计入失败清单，而不是照删。同一次复查里也会**重新列一遍会话**，把「这 10 秒内刚有人发言」的会话剔掉（显示 `已经有对话了，跳过`）——候选集不会一直有效，删除是不可逆的。

## 边界

- **删除是永久删除**：会话日志目录、spill、子代理子会话、投影缓存一起消失，没有回收站。
- `/session-cleanup` **只处理一个工作区**：当前会话所属的那个，顶栏写着路径。跨工作区清空会话请用 `/session-blank-cleanup`。
- `/session-cleanup` 的**列表与 `/resume` 同源**：空会话、已归档、当前会话的 fork 祖先都不显示。`/resume` 少一行，这里也少一行——两个界面数字不一致比少几条更糟。这条契约**只约束这一条命令**。
- `/session-blank-cleanup` 的候选来自 dst 的 `SessionSummary.hasPrompt`，与 `/resume` **不同源**（`/resume` 恰好把空会话过滤掉了）。日志读不全的会话会被 dst 判成「有 prompt」，因此不会进候选。
- **批量没有条数上限**：一次选 200 个就是 200 次串行删除，中途无法中止（`esc` 在删除中无效，避免留下半删状态）。
- **删除走 host 权限**，绕过 dsh 的 sandbox：`read-only` 权限模式下也拦不住。
- **占用检测读私有文件** `~/.dsh-tui/session-mounts.json`，不是 dst 的公开契约。它变了守卫会静默失效，已在 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 登记为 `tui-session-mounts-occupancy`。
- **命令描述不跟 `/lang`**：`/` 菜单里那句话是注册时给的字符串，scene 内的文案才是每次打开重读语言的。
- 只做删除，不做归档。归档请用 Archive Manager 的 Web 端。

## 为什么不用 `/resume`

`/resume` 的删除键写成 `!dshBackend && Ctrl+D`，原因在后端：删除走 `channel.deleteSession` → `AgentBackend.catalog.delete`，而 DSH 没有 catalog。插件也进不去那个屏幕——命令名 locals 优先、`SessionSupervisor` 是内置 screen、`tuiShortcuts` 在 session browser 打开时不匹配。取舍与替代方案见 [ADR-0030](../../docs/adr/0030-session-cleanup-as-own-entry.md)，空会话这条命令的范围取舍见 [ADR-0037](../../docs/adr/0037-blank-session-cleanup-command.md)。
