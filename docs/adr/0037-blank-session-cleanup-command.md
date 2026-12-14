# 空会话清理另立一条命令，按工作区汇总、只收满 7 天的

生效版本 0.2.0（待发布）。**第 1、5 条已被 [ADR-0039](./0039-merge-cleanup-packages.md) 修订**：空会话清理不再是一条独立命令，改为 `/session-cleanup blank-session`；7 天门槛改成可配，默认仍是 7 天。其余决定（跨工作区、按工作区分组、孤儿投影可选、默认全选、分批删除）继续有效。`/session-cleanup` 与 `/resume` 同源，而 `/resume` 把空会话过滤掉了（`hasPrompt === false`），所以那个取值为「清理」的界面上一个空会话都看不见。空会话是本机会话堆积的主要成分：实测 1360 个会话里 495 个（36%）没有过任何 `user/message`，合计 423 KB，散在 31 个工作区。它们不会因为时间长而消失，只会每天新增——dst 每次启动与 `/new` 都建一个（[dsh-TUI#2228](https://github.com/ccch1mneyyy/dsh-TUI/issues/2228)）。

## 决定

1. **新命令 `/session-blank-cleanup` + 独立 scene**。`/session-cleanup` 一个字节不动。
2. **一屏一行一个工作区**：`TsProjects\dsh-plg 60 个` / `最旧 11-23 · 45 KB`。不是一行一个会话。
3. **跨工作区**，不按当前会话的目录过滤。
4. **`/resume` 同源契约只约束 `/session-cleanup`**。新命令的候选来自 `SessionSummary.hasPrompt`，那是 `/resume` 过滤**之前**的口径，本来就不同源。
5. **时间阈值固定 7 天**，不做配置。空会话里有一部分是「刚开、还打算接着用」的，删掉不可逆；本机 30 天的口径只命中 2 个（等于不工作），1 天会碰到当天刚开的。
6. **默认全选，删完留屏**。批量清两百个值得一个看得见的收尾。
7. **不分「敲过命令」那一类**。这个信号不在 `SessionSummary` 里，读它要自己解压 `session.v4.jsonl.zstd`、并依赖内核的会话目录编码规则（`--D-Projects-...--`）——为一种心理安慰式的分类背一条私有布局依赖不值。
8. **分批 10 个、批间 50ms**。archive-manager 1.6.0 的 `deleteSession` 包内没有任何节流，一次删两百个会连发两百条 `api-session/removed`（#142 的 React #185）。
9. **孤儿投影做成同一屏里的可选一行，默认不选**。它不是会话而是缓存的残留（本机 527 条 / 22 MB，比空会话大五十倍），删它不需要 archive-manager，也不该被「全选空会话」顺带执行。

## 考虑过的替代方案

### 给现有 scene 加 `includeEmpty` 开关

否决。那等于把 495 个标题全是 `basename(cwd)` 的行塞进一个原本按会话组织的列表，且仍受 `samePath(row.cwd, workspaceCwd)` 限制——清理对象散在 31 个工作区，要进三十次。

### 先把空会话归档，再用 archive-manager 的 `deleteArchivedSessions` 批量删

否决。多一遍 `archivedSessionIds` 写盘与 `api-session/removed` 通知，而且语义是错的：用户要的是删，不是「先归档再删」。`cleanOrphanSubagents`（`workspace.js:1166`）的循环调用才是同构的范式，照它写。

### 按 `agentPreset` 分组

否决。本机 ptc 与 standard 混杂，而 preset 不是用户清理时关心的维度——他要清的是「哪个项目堆了最多」。真需要时它是筛选项，不是分组键。

### 阈值做成配置

否决。可配置性是没人要求的灵活性，而两个可选值（1 天 / 7 天）之间没有需要随场景切换的理由。

## 后果

- 两条命令范围不同，必须写在 README 与 GLOSSARY 里，否则「为什么这个命令看不到那个会话」会反复出现。
- 源头未修之前，这条命令是**定期要重跑**的，不是一次性的。README 里写明。
- 7 天判据读 `SessionSummary.updatedAt`，而它含 `~/.dsh-tui/last-used.json` 的 MRU 记账。空会话在 `/resume` 里被过滤、基本不会被 touch，所以这个口径只会「多留」。已登记为 `tui-session-summary-updated-at`。
- 孤儿投影清理读内核的 per-record 缓存目录，并用 private 的 `requireTable`。布局或成员名变了的表现是「一条孤儿都列不出来」或退回到删文件，都不报错。已登记为 `projcache-per-record-layout`。

## 何时重新考虑

- dst 在 `/resume` 里自己做「清理空会话」——本命令退役，与 ADR-0030 的退役条件同一条。
- 内核或 dst 公开「最后一次真人活动时间」（`lastPromptAt` 一类）——7 天判定改用它，`tui-session-summary-updated-at` 退役。
- [#2228](https://github.com/ccch1mneyyy/dsh-TUI/issues/2228) 修好、空会话不再新增——本命令退化成一次性历史清理。
