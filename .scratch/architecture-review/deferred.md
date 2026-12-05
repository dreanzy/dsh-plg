# 架构评审：暂缓项

评审日期 2026-11-05。已完成的部分见当日提交（skill/mcp 的共享快照、诊断写盘、目录缓存、面板派生）。这里只记**评估后决定暂缓**的项，附判断依据，避免下次重新论证。

## C8 保存路径的重复求值：已由共享快照吸收

现象：`handleApply` 在 `afterWrite` 里刷新一轮，随后 `buildView` 又从盘上读一轮。

实测（`.tmp/c8-bench/bench.mjs`，一次全局保存）：

```
无 afterWrite        reads=1
有 afterWrite        reads=1   (refreshes=4，全被指纹命中)
```

同一键的多次 `refresh` 只在第一次真读，其余命中指纹。所以这里**不需要改代码**，改也只能再省一次 stat。

真正的 N 倍开销在 `reconcileAll`：每个 agent 一个 scope 键，键不同就不能共享。那是 scope 隔离换来的正确性（见 C6），不是重复计算。

## C9 三份同构求值模块：前置条件未满足

三处同构：`policy.ts` 的解析/序列化/求值链、`routes.ts` 的 `resolveSession`、以及两个 `snapshot.ts` 的缓存骨架。

为什么现在不抽：

1. ADR-0001 记录过真实失败——`workspace:` 协议在用户从 git 子目录安装时不会替换成真实版本，报 `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`。
2. 抽包后三包都要依赖新包；新包**必须先发布到 npm**，否则源码安装（`github:<owner>/<repo>#<sha>&path:/packages/<pkg>`）解析不到依赖。
3. 本会话无法验证真实安装：需要发布 + 外部网络。

现有替代已经够用：两个 `snapshot.ts` 形状一致（同样的 `read` / `refresh` / `invalidate` / `stats` 与同样的键规则），由各自的测试守护；改一处语义时另一处是"抄一遍"，不是"猜一遍"。

触发条件（满足任一再动）：新包有明确发布计划；或三处同构的改动频率高到一次改动要在三个包各修一遍且已出过不一致的线上问题。

前置动作：先发一个空壳版本到 npm，再用真实源码安装验证一次，最后才改三包依赖。

## 2026-12-05 复评：C9 的前置条件已解除

[ADR-0023](../../docs/adr/0023-merge-four-packs-into-space-pack.md) 把四个包合并成 Space Pack 之后，共享核心变成包内目录 `src/core/`，没有新包要发布，「先发空壳到 npm、再验源码安装」这条前置动作随之作废。

C9 当时点名的三处同构里，`policy.ts` 的求值链已在 core。剩下的两处重新成为候选，2026-12-05 的评审分别列为候选 01（生效视图）与候选 03（快照缓存骨架）。前者已由用户拍板开工，落地方案见 `.scratch/effective-into-core/`。

仍然成立的部分：两份快照骨架的差异（一份有失效世代号、一份无条件写回）要先构造出可触发的时序，才能判定 MCP 那份是否真的会回填旧值。候选 03 保留这个前置验证。

## 面板的重复请求：未做

- `dsh-plugin-manager/client/client.js`：设置页把 `Panel` 嵌进来，而 `SettingsPanel` 自己也拉同一个 `/global`；一次进设置页两次全量请求。
- `dsh-mcp-manager/client/client.js`：弹层 `if (!open) return null`，每次重开都重挂、重拉 `/workspace` 与 `/diag`。

没做的理由：请求数量少、频率是人工点击量级；要修得引入一层请求缓存，而缓存的生命周期（会话切换、写入后失效）比省下的两次请求更贵。等真正出现"面板打开慢"再动。

## skill 的 `snapshot.stats()`

`createScopeSnapshot` 已经暴露 `hits / misses / reads / refreshes / size`，但没有出口。skill 没有 `/diag` 路由，mcp 有。等 skill 需要排查缓存命中率时再接。
## 2026-12-05 评审：剩余候选与两条已否决方向的理由

当次评审已完成的三项（生效视图收进核心、名册写序与原型链修复、MCP 快照世代号）见提交 `33b2a43`、`79014d9`、`ed48f81`。下面只记**没有做**的部分，附判断依据，免得下次重新论证。

### 面板的视图往返管线：暂缓，缺回归判据

技能与插件两个面板的「读视图 → 入队 → 试算 → 存档 → 采纳 → 通知 chip」逐字相同（`client/domains/{skill,plugin}/panel.js` 行级重合 0.62，连注释都一样），MCP 与模型各有一份变体。三处已经不一致：MCP 用模块级 `requestSeq`、技能用 per-hook `useRef`；错误保留策略三种；插件域自建告警组件，按钮范式与共享层不同。

