# dsh-tui-web-gate

在 dsh-tui 里按需打开**本进程 Web GUI** 的插件。它不拥有 web 服务，只负责把已有的那份服务交给浏览器。

## 语言

**本进程 Web GUI（Same-process Web GUI）**:
由当前 TUI 进程内的 `webServer` 与 `web-runtime` 挂出的浏览器界面。它与 TUI 共享同一个 Agent、同一个会话与同一份配置，不是第二个进程。
_Avoid_: 同端口 web-ui、独立 web 服务、web 实例

**Web GUI 门（Web gate）**:
本插件。只做三件事：读端口、拼**登录 URL**、交给默认浏览器。
_Avoid_: 打开器、launcher、web 代理

**登录 URL（Authenticated URL）**:
带 `?token=` 的 Web GUI 地址，首访换取会话 cookie。token 是进程级 launch token，不落盘、不进日志、不出现在命令回显里。
_Avoid_: 带密码的地址、免登录链接、分享链接

**按需打开（Opt-in open）**:
Web GUI 只在用户执行 `/open-web` 时出现；插件不改 `web-runtime.openBrowser` 的值，也不在启动路径上开浏览器。
_Avoid_: 手动模式、关闭自动打开

**失败退化（Fallback chain）**:
打开浏览器失败后依次降级：写剪贴板 → 打出 URL。任一步成功都返回 `success`，因为失败不是用户的错。
_Avoid_: 错误处理、兜底逻辑、重试
