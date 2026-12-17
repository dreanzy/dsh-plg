# 移除 Space Pack 的 /sp 命令与 TUI 补全

用户决定移除 `dsh-space-pack` 的 `/sp` 绑定命令及其 TUI 相关内容。命令骨架、四域绑定适配器与补全树缓存一并删除；工作区绑定改由 Web 面板经各域 `/api/*-pack/apply` 的 `bind` 操作写入。写后复核、`default` 解绑等写入语义仍留在各域 ops 与路由中。`dsh-session-cleanup` 的 TUI 内容不在本次范围，未改动。

## 决定

1. 删除 `src/core/bindCommand.ts`、四域的 `command.ts` 适配器及 `src/index.ts` 里的 `/sp` 与 `tuiCommandTrees` 接线；四域 `apply` 不再返回 `bind`，`core/index.ts` 不再导出命令骨架符号。
2. 补全树缓存、`tui/session-switched` 订阅与 `bind-command.log` 诊断一并移除；`home-migration` 不再迁移 `logs/bind-command.log`。
3. `HOST_PACKAGES` 只保留 `@deepseek-ai/dsh`，不再特殊处理 `@deepseek-harness-tui/dsh-tui`；目录扫描的通用入口探测用例改用非 TUI 的启动器路径。
4. 删除 `/sp` 与四域 `command.ts` 的测试及 `scripts/mutation.mjs` 中对应的 6 条变异；`README.md`、`package.json` description、根 `GLOSSARY.md` 与 `docs/mcp/GLOSSARY.md` 同步去掉命令与补全描述。

## 考虑过的替代方案

### 保留 `/sp`，只移除 TUI 补全树

否决（用户决定把 `/sp` 一起移除）。绑定已由设置页与 HTTP apply 路由覆盖，命令不再是必要入口。

## 后果

- `/sp` 不再注册；TUI 下也没有 `/sp` 的补全候选。绑定 pack 只能通过设置页的面板保存（`/api/*-pack/apply` 的 `bind` 操作）或直接调用 HTTP 路由。
- Space Pack 不再引用任何 dsh-tui 服务或包；`dsh-session-cleanup` 的 TUI 场景、底栏、补全等保留不变。
- 已有用户的旧 `bind-command.log` 不再迁移到新路径，旧文件原样留在旧目录。