暂缓的原因是**验收手段不足**，不是收益不够。这块的改动落在浏览器里，现有判据只有 `check-panels.mjs`（产物一致性与字符串禁令）与假 React 的单测，都不渲染真实 DOM。动四个面板而只有这两层，等于改完靠人眼看。

触发条件：出现一条能覆盖真实渲染的回归判据（浏览器测试环境，或一份人工回归清单且每次改动都跑）。

### 残留键的装配：暂缓，收益限于显示层

`core/stale.ts:23` 只收了五行的集合差，外面二十行的装配（三类键归属、排序比较器）在三个域的 `routes.ts` 里各一份。分叉已经发生：`plugin/routes.ts` 用 `HOST_PACKAGES` 过滤宿主包，技能与 MCP 不过滤，于是「同一个残留键在插件页算不算」与另两页不同，而没有任何用例比对这三处。

暂缓理由：它不产生错误数据，只让三个页面显示不同；相比当次已修的三处（原型链、写序、旧值回填）优先级低。

触发条件：新增第五个域，或三处装配再出现一次不同步。

### 四域装配编排：暂缓，卡在一个未验证的外部事实

四域 `index.ts` 都在手抄同一段五步（取 fetch 面 → 判空 warn → `registerRoutes` → `effect(dispose)`）。另有两条可指认的问题：MCP 的 warn 文案少了「（策略仍生效）」；MCP 的 `apply` 返回两份内容不同的 `{ reapply, dispose }`，`src/index.ts` 只留 `reapply`，丢掉了少 `releaseTools` 与 `pool.closeAll` 的那份。

域级 `export const inject` 在合并（ADR-0023）后已无消费者——宿主只读顶层 entry 的并集——但它仍承载着「未声明就拿不到服务」的解释性注释，读 `skill/index.ts:21` 会得到一个假的依赖契约。

**没有验证的事**：DSH 宿主的 patch 条目 `inject` 与模块的 `export const inject` 是否两者都读。在宿主安装目录里没找到 loader 源码。这条不确认，改装配就是在未验证的语义上动刀。

触发条件：先做一次探针（装一个只声明模块级 `inject`、不声明 patch 级 `inject` 的最小插件，看服务是否注入），结论落地再动手。

### 已否决：名册写入的骨架抽取

ADR-0007:47 已明确：三份写循环的「继续 / 停批 / 抛出」是各域的语义选择，不是重复代码，core 只提供单文件的 `transact`。把失败策略做成入参，正是 ADR-0007「重新审视的条件」警告的那种「接口被迫长参数」。当次只修了其中的真缺陷（MCP 写序、两域 `hasOwn`、四个死副本），骨架留在原处。

### 已否决：两份快照骨架合一

当次修完 MCP 的世代号缺口后评估：两份的键规则（MCP 多 scope 维度）与值形状（MCP 值里多两张派生表）本就不同，合进 core 需要参数化键与值，属同一类走样。改为在注释里写死「两份缓存语义必须一致」，并由同名用例守护。

### 仍然待办

MCP 的差异基线不含组级（`mcp/effective.ts:86` 的 `itemGlobal ?? true`，另两域是 `?? groupGlobal ?? true`），见 `.scratch/effective-into-core/issues/04-mcp-diff-baseline.md`。

### 生效视图的客户端半边：未做，且原方案有一处站不住

评审候选 01 的方案写「客户端删掉 `landingOf` / `packRankOf` / `diffOf` 三处求值」。服务端半边已落地，客户端没动。复查后两件事要说清：

- **分包页的档位删不掉。** 分包页编辑的是任意一张 pack，而服务端只算「工作区绑定的那张」的生效视图。要删 `packRankOf` / `landingOf`，得先有一条「给定 packId 求档位」的预览路由——那是新接口，不是删代码。
- **模型域的 diff 仍在浏览器里算**（`model/panel.js` 约 60 行 `diffOf`）。模型域不在这条链上（ADR-0003），它属于模型域自己的显示态，不该被这次重构顺带改掉。

### 三份 defaultPackOf：同一行写了三遍

`skill/policy.ts:293`、`plugin/policy.ts:277`、`mcp/policy.ts:355` 的函数体逐字相同，只差返回类型。抽 `groupIdOf` 时没顺手带上：它依赖各域的 `EMPTY_PACK` 常量，收进 core 需要一个 fallback 入参，改动面比 `groupIdOf` 大。

触发条件：下次动这三个文件时一起收，或出现第五个域。
