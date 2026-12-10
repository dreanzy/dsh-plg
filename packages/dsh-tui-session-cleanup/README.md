# @dreanzy/dsh-tui-session-cleanup

在 dsh-tui（dst）里删除会话：单个或批量，两次 `Ctrl+D` 确认。补的是 dst 缺的那一格——DSH 内核不是 `AgentBackend`、没有会话 catalog，所以 `/resume` 对 DSH 会话根本没有删除入口。

删除动作不自己实现，借已装的 Archive Manager：它把 `deleteSession` 挂在 `workspaceRegistry` 上，本插件只做前端。

## 前置

profile 里必须装着 `@michengai/dsh-archive-manager`（1.6 以上）。它没装、被禁用、或 patch 没生效时，`/session-cleanup` 照常能打开，但顶栏会红字写「后端不可用」，所有删除键拒绝执行。

## 用法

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

**删除是永久删除**：会话日志目录、spill、子代理子会话、投影缓存一起消失，没有回收站。

## 受保护会话

三类行删不掉，状态格与标题一律红色：

- **当前**：本终端正绑定的会话。
- **运行中**：本进程内 agent 还在跑的会话。
- **占用**：另一个 dst 终端 mount 着的会话（行上显示 `占用 pid N`）。两个进程往同一份追加日志里写会永久毁掉 transcript。

删前会**重读一次占用账本**：待删态最多挂 10 秒，这期间别的终端可能刚把某个会话挂上；被挡下的会计入失败清单，而不是照删。

## 边界

- **只处理一个工作区**：当前会话所属的那个，顶栏写着路径。跨工作区清理要反复进出。
- **列表与 `/resume` 同源**：空会话（还没发过言）、已归档、当前会话的 fork 祖先都不显示。`/resume` 少一行，这里也少一行——两个界面数字不一致比少几条更糟。
- **批量没有条数上限**：一次选 100 个就是 100 次串行删除，中途无法中止（`esc` 在删除中无效，避免留下半删状态）。
- **删除走 host 权限**，绕过 dsh 的 sandbox：`read-only` 权限模式下也拦不住。
- **占用检测读私有文件** `~/.dsh-tui/session-mounts.json`，不是 dst 的公开契约。它变了守卫会静默失效，已在 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md) 登记为 `tui-session-mounts-occupancy`。
- **命令描述不跟 `/lang`**：`/` 菜单里那句话是注册时给的字符串，scene 内的文案才是每次打开重读语言的。
- 只做删除，不做归档。归档请用 Archive Manager 的 Web 端。

## 为什么不用 `/resume`

`/resume` 的删除键写成 `!dshBackend && Ctrl+D`，原因在后端：删除走 `channel.deleteSession` → `AgentBackend.catalog.delete`，而 DSH 没有 catalog。插件也进不去那个屏幕——命令名 locals 优先、`SessionSupervisor` 是内置 screen、`tuiShortcuts` 在 session browser 打开时不匹配。取舍与替代方案见 [ADR-0030](../../docs/adr/0030-session-cleanup-as-own-entry.md)。
