# space-pack 自有文件迁到 `dshPath` 分类目录

DSH 0.3.0-rc.2 的 `@deepseek-ai/dsh-home-paths` 新增 `dshPath(category, ...segments)`，把 DSH home 下的文件按 `config` / `data` / `state` / `cache` / `backup` 分类；既有顶层目录（`profiles/`、`sessions/` 等）保持原位。space-pack 自有文件从合并前沿用的 `$DSH_HOME/packs/` 与混在宿主 `logs/` 里的两份插件日志迁到 `$DSH_HOME/<category>/space-pack/`。本条修订 [ADR-0023](./0023-merge-four-packs-into-space-pack.md)「落盘路径一个字不动、无迁移代码」的决定，其余决定继续有效。

## 背景

1. 四域的策略、绑定、组注册表、托管 MCP server 定义、提示词覆盖与域开关属于用户配置。合并后的路径落在 `$DSH_HOME/packs/` 这个非分类顶层目录，且与宿主 `logs/`、`profiles/` 并列。
2. 同目录还混着派生数据：`plugin/catalog.json` 是归属扫描缓存，可重建；`mcp/diag.json` 是运行期自检快照；`bind-command.log` / `skill-pack-diagnose.log` 是诊断日志，却写在宿主的 `$DSH_HOME/logs/` 下。丢缓存不应丢配置，日志也不应占宿主目录。
3. 已有真实数据（`~/.dsh/packs` 15 个文件，其中策略文件 12 个、缓存 1 个、诊断 1 个；两份插件日志另计）。直接改路径会让升级后读到空配置；直接自杀式迁移或自动删旧文件则无法回退。
4. 当前 web 实例可能仍在跑旧代码并继续写旧路径；自动迁移只能在新进程启动时、第一次读写之前发生，真实数据的验收与旧文件删除要等维护窗口。

## 决定

- 用 `@deepseek-ai/dsh-home-paths` 的 `dshPath`，owner 目录固定 `space-pack`；测试或显式覆盖根目录走 `dshPath({ category, dshHome }, 'space-pack', ...)`。
- 分类如下：
  - `config/space-pack/`：各域 `packs.json`、`groups.json`、`workspaces.json`，`model/prompts.json`、`mcp/servers.json`、`space/settings.json`。
  - `cache/space-pack/plugin/catalog.json`：可重建的归属扫描缓存。
  - `state/space-pack/`：`mcp/diag.json` 与 `logs/bind-command.log`、`logs/skill-pack-diagnose.log`。
  - 不迁：`catalog.json.*.tmp` 残留、宿主 `profiles/` 与宿主自己的日志；`dsh-cleanup/` 与旧 `~/.dsh-cleanup/` 属 session-cleanup，留在本轮之外。
- **启动时一次性自动迁移**：space-pack 顶层 `apply` 在创建 gate / 任何域读写前同步执行 `migrateLegacySpacePackHome()`。只迁已知文件清单，未知文件不碰。
- 每个旧文件：新路径不存在时复制到同目录临时文件、比对源与副本字节（SHA-256）、用硬链接原子发布到新路径；新路径已存在**绝不覆盖**，同字节记已有、不同字节记冲突并交 `logger.warn`。中途失败不写完成标记并让插件激活失败（不半迁移启动）；重跑只补缺失项。
- 全部文件处理完后写完成标记 `$DSH_HOME/state/space-pack/migrations/home-v1.json`（含 version 1、时间、copied / skippedExisting / conflicts）。标记存在时后续启动直接跳过旧目录，避免新数据被删除后旧副本复活。
- 旧文件全程保留；移走或删除旧目录不是在插件里自动做的事，由人工在验收后执行。真实迁移与删除需避开仍在写旧路径的旧进程，且按计划重启验证后才删。

## 考虑过的替代方案

### 只提供手动迁移脚本

升级后如果忘了先跑脚本，插件会读到空的新路径并可能写默认值，表现为配置全丢。自动迁移让新进程自己完成，且测试可用显式根目录覆盖。

### 整棵 `packs/` 原样塞进 `config/`

实现最短，但把可重建的 `catalog.json`、诊断快照和宿主日志都算成用户配置，违背分类语义，缓存清理与备份也会误伤。按三类拆分只多一张 18 项的映射表。

### 迁移成功后自动删除旧文件

无法在进程内确认用户已验收，也无法处理同时运行的旧进程。旧文件占空间可忽略，保留到人工确认更安全。

## 后果

- `dsh-space-pack` 最低仍要求 DSH `>=0.3.0-rc.2`（`dshPath` 从该版起提供）。
- 已有用户的旧数据在首次启动新版本时复制一次；旧目录留下成为死数据，确认新路径全部可用后可手工删除。新路径已有内容与旧文件不同的冲突不会被静默覆盖，需要看警告。
- 迁移完成标记使回滚到旧版再升级的流程不再自动导入旧副本；回滚到旧版会重新读旧路径，旧文件直到人工删除前仍可供回滚使用。
- 宿主 `~/.dsh/logs` 不再新增本插件的两份日志，新位置在 `~/.dsh/state/space-pack/logs/`。
