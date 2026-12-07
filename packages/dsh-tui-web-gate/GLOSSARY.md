# dsh-tui-web-gate

在 dsh-tui 里按需打开**本进程 Web GUI** 的插件。它不拥有 web 服务，只负责把已有的那份服务交出去——交给系统浏览器，或交给**宿主浏览器块**。

## 语言

**本进程 Web GUI（Same-process Web GUI）**:
由当前 TUI 进程内的 `webServer` 与 `web-runtime` 挂出的浏览器界面。它与 TUI 共享同一个 Agent、同一个会话与同一份配置，不是第二个进程。
_Avoid_: 同端口 web-ui、独立 web 服务、web 实例

**Web GUI 门（Web gate）**:
本插件。只做三件事：读端口、拼**登录 URL**、交给**宿主浏览器块**或系统浏览器。
_Avoid_: 打开器、launcher、web 代理

**登录 URL（Authenticated URL）**:
带 `?token=` 的 Web GUI 地址，首访换取会话 cookie。token 是进程级 launch token，不落盘、不进日志、不出现在命令回显里。
_Avoid_: 带密码的地址、免登录链接、分享链接

**按需打开（Opt-in open）**:
Web GUI 只在用户执行 `/open-web` 时出现；插件不改 `web-runtime.openBrowser` 的值，也不在启动路径上开浏览器。
_Avoid_: 手动模式、关闭自动打开

**宿主终端（Host terminal）**:
运行 dsh-tui 的终端程序。目前被识别的只有 Tern，判据是它设的 `TERM_PROGRAM=tern`。识别失败不等于「不是 Tern」：tmux 与 ssh 会吃掉这个变量，只是不起作用。
_Avoid_: 外壳终端、父终端

**宿主浏览器块（Host browser block）**:
**宿主终端**在焦点 pane 旁分屏打开的网页视图。它的页面数据与系统浏览器分开存储，属于宿主终端，不属于本插件；出现在哪个窗口也由**宿主终端**决定，不由发起**终端内打开**的一方决定。
_Avoid_: 内嵌浏览器、web view、终端里的标签页

**浏览器块通道（Browser-block channel）**:
本插件请求**宿主浏览器块**的唯一通路：`tern ctl browser open <URL>`。答复是一行 JSON，`ok` 为真才算打开。
_Avoid_: ctl 调用、脚本命令、控制端点

**终端内打开（In-terminal open）**:
把**本进程 Web GUI**交给**宿主浏览器块**这条路径。它只替换「交给谁」，不改变**登录 URL** 的拼接方式。
_Avoid_: Tern 模式、自动模式

**失败退化（Fallback chain）**:
**终端内打开**失败后退回系统浏览器；系统浏览器也失败则写剪贴板，再失败则打出 URL。任一步成功都返回 `success`，因为目的已经达成。
_Avoid_: 错误处理、兜底逻辑、重试
