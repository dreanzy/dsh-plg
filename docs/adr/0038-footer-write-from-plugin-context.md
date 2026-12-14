# 底栏字段只在插件自己的上下文里落笔，会话事件只标脏

## 症状

切到一个模型属于 opencode-go 的工作区（新建空白会话），底栏那段用量要等一会儿才出现；用户实测 3～10 秒，发第一条消息之后才稳定。进程重启后一切正常，所以不像配置问题。

## 证据

用 `OPENCODE_USAGE_DEBUG=<路径>` 抓到的时间线（两次复现、按 pid 分文件）：

```
00:01:31.391 event session/created id=2c71b1d1…
00:01:31.412 proj view={"lastUsed":null,"next":null}  adopt next=dsh-opencode-go/…  agent=true
00:01:31.413 render visible=true text=off|0%|0%|35%   ← 插件认为写了
00:02:26.698 bind    status-field opencode-usage        ← 宿主台账：直到 60 秒轮询才真的登记
```

同一时刻插件日志说 `render visible=true`，宿主 `effect-ledger.jsonl` 里却没有对应记录；下一条 opencode-usage 记录是 60 秒轮询那次 `bind … applied`。也就是说：**写入被宿主拒了，而且不抛错**。

宿主侧的逻辑解释了为什么拒：`tuiStatus.setField` 走 `requirePluginCaller` → `assertLiveContext`，后者检查 `AsyncLocalStorage` 里的 activation token 是否属于调用 fiber。会话事件派发跑在**事件源**的 activation 作用域里，插件监听器在被包进那个作用域的栈上执行，token 对不上 → 判成 `stale activation` → 只 `logger.warn` 并返回空 disposer。

同一份代码从 `ctx.effect` 里创建的定时器回调里调用则成功——这正是为什么"等一会儿会自己出来"：下一次 60 秒轮询走了那条能成功的路径。判据是**发起链的起点**，不是调用点离事件有多远：事件回调里发起的 `await` 续体、`queueMicrotask`、新建的 `setTimeout` 都带着事件源的 token，同样会被拒。

## 决定

1. **会话事件、投影变化、取数回调只 `markDirty()`**，不直接写字段。
2. 真正的落笔在一个 `FLUSH_MS`（120ms）的定时器里，且该定时器在 `ctx.effect` 的回调内创建——那里是插件自己的 activation 上下文，回调继承同样的 token。
3. **以宿主 store 是否 emit 判定写入有没有落地**：插件订阅 `tuiStatus.subscribe` 计数，`setField` 前后计数不变即视为被拒。被拒时**不更新渲染缓存**（`rendered`），保持 dirty 让下一轮重试；连续失败 25 次才放弃，留给 60 秒轮询兜底。探不到 `subscribe`（宿主更老/组合不同）时按成功处理，退回旧行为。
4. 延迟上限从"下一次轮询（≤60 秒）"降到"一次落笔周期（≤120ms）"，肉眼即"立刻"。

## 考虑过的替代方案

- **在事件回调里 `setTimeout(0)`/`queueMicrotask` 后再写**：`AsyncLocalStorage` 的作用域会传播到微任务与新建的 timer，仍然带着事件源的 token，照样被拒。
- **省略 `setField` 的第 4 参 identity**：那只跳过 `assertCallerContext`，`requirePluginCaller` 的 token 检查仍在。
- **换用根 ctx 调用**：`requirePluginCaller` 明确拒绝 root。
- **靠 3 秒对账兜底**：那正是旧行为的上界之一，用户已经在抱怨。

## 后果

- 底栏更新有一个 ≤120ms 的落笔延迟，所有路径一致；取数与渲染逻辑不变。
- 写入被拒时最多重试 25 次（约 3 秒），之后退回 60 秒轮询。**宿主拒绝的 warn 仍会打在自己 logger 上**，`landed=false` 会进调试日志——这是排查"为什么屏幕不动"的第一手信号。
- 这个约束是宿主实现细节（activation 作用域 + 受控服务），不是契约文档里的承诺：登记在 `docs/api-watch.md` 的 `tui-status-field-ownership` 条目，宿主若改成"任何上下文都能写"，本方案可以简化成直接写。

## 未处理

`tui/session-switched` 仍订阅不到：宿主要求包根有 `dsh-plugin.json` 的 verified Component 身份，本包没有（启动日志：`the calling activation has no verified dsh-plugin.json Component identity`）。切会话目前靠 `session/created` + `session/event` + 3 秒对账，落笔定时器让这三条都够快；补 manifest 是后续独立改动。
