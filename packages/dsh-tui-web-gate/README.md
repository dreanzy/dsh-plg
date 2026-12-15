# @dreanzy/dsh-tui-web-gate

在 dsh-tui 里按需打开本进程的 Web GUI。用途：Web GUI 的设置页比 TUI 完整（部分插件的面板只有 Web 端），需要时开一下，改完关掉。

## 前置

宿主 profile 必须已经挂了 web 栈。混装 profile 的 `cordis.patch.yml`：

```yaml
- id: web-runtime
  name: "@deepseek-ai/dsh-web-app"
  config:
    openBrowser: false
    printUrl: false
- id: webserver
  name: "@deepseek-ai/dsh-host-webserver"
  config:
    host: 127.0.0.1
    port: 0
```

`openBrowser: false` 是前提：本插件接管「什么时候开」。

## 用法

TUI 里输入 `/open-web`。地址现读（`webApp.getAdvertisedUrl()`，缺省退回 `webServer.getOrigin()`；`port: 0` 也正确），token 走宿主 `webserver/entry-url` 事件向认证插件现收（旧宿主回退 `connection.authenticatedUrl`；都没有时打开裸地址），打开即已登录。

在 Tern 里（`TERM_PROGRAM=tern`）先请宿主开一个浏览器块：焦点 pane 右侧分屏，页面和终端在同一个窗口。没开成再退到系统浏览器。整条链是：Tern 浏览器块 → 系统浏览器 → 写系统剪贴板 → 把 URL 打进 transcript。

## 边界

- 地址来自 `ctx.webApp.getAdvertisedUrl()`（没有该服务时用 `ctx.webServer.getOrigin()`）；端口来自 `ctx.webServer`，不是配置值：`port: 0` 时每次启动都不同。
- TUI 退出即进程退出，页面立刻失联。设置页是临时的。
- 在 Web GUI 里改的插件配置要重启 TUI 才按新配置组合。
- 同一会话里 TUI 与页面是两个前端：会话写者不会冲突（Web 侧复用进程内同一个 Agent），但审批归创建该 Agent 的那一侧。
- Tern 里的摆放只有一种：焦点 pane 右侧分屏。要新标签页或画中画，用 Tern 自己的命令。
- 每次 `/open-web` 都会再开一个浏览器块，不去重、不复用之前那个。
- 在 tmux 里、或经 ssh 进远程时，`TERM_PROGRAM` 会被吃掉或 pane 归属不成立，于是走系统浏览器。这是已知退化，不是缺陷。
- 块落在哪个窗口由 Tern 决定，不由你看的那个决定：它挑「显示该会话的焦点窗口」，没有就挑「最近连接的窗口」。两台机器各开一个窗口显示同一会话时，块可能开在另一台机器的窗口里。要让它开在你正看的窗口，关掉另一个窗口；「让目标窗口成为最近连接的那个」只是按路由规则的推断，未验证。

