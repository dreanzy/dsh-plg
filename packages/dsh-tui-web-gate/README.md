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

TUI 里输入 `/open-web`。端口现读（`port: 0` 也正确），token 现拼，浏览器打开即已登录。

打开失败时依次降级：写系统剪贴板 → 把 URL 打进 transcript。

## 边界

- 端口来自 `ctx.webServer`，不是配置值：`port: 0` 时每次启动都不同。
- TUI 退出即进程退出，页面立刻失联。设置页是临时的。
- 在 Web GUI 里改的插件配置要重启 TUI 才按新配置组合。
- 同一会话里 TUI 与页面是两个前端：会话写者不会冲突（Web 侧复用进程内同一个 Agent），但审批归创建该 Agent 的那一侧。
