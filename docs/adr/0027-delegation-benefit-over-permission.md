# 委派判据从许可条件改为收益判据

## 背景与决定

现象：用户体感「agent 自发委派子代理的意愿不高」。ADR-0011 已经从统计上排除过一种读法（tier4 占比没跌），但那次只动了 tier4 的判据行，没动**要不要派**这一层。

这次追问动机时用户补了两条：低档配置的模型更便宜（跨工作区存在，本会话的 `default` pack 四档同模型，不成立）；长会话里委派能延缓主会话的上下文污染。两条都指向同一个方向——**越早派越省**，因为越早派，被挡在主线之外的工具输出越多。

根因在段首那一行：

> Delegate only when both hold: the process produces material this conversation never needs, and the result compresses into one quotable paragraph.

这是**双重必要条件的许可式表述**。两条单独看都成立（过程离线、结果可压缩），合起来写成「仅当」就成了默认不派的许可证：模型遇到任何不能立刻证明两条都成立的任务，最省事的读法是不派。ADR-0011 统计出的「反复未解决的任务压根不进委派池」与此同源——不是判据不够细，是这句话让模型根本没有进入判断。

第二个来源是 `~/.dsh/AGENTS.md` 的「## 委派」节。它的第一段是同一判据的**更窄版本**（只认「全盘扫描、批量探针」两种形态），还多一句把「耗时和产量」否掉。两份判据并存时，模型会挑那张更容易证明「不该派」的。

决定：

1. **段首换成正面收益判据 + 前置自检动作**：

   ```
   Before reading any file, decide once whether to offload this task.
   Offload to keep the main thread clean: the work is multi-step, its intermediate output is large, and you only need the conclusion. A cheaper tier is a second reason.
   ```

2. **用 leading word `offload` 锚定两次**：一次在自检行，一次在判据行。这个词在预训练里正好是「把重活挪走、主线保持轻」，与用户的两条动机同构，不需要再解释。

3. **删掉与宿主重复的并行投放行**（`Start independent delegations together in one message, keep working while they run, and list the dispatched tracks at the end.`）。宿主 `@deepseek-ai/dsh-tool-subagent` 自己注入同义段（`lib/index.js:510`），且它的工具名是动态渲染的——deny 官方 `subagent` 后会变成「用 `subagent_fork` 并行派」，方向相反。纠偏责任交给段里已有的 `Use subagent_fork only when the task needs this conversation's context; independent tasks must not use it.` 一行，比整句重复更省。

4. **合并两条 stand-alone**。原文是两句：`A returned result must stand alone: …`（输出自足）。输入自足此前只隐含在判据里。合并为一句同时管两头：

   > A delegation must stand alone both ways: every input in the prompt, and a returned result naming the conclusion, the evidence locations, what was not done, and what is still uncertain.

   这一句同时接管了原先要靠负面清单表达的四类边界（需要中途看输出、需要确认、需要句柄、改动太小）。

5. **AGENTS.md 的「## 委派」节删掉第 1、2 段**，只留检查点路径约定，标题改为「## 子代理检查点」。判据的单一真相来源回到插件段。

6. 段预算 `DELEGATION_MAX_TOKENS` 保持 500。完整段（含四档表）472 → 478 token——正面化本身把 token 省回来了，不需要腾预算。

## 考虑过的替代方案

### 保留 `only when both hold`，只把它改得松一点

否掉：许可式表述的语义就是「默认不」。改副词（`often`、`usually`）救不了，模型仍要先证明条件成立才行动。要改的是句式，不是强度。

### 写一份「不能派」的负面清单（五类）

否掉：禁止式表述会把被禁行为拖进上下文并提高其可得性——读者读禁令时先想到的是被禁的那件事。五类里四类其实是同一个判据（任务能否自足）的四个侧面，转成 `stand alone both ways` 一句正面判据后，边界更紧且更短。

### AGENTS.md 第 1 段加条件前缀，留作插件的降级备份（「仅在 `subagent_tier` 不可用时」）

否掉两条理由。一是用户指出：插件停用时，全局文件里不该出现 `subagent_tier` 这个名字，那会留下一个永远悬空的引用。二是这个降级状态本身不需要指令——无可用档时工具根本不注册（`hooks.ts:339`，`describeTiers(resolved) === null` 直接 return），模型看不到它，自然在主线做。

### 保留 AGENTS.md 第 2 段的「无合适工具或档位时在主线完成」

否掉：它覆盖的是模型感知不到的状态，是 no-op。「配了档但执行期全挂」另有兜底——工具返回 `kind: 'error'`，模型看到失败会自己在主线继续。真出过的 bug 是「工具在但报错」，这条指令覆盖不到那个路径。

### 用清单式正面判据（`Delegate when any of these holds: …`）

否掉：判据越多，模型越容易挑不中某一条从而判定不派；单条推理链（隔离值不值）更稳，而且省下约 60 token。

## 后果

- 完整段 472 → 478 token，上限 500 不动。测试锚从 `/Delegate only when both hold/`、`/keep working while they run/` 换成 `/decide once whether to offload/`、`/Offload to keep the main thread clean/`、`/must stand alone both ways/`，并加一条 `doesNotMatch(/only when both hold/)` 防回退。
- `~/.dsh/AGENTS.md` 不再含任何委派判据，也不再含 `subagent_tier` 这个名字。它在**所有工作区**生效（包括没装本插件的项目），删净后那些项目退回宿主默认：官方 `subagent` 可用、无判据。这是可接受状态——宿主本来就不给判据。
- `Plan before delegating` 保留。它约束的是拆任务的方式（按依赖排序、按写入范围切分，防两个子代理写同一文件），不在 no-op 之列。
- 验证期观测沿用 ADR-0011 的会话日志统计，口径改三条：(1) `subagent_tier` 调用数 / 会话数；(2) 主会话工具调用 ≥ 40 步且全程无委派的会话占比——这是「该派没派」的直接代理指标；(3) 委派 prompt 里出现自足交付要素的比例。窗口取改动后 20 个会话。只看 (1) 会证明「派得多了」，不证明「派对了」。
- 自检行没有强制力。若观测到模型动手前仍不自检，说明提示词手段已到顶，下一步要么加到工具描述（模型选型时必读），要么要求 `subagent_tier` 的成功返回里带一句「本次为何派 / 为何不派」的硬回执——那需要改工具层，不在本 ADR 范围。
