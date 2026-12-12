# per-agent 生命周期骨架进核心

[ADR-0007](./0007-shared-core-package.md) 第 53 行判过：**`hooks` 不抽**，判据是四份 `hooks.ts` 的文本相似度只有 0.04–0.10，「是四套宿主接线，不是同一段代码」。本 ADR 复议那一条，并落地了它的窄版本。

## 背景

那条判据量的是**整份文件**。而 `hooks.ts` 里 80% 以上是落地内容（怎么注册遮蔽副本、怎么限制工具、怎么选会话路由、怎么剪提示词段），它们确实一字不共享。骨架在文件里只占一小块，被落地内容淹没了——所以 Jaccard 对这个形状不敏感：**骨架相同、落地不同**。

2026-12-12 的事实核查：

1. **骨架已经分叉过一次。** `skill` / `model` / `plugin` 在 `apply` 期直接调 `bootstrap()`，`mcp` 在 `inject(['agents'])` 回调里调。三处注释都写着「重载后补一次施加」，而 `apply` 那一刻 `agents` 常常还没注册——承诺从未兑现，也没有第二次机会。
2. **降级可见性也分叉过。** `skill` 有 `warn + diagnose`，另两处是裸 `catch { return }`。
3. **ADR 内部有张力。** 它把 `reconcile` 收进了 core（那是编排），却拒了 `bootstrap`（也是编排），理由是文本相似度。

四份编排的重复部分是确定的：一张 per-agent 表（外加「哪一格属于哪个 agent」）、两个事件入口、「枚举活 agent 补施加」、「全表重算」、「全释放」。

## 决定

新增 `core/lifecycle.ts` 的 `createAgentLifecycle(options)`，`skill` / `model` / `plugin` 三域接入。`mcp` 不接，理由见下。

接口是**五个字段，没有一个开关**：

```ts
interface LifecycleOptions<A, S> {
  name: string
  logger: { warn(message: string): void }
  agents(): { list?: () => unknown } | undefined
  agentOf(payload: unknown): A | null
  prepare(agent: A, has: (id: string) => boolean): S | null
  apply(state: S, agent: A, origin: 'created' | 'bootstrap' | 'reapply'): Promise<void>
  dispose(state: S, agent: A): void | Promise<void>
}
```

返回 `{ bootstrap, applyAll, created, disposed, releaseAll, release, stateOf, agentOfId, values }`。

三条决定值得单列：

- **`prepare` 是「重建还是跳过」的唯一入口。** `skill` / `plugin` 总是返回新 state（宿主可能对同一 id 再发一次 `created`，必须重建）；`model` 用 `has` 判断后返回 `null`（再施加一次会撞工具重名，第二次注册失败却把第一次登记的释放器覆盖掉）。这个选择归域，骨架只执行：返回非 `null` 且表里已有，就先 `dispose` 旧的再登记新的。
- **`origin` 入参。** `model` 靠它区分「新建会话」与「补施加已有会话」：新建的可以改写路由，已有的是用户的选择。骨架本来就知道这次施加从哪来，传下去比让域自己猜便宜。
- **单独维护 `agentId → agent`。** `model` 的 state 只有一串 disposer，没有 agent；不记这一层，它的「全表重算」只能重新枚举 live Agent。骨架记住之后，四个域都不必在自己身上再存一份。

## mcp 为什么不接

三条具体障碍，不是「语义不同」这种空话：

1. **它的 state 是 `apply` 的产物，不是 `apply` 的输入。** `reconcileOnce` 自己造出 `AgentScope`（含 inventory、sectionError、hasSection）并存进索引，而骨架假设 state 先于 apply 存在（域往里挂 disposer）。
2. **它按对象身份查表。** `scopes: WeakMap<object, AgentScope>` + `byId: Map<string, AgentScope>` 双索引，因为工具执行时拿到的 agent 包装未必是同一个对象。骨架的 `owners` 只按 id。
3. **`reconcileOnce` 同时承担读盘、求值、落地、建索引与自检回执**（约 90 行）。拆开等于重写它。

第三条是关键：为了套进骨架而重写 mcp 的落地函数，收益是「少写 20 行事件注册」，风险是把 MCP 的连接生命周期推倒重来。不划算。

**接入路径**（将来若要）：先把 `AgentScope` 变成 `reconcileOnce` 的入参而不是产物，双索引留在 mcp 自己的闭包里。

## 考虑过的替代方案

**A：把「域关闭语义」与「计划去重」也收进骨架。** 否决。那会让接口长成 `onDisabled?` / `keyOf?` 两个可选钩子，而域关闭语义在 `model` 与 `skill` 上相反（一个删表项、一个留着待重开），去重键三家规则不同。这正是 ADR-0007 第 111 行警告的「接口被迫长出开关参数」。

**B：只收「枚举 + 降级」那 15 行。** 收窄过头。今天出问题的不只是枚举：`model` 的「关域要删表项，否则重开补不回来」、`model` 的「读盘后校验身份」，都是骨架该保的不变量。

**C：让 `apply` 可以返回新 state**，好让 mcp 的「state 由 apply 产出」也能套进来。否决。那会让「表里这一格是什么」变成可变的，`prepare` 的 `has` 语义跟着失效。

## 后果

- 三域各砍约 80–120 行编排（`skill` 585→约 500，`model` 663→约 540，`plugin` 708→约 610）。骨架 190 行，测试 12 条。
- **`plugin` 的重算从串行变成并发。** 骨架的 `applyAll` 用 `Promise.all`，与 `skill` 一致。`reconcile` 按 agent id 串行，不同 agent 互不影响，已有 174 条用例覆盖。
- **`model` 的 `reapply` 语义显式了**：它只补新增（`bootstrap`），不重算已有——因为已有会话的模型是用户的选择。这一点原先藏在「reapply 尾巴调 bootstrap」的形式里。
- **新增一条不变量**：读盘期间 agent 被销毁时不再往旧 state 上挂资源。`model` 原先有这道校验，`skill` 与 `plugin` 没有；现在三域都由骨架保证（`stateOf(agent.id) !== state` 的判法仍是域的事，但删除由骨架做）。
- `mcp` 行为不变。

## 何时重新考虑

- `mcp` 把 `AgentScope` 改成入参——那时接入零阻力，本条扩到四域。
- 出现第五个域且它的编排与这三域不同构——那时该有第五份，而不是把骨架加参数。
- 若骨架的接口因为域的需求开始长可选字段，说明边界切错，退回 B（只收枚举与降级）。
