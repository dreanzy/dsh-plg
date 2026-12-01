# 一次性释放器：明知当前是 no-op 也要自己做

## 背景与决定

同一个宿主 disposer 会被本插件的多条出口碰到。以 `dsh-mcp-pack` 为例，`systemPrompt.section` 返回的撤销函数至少有两条路径会调：`agent/disposed` 经 `reconciler.release` 释放一次，宿主销毁 `agent.ctx` 时再调一次（段注册在那个 ctx 上）；插件卸载时 `hooks.dispose()` 只清监听器，不释放段——同样交给宿主兜底。`dsh-model-pack` 更直接：`state.disposers` 是数组，两处循环释放（`hooks.ts:473`、`:505`），没有世代号也没有去重。

当前这**不产生可观测的故障**：两代宿主的 `ctx.effect` 返回的包装都带 epoch 守卫，第二次调用直接返回。

决定：在 `@dreanzy/dsh-pack-core` 增加 `releaseOnce(dispose)`，同一函数对象只真正调用一次；`dsh-mcp-pack` 的 `disposeQuietly` 改为复用它，键是收到的那个函数本体。

理由不是修 bug，是**把契约从宿主实现细节拿回自己手里**。`dsh-system-prompt` 的段落 undo 是 `registrations.splice(registrations.indexOf(registration), 1)`：一旦某代宿主去掉守卫，第二次调用 `indexOf` 得 `-1`，删掉的是**同层最后一项**——别人的段落被静默删除，且没有任何日志能把这次删除和我们的第二次调用联系起来。代价是一张 WeakSet。

两个实现细节是承重的：

1. **键必须是宿主返回的那个函数本体。** 调用方不能在外面包一层闭包再传进来——包了就是新键，去重直接失效。`dsh-mcp-pack` 里所有调用点（`tools.ts` 的循环、`mount.ts`、`suppress.ts`、`gate.ts`）传的都是原函数，`disposeQuietly` 只在最外层包 try/catch，不包函数。
2. **先登记、后调用。** `dispose()` 抛错时这个句柄已被记账，后续不再重试。这是有意的：重复释放本来就该是 no-op，「这次没放掉」由调用方自己记账重试（`dsh-mcp-pack` 的 `releaseAgent` 就是这样把失败的名字留在表里）。

## 考虑过的替代方案

**不做，依赖宿主守卫。** 否掉。守卫是宿主实现细节，不是公开契约；上游 `dsh-skill-scope` 在它的 `dispose.ts` 里给出了同一判断：「那是宿主实现的细节，不是本插件能依赖的契约」。

**把「安静处置」（吞异步 reject）也搬进 core。** 否掉。吞异步失败是 Node 运行时约束（`--unhandled-rejections=throw` 会让桌面端整个退出），只对持有异步连接的包成立；core 只提供记账，吞不吞由调用方决定。`releaseOnce` 因此把 `dispose()` 的返回值原样透传，让调用方自己决定怎么处理 Promise。

**顺手把 `dsh-model-pack` 的三处手动释放也改成走 `releaseOnce`。** 暂缓。它没有 reconciler 的世代号保护，释放顺序与安装顺序耦合（`hooks.ts:454` 的注释自承覆盖风险）；在那里只加去重，会让人误以为整套交接已经是安全的。把它和「model-pack 改用 reconciler」放在同一批做，才是完整的一步。

## 后果

- `packages/dsh-mcp-pack/src/dispose.ts` 从 18 行变成复用 core 的薄封装，行为多出「同一函数只调一次」。这是**唯一的行为变化**，且只在「同一 disposer 真的从两条出口到达」时可见。
- `scripts/mutation.mjs` 增加一条变异（用 `false &&` 顶掉记账判断），已实测被 `packages/dsh-pack-core/test/dispose.test.js` 抓住。
- 新增测试 4 条（core）+ 4 条（mcp），覆盖去重、异步 reject 吞掉、同步抛错吞掉、非函数入参。
- `dsh-model-pack` 的 disposer 数组仍是未加固的一处，属于下一批。

## 参考

- [ADR-0012](./0012-reconciler-release-before-build.md)：reconcile 的释放顺序契约，本文补的是「释放几次」。
- [ADR-0020](./0020-mcp-install-fingerprint.md)：同一轮引入的安装指纹，管「装几次」。
