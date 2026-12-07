# 用 Tern 控制端点命令开浏览器块，而不是写 Tern 插件

## Context

dsh-tui 常在 Tern 里运行，而 Tern 有自己的 browser block：它能在焦点 pane 旁分屏打开网页，和终端在同一个窗口里。用户要的是「Web GUI 出现在这个窗口」，而现在 `/open-web` 一律交给系统浏览器。Tern 给程序设 `TERM_PROGRAM=tern`，并提供 `tern ctl` —— 在 Tern pane 内免端点，由 daemon 转给显示该 pane 的本机窗口；`tern ctl browser open <address>` 就是开块入口，答复一行 JSON。

## Decision

`/open-web` 增加一条**终端内打开**路径，级联在系统浏览器之前：

1. 准入只看 `TERM_PROGRAM=tern`；不是 Tern 就不试，直接走系统浏览器。不做盲目探测：非 Tern 环境下 `tern ctl` 要么白等 settle 的 450 ms，要么回一个 `ok:false` 当异常处理。
2. 通路是子进程 `tern ctl browser open <登录 URL>`，stdout/stderr 收进管道。TUI 独占终端写权，子进程输出不能落到屏幕上。
3. 成败以那行 JSON 的 `ok` 为准；子进程起不来、超时、JSON 不可解析都算失败，进**失败退化**。
4. 不加速度开关，也不做「就用系统浏览器」的逃生口；失败退化已经覆盖 Tern 不可用的情形。

## Considered Options

- **写一个 Tern Luau 插件**（窗口半有 `cx.browser:call({op="open"})`，能选 dock / float / pip）：摆放自由，但要求用户装并维护 Luau 包，还得为「DST → Tern」另造一条 IPC。收益只落在「怎么摆」上。
- **用 Tern 表面协议（TSP）**：元素表里没有浏览器块这类节点，协议只能描述 UI 树，开不出网页视图。不通。
- **维持现状**（一律系统浏览器）：正是这次要改的。

## Consequences

- 摆放形态只有一种：焦点 pane 右侧分屏。新标签页与画中画要去别的命令族，不在本插件范围。
- 「哪个窗口显示这个 pane」由 Tern daemon 判定。tmux 与 ssh 会吃掉 `TERM_PROGRAM`，或让 pane 归属不成立，这两种情形事实上退化成系统浏览器 —— 写进 README 边界，不当缺陷。
- 块开在哪个窗口同样由 daemon 挑（焦点窗口显示该会话时优先，否则最近连接的窗口），插件侧无法指定：`tern ctl` 没有窗口参数，`--control` 端点只监听 `127.0.0.1`，跨机器打不到对端。两台机器各开一个窗口显示同一会话时，块可能出现在另一台机器的窗口里。接受这一行为，只写进 README，不为它换通路。
- 远程 host 的浏览器块把 `localhost` / `127.0.0.1` 当**那台 host 自己**的地址加载（窗口侧起 loopback 代理，host 去连页面服务器），所以远程会话的登录 URL 不需要端口转发，也不要改成 LAN 地址。
- `tern ctl` 与 `browser open` 是 Tern 的控制端点族，面向脚本与自动化，无兼容承诺；已登记到 `docs/dsh-api-watch.md`。
- 每次 `/open-web` 都会再开一个块，不做去重：无状态最省，重复开是用户自己的动作。
