# @dreanzy/dsh-attachment-cleanup

DSH 的附件存储不回收：会话删掉后图片仍留在 `~/.dsh/attachments`。本插件把**没有任何会话引用**的附件对象搬进 `~/.dsh-cleanup/<批次>/`，并按天数回收批次目录。它不删活区数据，只搬移；把批次目录剪回去即复原。

官方包没有清理入口，也不该有——本插件不动 `@deepseek-ai/dsh-attachment-local`，升级不受影响。

## 用法

| 输入 | 行为 |
| --- | --- |
| `/attachment-cleanup` | 状态：两个天数、提醒开关、上次清理日、批次目录清单。不扫描，毫秒级 |
| `/attachment-cleanup now` | **立即返回**，后台扫描 → 搬孤儿 → 删超期批次；进度写 TUI 底栏，跑完打 `/attachment-cleanup` 看结果 |
| `/attachment-cleanup set clean 7` | 清理天数 |
| `/attachment-cleanup set destroy 30` | 销毁天数 |
| `/attachment-cleanup set remind on` | 提醒开关（`on` / `off`） |
| `/attachment-cleanup status` | 与无参同效 |

dsh-tui 里 `/attachment-cleanup` 后面有补全树：`now` / `set` / `status` → `set` 下挂 `clean` / `destroy` / `remind` → 再下一层是 `0/7/14/30/90`（`remind` 下是 `on`/`off`）。

## 两个天数 + 一个开关

| 项 | 默认 | 语义 |
| --- | --- | --- |
| 清理天数 | 30 | 对象 mtime 距今天的**日历日数 > 它**才算孤儿。`0` = 今天以前全算超期 |
| 销毁天数 | 30 | 批次目录日期距今天数 **> 它**才整批销毁（不可逆） |
| 提醒开关 | 开 | 上次清理日距今天数 **≥ 清理天数**时提醒。关掉则三个面都不出声；清理天数为 `0` 时开关不生效 |

提醒三个面：命令回执、GUI toast（每天最多一次）、dsh-tui 底栏。底栏是**一格**，按优先级显示此刻最该看的东西：

| 时刻 | 底栏 |
| --- | --- |
| 扫描中 | `附件 扫描 42%`（accent，一按 `now` 就出现 0%） |
| 刚跑完 10 秒 | `附件 搬3个` / `附件 无孤儿` |
| 到期 | `附件 18d`（warning） |
| 未到期 | 字段不存在（不打扰） |

> [!NOTE]
> 未到期时字段被清掉，所以 `/settings → dsh-tui → 底栏设置` 里那段时间看不到这一项的开关——DST 只列**此刻存在**的字段。想让它常驻就得常年占一格，两者互斥，取舍见 [ADR-0029](../../docs/adr/0029-attachment-cleanup-rename-and-remind-switch.md)。

## 判定口径

- **strong**：日志里 `"attachmentId":"sha256:<64hex>"` —— 真实引用，绝不搬。
- **suspect**：正文里出现裸 `sha256:<64hex>`（打印过的路径、工具输出）—— 也不搬。
- **孤儿** = 两者都不命中，且 mtime 超过清理天数，且不在 1 小时安全垫内。

任一引用源读不出来（`$DSH_HOME/sessions`、`storages`、`cache`）就整次中止、零移动、不更新上次清理日。没有 `--force`。

> [!WARNING]
> 孤儿判定宁可保守。少搬是浪费磁盘，多搬是会话报 `ATTACHMENT_CORRUPT`。

## 目录布局

```
~/.dsh-cleanup/
├─ settings.json                      两个天数、提醒开关、上次清理日、上次提醒日
├─ last-run.json                       上一轮清理的摘要（`/attachment-cleanup` 状态行读它）
├─ .cleanup.lock                      清理与写设置的跨进程锁
└─ 2026-12-08T16-40-00/               一个批次
   ├─ journal.json                    搬了什么、多少字节、判定口径
   └─ attachments/v1/objects/bb/<hex> 相对 $DSH_HOME 的路径原样保留
```

## 为什么 `/attachment-cleanup now` 不等结果

全量扫描本机 7 秒上下，而命令回执要等 handler 返回——那 7 秒界面完全没有反馈，看起来像卡死。所以它立即回一句「已开始」，然后：

1. 扫描进度写进 dsh-tui 底栏：`附件 扫描 42%`；
2. 跑完把结果顶到底栏 **10 秒**：`附件 搬3个·销毁1`（没搬没销毁时是灰字 `附件 无孤儿`），随后恢复成日常状态——未到期就整格清空；
3. 细节留在 `last-run.json`，想细看再打一次 `/attachment-cleanup`，状态行会写「上次清理：2026-12-08（搬了 3 个 / 1.2 MB，销毁 1 个批次，7.2 秒）」。

名字不合 `YYYY-MM-DDTHH-mm-ss` 的目录（例如旧脚本留下的 `attachments/`）不是批次，**永不自动删**，`/attachment-cleanup` 会单独列出来。

恢复（把整批剪回活区）：

```powershell
robocopy $env:USERPROFILE\.dsh-cleanup\2026-12-08T16-40-00 $env:USERPROFILE\.dsh /E /MOVE
```

## 性能

本机 2026-12 实测：2310 个日志文件 / 1733 MB 文本 / 1848 个附件对象，全量扫描 **6.5 秒**（Node 26）。扫描成本随会话日志线性增长，所以本插件**不做自动清理**——只在提醒到期时提示，由你决定什么时候付这 6.5 秒。理由见 [ADR-0028](../../docs/adr/0028-attachment-cleanup-move-and-remind.md)。

## 限制

- GUI toast 需要客户端插件；改 `client/*.js` 后要重新构建（`pnpm build:client`）。
- 宿主没有通用通知服务，toast 是本插件自己画的 `shell.overlay`。
- 当前宿主没有 `tuiStatus` / `tuiCommandTrees` 时对应功能静默降级，命令照常可用。

## 验证

```powershell
pnpm test                       # 单测：判定、天数、搬移、journal、命令解析、装配冒烟
node scripts/e2e-cleanup.mjs        # 隔离 profile 端到端：真实装包、起服务、打提醒路由
```

`e2e-cleanup.mjs` 会自建 profile、装包、起 web 服务、断言 12 条（含「同一天不重复提醒」「设置落在 `DSH_CLEANUP_ROOT`」），跑完清理，不碰 `~/.dsh` 与 `~/.dsh-cleanup`。

未自动验证的两项：**GUI toast 的肉眼效果**（深浅色、遮挡、热区）与 **dsh-tui 的底栏字段与补全树**——两者都要真实宿主界面才能看，只在隔离 profile 里验到「注册不抛、契约字段对得上」。
