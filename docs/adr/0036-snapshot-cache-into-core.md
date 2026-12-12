# 快照记账进核心：复议「两份快照骨架合一」的否决

[deferred.md](../../.scratch/architecture-review/deferred.md) 在 2026-12-05 否决过「两份快照骨架合一」，理由是：

> 两份的键规则（MCP 多 scope 维度）与值形状（MCP 值里多两张派生表）本就不同，合进 core 需要参数化键与值，属同一类走样。改为在注释里写死「两份缓存语义必须一致」，并由同名用例守护。

本 ADR 复议那一条，并把**记账**收进 core。

## 背景

2026-12-12 的逐段对比，两条否决理由都不再成立：

| 否决理由 | 实际 |
| --- | --- |
| 「MCP 多 scope 维度」 | 两份都有。技能的 `refresh(cwd, scope)` 同样按 scope 索引，`scopeKeyOf` 逐字相同 |
| 「值形状多两张派生表」 | 用泛型 `V` 即可，不需要参数化值形状。派生表在 `compute` 里建 |

真正不同的只有 `compute` 内部：技能读「策略 + 清单」求隐藏集，MCP 读「策略 + 行 + 托管定义」求 targets/policies/行清单。

同时补全缓存（`bindCommand.ts`）被查出同一类缺口：它的 `refresh` 在飞期间换工作区，回来仍写回，缓存装着上一个工作区的 pack 名。三处记账里只有它没有世代号——这正是「一处语义、四处实现」的代价。

## 决定

新增 `core/snapshot-cache.ts`：

```ts
createSnapshotCache<V>({
  fingerprint(cwd): Promise<string>
  compute(cwd, scope): Promise<V>
}): {
  read(cwd, scope?): V | null
  refresh(cwd, scope?, options?): Promise<V>
  invalidate(cwd?, scope?): void
  stats(): SnapshotStats
}
```

递进的 `filesFingerprint(paths)` 收掉两处逐字相同的 `fileStamp` + 指纹拼接。

**收进去的**：`cwdKeyOf` / `scopeKeyOf`（WeakMap 按对象身份发号）/ entry 表 / cwd → 键反查表 / 在飞表 / 世代号表 / 指纹命中判断 / 单飞 / 三种失效（全量、按 cwd 前缀扫在飞、按 cwd + scope 单清）/ 统计。

**留在域里的**：只有 `compute`。技能域约 20 行，MCP 域约 45 行。

接口是**两个字段，没有一个开关**。键规则与值形状都不需要参数化——这是它与 `deferred.md` 那次否决的实质差别：那次设想的是「把两份实现合成一份、用参数区分差异」，这次是「把两份里逐字相同的记账提出来，各自只留求值」。

## 考虑过的替代方案

**只抽 `epochs` 那十行。** 否决。记账的价值不在世代号一个动作，而在四张表之间的不变式：`keysByCwd` 的存在理由是「在飞的刷新还没 `remember`，按 cwd 失效时要靠前缀扫 `inflight` 补上」——这条规则脱离四张表就讲不清。

**按「一份实现 + 参数区分」合。** 否决。那正是 `deferred.md` 当初担心的走样：`compute` 差异太大，合进去只能长成两个分支。

**连 `compute` 的公共部分也收（`effective` 调用）。** 否决。技能的求值吃「清单 + 策略」，MCP 的吃「行 + 策略 + 托管定义」，中间没有可复用的段。

## 后果

- 两份 `snapshot.ts` 各从 210 / 384 行降到 96 / 214 行；`core/snapshot-cache.ts` 约 215 行，测试 10 条。
- **`scopeKeyOf` 的编号空间合并**：原先两份各有 `nextScopeId` 计数器，现在共用。编号只用于内部键，行为不变；两域现有用例一条未改、全部通过。
- `read()` 与 `stats()` 是 MCP 独有的，技能域不用。core 版是两域的超集，不引入参数化。
- 与 [ADR-0035](./0035-agent-lifecycle-into-core.md) 同形：core 收「编排 / 记账」，域留「语义」。两次都印证了 [ADR-0007](./0007-shared-core-package.md) 第 111 行的判据应该读成「**接口变宽**就退回」，而不是「只要重复就抽」。

## 何时重新考虑

- 出现第三个消费者且它的键不是「cwd + scope」形状——那时这个缓存不该被复用，应该有它自己的。
- 若 `compute` 开始需要 `cwdKey` / `key`（而不只是 `cwd` / `scope`），说明收得太窄，要放宽签名而不是让调用方自己算键。
