# 按需打开 Web GUI，而不是让 web-runtime 自动打开

## Context

混装 profile 里 `web-runtime.openBrowser` 默认是 `true`：每次启动 dsh-tui 都弹一个浏览器。实际只需要它偶尔出现——Web GUI 的设置页比 TUI 完整，改插件配置时用一下。因此关掉 `openBrowser`，改由一条命令触发。

## Decision

新增插件 `dsh-tui-web-gate`，注册 `/open-web`：

1. 端口与 URL 现取，不复用 `web-app` 的 handoff：`ctx.webServer.getOrigin()` + `ctx.connection.authenticatedUrl()`。
2. 打开浏览器用平台分支 spawn（`cmd /c start` / `open` / `xdg-open`），不依赖 `open` 包——它只在 dsh 安装的模块树里，profile 里没有。
3. 失败依次退化为写剪贴板、打出 URL。
4. 不额外加底栏字段：底栏相邻字段硬插 ` · `（ADR-0024），端口不值得永久占一个字段。

## Considered Options

- **保持 `openBrowser: true`**：每次启动都弹，正是要避免的。
- **复用 `web-app` 的 `internals.openBrowser`**：它自称 test hook，且需要 `import('@deepseek-ai/dsh-web-app')`，该包在 profile 里解析不到。
- **加底栏字段常显端口**：ADR-0024 的 ` · ` 限制未解，收益只存在于排查时。

## Consequences

- TUI 退出时 Web GUI 页面立刻失联。接受，因为设置页本来就是临时的。
- 在 Web GUI 改的配置需重启 TUI 才生效。
- `getOrigin` 与 `authenticatedUrl` 都不是公开 API，已登记到 `docs/dsh-api-watch.md`。
