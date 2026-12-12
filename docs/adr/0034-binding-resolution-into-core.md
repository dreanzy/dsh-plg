# 绑定解析进核心：ADR-0007 边界的又一段延伸

[ADR-0007](./0007-shared-core-package.md) 的表里收了求值链、名册框架与草稿操作，但漏掉了它们前面的一步：**把工作区绑定的 pack id 解析成生效的那张 pack**。本 ADR 把这一步收进 core。

## 背景

四个域都按「工作区绑定某张 pack」求值，所以每域都要先回答同一个问题：这个 cwd 绑的是哪张 pack？三条情况一律回落 `default`——没有绑定、绑的就是 `default`、绑的 id 在名册里找不到。

这段判定原先在四处各写一遍：

| 位置 | 形态 |
| --- | --- |
| `skill/store.ts` | `binding === null \|\| binding === DEFAULT_PACK_ID \|\| !hasOwn(packs, binding)` |
| `plugin/store.ts` | 同上，packs 多一层 `.packs` |
| `mcp/store.ts` | 同上，且注释已经是同构的 |
| `model/policy.ts` | `packs[binding]` —— **直接下标，没有 `hasOwn`** |

2026-12-12 核查的三条事实：

1. **已经抄漏过一次。** `79014d9` 的提交正文自陈 MCP 那份是抄来的、抄漏了，修完又去补 plugin。它修完留下的正是 mcp 与 plugin 两份，而 skill 与 model 那两份不在它的射程里。
2. **model 域当前仍有缺口。** `buildState` 里写的是 `loaded.book.packs[binding]`。绑定值是用户手写的任意字符串，绑到 `toString` 时拿到的是 `Object.prototype.toString`，于是悬空绑定被当成一张 pack，`PackState.pack` 变成一个函数。往下 `pack.name` / `pack.tiers` 全是 `undefined`。
3. **测试只守了 2/4。** 变异表里「绑定解析退回下标取值」有两条（mcp、plugin），skill 与 model 没有；`model/policy.test.js` 里也没有「绑定值落在原型链上」的用例。

失败方向是 fail-open：悬空绑定被当成有效 pack 之后，求值在 `pack.items` 上抛 TypeError，被包成一条 warn 吞掉，结果是该工作区**关掉的能力项全部重新生效**，用户看不见任何提示。

## 决定

在 `core/policy.ts` 新增 `resolveBound(packs, binding, defaultId)`，返回 `{ id, pack }`：`id` 是生效的 pack id，`pack` 是那张 pack 本身，落到 `default` 时为 `null`（`default` 由名册自己承载）。

四个域的 `loadState` 改用它，各自只交出自己的 packs 表与绑定值：

```ts
const bound = resolveBound(packs, binding, DEFAULT_PACK_ID)
// packId: bound.id, pack: bound.pack
```

`defaultId` 是**入参**而不是 core 的常量：它是各域名册里的键，四域今天都是 `'default'`，但值属于域的领域知识。这与 ADR-0007「接口被迫长开关参数」的警告不冲突——那不是开关，是一个恒定的领域事实，且不随调用点变化。

## 考虑过的替代方案

**只修 model 那一处，维持四份。** 否决。这一段的重复不是「乐观的复制」，而是[ADR-0016](./0016-roster-and-draft-into-core.md)记录过的形态：**每份副本只守住了其中一条纪律**。三份有 `hasOwn`、一份没有，恰好是没有的那份既没测试也没变异。修一处不解决下一次抄。

**连 `loadState` 一起收进 core。** 否决。四域读的文件各不相同（skill 读三份、mcp 多一份 `servers.json`、plugin 读 `catalog.json`、model 读 `prompts.json`），解析器也是各域的条目 schema——那正是 ADR-0007 判给各包的「条目 schema」。

**让 `resolveBound` 接一个 options 对象。** 否决。ADR-0007 的重新审视条件写的是「core 的接口因四包需求被迫长出开关参数」，那是走样的信号。三个位置参数已经是它能表达的全部。

**把 `'default'` 收进 core 当作唯一常量。** 否决。四域各有自己的 `DEFAULT_PACK_ID`，值是 `'default'`，但它是各域名册的键，不是 core 的事实。收进来会多一份常量与四个 re-export，换不到任何约束。

## 后果

- **用户可见变化**：`model` 域在「某个工作区绑到原型链上的名字」时，从「pack 变成函数、后续求值失灵」变成「回落 default 并报 `brokenBinding`」。这是修 bug，不是新行为。
- 四域的 `packId` / `pack` 两个字段语义不变，`HTTP` 响应形状不变。
- 变异表的两条合并成一条（指向 `core/policy.ts`），覆盖四域；`test/core/policy.test.js` 的 `resolveBound` 用例是抓住它的那一条。
- 新增两条回归用例：core 的四分支表驱动，以及 `model/policy.test.js` 的「绑定值落在原型链上时回落 default」。
- skill 与 model 两域从此有了「原型链上的绑定值」用例（原先只有 mcp 与 plugin 有）。

## 何时重新考虑

- 出现第五个域，且它的「绑定」不是「工作区 → pack」这个形状——那时这个函数不该被复用，而应该有它自己的判定。
- 宿主提供「按会话解析工作区绑定」的公开接口——那时 `binding` 的取法上移，`resolveBound` 只剩「绑定 → pack」一半，仍然成立。
