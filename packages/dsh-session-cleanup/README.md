# dsh-session-cleanup

一条命令管两件事：删会话、删孤儿附件。`/session-cleanup` 与短名 `/sc` 行为逐字一致。

```
/session-cleanup session         清理会话：一次选一个或多个，两次 Ctrl+D 确认
/session-cleanup blank-session   清理空会话：满 N 天没动过，所有工作区
/session-cleanup attachment      清理图片：先检查，再挑要清的
/session-cleanup status          查看状态：只显示，什么都不改
```

无参数等同 `status`。旧写法 `now` / `set` / `settings` 已删除，四项设置在 dst 的 `/settings` 里改。

## 三个屏

- **会话**（`session`）：当前工作区，按 `/resume` 同一份列表，四道过滤照抄。受保护会话（当前 / 运行中 /
  被其他终端占用）在进入待删态前就拦下并标红。
- **空会话**（`blank-session`）：按工作区分组，只收满 `blankDays`（默认 7 天）没动过的，跨工作区。
  底部一行孤儿投影（会话已不在的缓存行），按 `O` 才纳入待删集。
- **附件**（`attachment`）：打开即后台扫描（基线约 6.5 秒 / 2000+ 文件），屏内报进度、`esc` 可取消；
  扫完默认全选候选，空格取消，`Ctrl+D` 两次删除。删除**不可回滚**。

三屏同构的键：`↑↓` 移动、`空格` 选择、`Ctrl+D` 两段确认、`esc` 退出；待删态 10 秒无操作自动复原。

## 附件判据

一个对象要同时满足四条才算候选：没有引用、没有被「仅提及」、mtime 超过 `candidateDays`、不在 1 小时安全垫内。
引用源有任何一个文件读不出来就**中止**，一个都不删。

只清 `$DSH_HOME/attachments/v1/objects`。`file-objects`（文件附件，带硬链接别名）与 `request-images`
（请求图片缓存，二次哈希无法反查）不在范围内。

## 提醒

三个面共用同一段判定：

- 命令回执（`status`）；
- TUI 底栏一格，key `session-cleanup`：两面都到期时显示**天数更大**的那条，相等附件优先；都不到期时整格消失；
- GUI 卡片：`POST /api/session-cleanup/reminder`，每天每面最多一次。

两条口径不同源：附件面是时间驱动（距上次清理超过阈值就出声，不扫日志），空会话面是候选驱动
（有满门槛的候选才出声）。

## 设置

四项，住在 profile 的插件配置里，TUI 的 `/settings` 与 Web 插件详情页的「设置」块读到的是同一份值：

| 项 | 默认 | 说明 |
| --- | --- | --- |
| `candidateDays` | 30 | 图片保留天数：超过它才算可删；同时是提醒间隔 |
| `blankDays` | 7 | 空会话保留天数 |
| `attachmentRemind` | 开 | 提醒清理图片 |
| `blankRemind` | 开 | 提醒清理空会话 |

## 数据位置

- 记账：`$DSH_HOME/dsh-cleanup/state.json`（上次清理日、上次清空日、两个提醒日、上次结果）。
- 旧目录 `~/.dsh-cleanup` **已废弃**：合并时只把记账搬走，旧目录原样留着（里面可能有历史上搬出去的
  批次副本，删了不可逆），确认不要了可以自行 `rm -r`。

## 已知局限

- 附件面提醒是时间驱动的近似：到期不等于确实有孤儿，真正确认要进屏扫一次。
- 底栏与路由里的空会话候选数来自 `sessionPersistence.list()` + dst 的 `session-index.json`；
  未命中索引的会话按「有 prompt」处理（只偏小，不误报）。`session` 屏里那份列表才是权威。
- `status` 里「会话 共 N 个」数的是宿主持久化里的全部会话（含子代理与空会话），与 `/resume` 可见条数不是同一口径。
- `file-objects` 与 `request-images` 不清，磁盘里这两块只增不减。
