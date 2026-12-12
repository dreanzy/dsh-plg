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

> **2026-12-12 已撤销**，见本文末的「已撤销的否决」与 [ADR-0036](../../docs/adr/0036-snapshot-cache-into-core.md)。当时的两条理由（键规则不同、值形状不同）经逐段对比都不成立。

当次修完 MCP 的世代号缺口后评估：两份的键规则（MCP 多 scope 维度）与值形状（MCP 值里多两张派生表）本就不同，合进 core 需要参数化键与值，属同一类走样。改为在注释里写死「两份缓存语义必须一致」，并由同名用例守护。

### 仍然待办

MCP 的差异基线不含组级（`mcp/effective.ts:86` 的 `itemGlobal ?? true`，另两域是 `?? groupGlobal ?? true`），见 `.scratch/effective-into-core/issues/04-mcp-diff-baseline.md`。

> **2026-12-12：第 1 步已做**——`test/domains/mcp/effective.test.js` 加了「差异基线不看组级（已知缺陷，锁现状）」，`effective.ts` 那行也加了指向本 issue 的注释。第 2 步（人工在面板上构造「组级关、项级未记录」确认该不该出现）与第 3 步（改基线）仍是产品判断，未动。

### 生效视图的客户端半边：未做，且原方案有一处站不住

评审候选 01 的方案写「客户端删掉 `landingOf` / `packRankOf` / `diffOf` 三处求值」。服务端半边已落地，客户端没动。复查后两件事要说清：

- **分包页的档位删不掉。** 分包页编辑的是任意一张 pack，而服务端只算「工作区绑定的那张」的生效视图。要删 `packRankOf` / `landingOf`，得先有一条「给定 packId 求档位」的预览路由——那是新接口，不是删代码。
- **模型域的 diff 仍在浏览器里算**（`model/panel.js` 约 60 行 `diffOf`）。模型域不在这条链上（ADR-0003），它属于模型域自己的显示态，不该被这次重构顺带改掉。

### 三份 defaultPackOf：同一行写了三遍

`skill/policy.ts:293`、`plugin/policy.ts:277`、`mcp/policy.ts:355` 的函数体逐字相同，只差返回类型。抽 `groupIdOf` 时没顺手带上：它依赖各域的 `EMPTY_PACK` 常量，收进 core 需要一个 fallback 入参，改动面比 `groupIdOf` 大。

触发条件：下次动这三个文件时一起收，或出现第五个域。

## 2026-12-12 评审：已完成八项，剩余五项

当次评审的完整报告写在 OS 临时目录（不入库）。这里只记落地结果与没动的原因。

### 已完成

1. **红线 12 的判据原本恒真。** `check-panels.mjs` 的正则写成了 `onKeyDown:s*(event)s*=>s*{`——`\s` 丢了反斜杠，匹配到的是「零个或多个字面量 s」，于是 `handlers.length` 恒为 0、判据恒返回 true，自从加入起从未运行过。修完拼写后发现判据仍然弱（数全局出现次数，被 `stopEscape` 自身的定义抬高，注入一个不拦 Esc 的 handler 也照样通过），因此一并改成**逐个进 handler 体判**，并给判据加了 `SELF_TEST` 自检——一条恒真的检查比没有检查更坏。
   - 顺带抓出两个真问题：`skill` 与 `plugin` 的「新 pack 名」输入框只在 `onKeyDown` 里处理 Enter，按 Esc 会让宿主的设置弹层关掉整个面板，刚输入的名字一起没了。两处已加 `stopEscape(event)`。
2. **悬空绑定的回落收进 core**：`resolveBound`（[ADR-0034](../../docs/adr/0034-binding-resolution-into-core.md)）。四处副本里 `model/policy.ts` 那份漏了 `hasOwn`（`packs[binding]` 直接下标），绑到 `toString` 时 `pack` 变成函数——本次一并修掉。变异表原有的 mcp / plugin 两条合并成一条指向 `core/policy.ts`，覆盖四域。
3. **`/workspace` 缺 sessionId 的信封 code 统一**：`skill` 与 `plugin` 原先报 `unknown-session`，`mcp` 报 `bad-request`（后者语义正确：缺字段是入参不合法，给了 sessionId 却解析不到才是 `unknown-session`）。两处改成 `bad-request`，并在 `core/routes.ts` 的硬约束旁写清三个 code 的分界；两域各补一条用例。
4. **补施加的时机统一成 mcp 的形态**：`skill` / `model` / `plugin` 原先在 `apply` 期直接调 `bootstrap()`，而那一刻 `agents` 常常还没注册——`get` 拿到 `undefined`，补施加整段空跑。三处注释都写着「重载后补一次施加」，实际从未发生，也没有第二次机会。三域改成 `context.inject(['agents'], …)`（`mcp` 早就这样）；三处静默降级分支（服务在册却没有 `list()`、枚举抛错）各补一条 warn。`plugin` 还要同时等预热完成，两条条件都写进注释。判据见 `docs/dsh-api-watch.md` 的 `agents-service-not-ready-at-apply`。
5. **per-agent 生命周期骨架进 core**（[ADR-0035](../../docs/adr/0035-agent-lifecycle-into-core.md)）：`createAgentLifecycle` 收三域（skill / model / plugin）的表、两个事件入口、补施加、全表重算与全释放。复议了 [ADR-0007:53](../../docs/adr/0007-shared-core-package.md) 的「hooks 不抽」——那条的判据是整份文件的文本相似度，对「骨架相同、落地不同」这个形状不敏感。`mcp` 不接：它的 `AgentScope` 是 `reconcileOnce` 的**产物**而不是入参，另有按对象身份的双索引，为套骨架重写落地函数不划算。
6. **补全缓存的旧值回填**：`bindCommand.ts` 的 `refresh` 逐个 `await domain.view(cwd)`，期间可能换工作区；原先没有世代号，那一轮回来仍 `cache = next`——缓存装着上一个工作区的 pack 名，而 `cacheCwd` 已指向新的，补全因此显示别人的当前值，直到下一次 TTL 重读（最长 5 秒）。加 `cacheEpoch`，`setCwd` 与 `patch` 各 bump 一次，写回前比对。两份快照早就有这条比对（`epochs.get(key) === epoch`），只有它漏了。
7. **快照记账进 core**（[ADR-0036](../../docs/adr/0036-snapshot-cache-into-core.md)）：`createSnapshotCache` 收 `cwdKeyOf` / `scopeKeyOf` / entry 表 / cwd → 键反查 / 在飞表 / 世代号 / 指纹命中 / 单飞 / 三种失效，两份快照只留 `compute`。**撤销**本文 2026-12-05 的「两份快照骨架合一」否决——逐段对比后，那条的两条理由（键规则不同、值形状不同）都不成立：scope 维度两份都有，值形状用泛型即可。`filesFingerprint` 同时收掉两处逐字相同的 `fileStamp`。
8. **合并 chip 的「显示入口」开关接上了**：原实现里它是**纯 no-op**——各域的 `registerChip` 是空壳（`if (chipDisposers.length > 0) return`，什么都不做），而 chip 早由 shell 注册。所以它不是「重启后生效」，是从来没生效过。现在三域（skill / plugin / mcp，model 没有这个开关）的 `ui.showChip` **各管各的**：关掉一个，chip 文案里就少它那一段、不牵连另外两个；三个都关掉才隐藏入口。通道是四域共用的那个 `ctx`，外壳在它上面挂 `__spacePack.refreshChip()`。开关本身原先挂在「分包」子页，要切过去才找得到，已挪到设置页页头（与「打开设置时默认显示」同排）。判据是 `test/shell.test.js` 的两条。

### 已撤销的否决

**「两份快照骨架合一」**（2026-12-05）：见上第 7 项与 [ADR-0036](../../docs/adr/0036-snapshot-cache-into-core.md)。当初设想的是「合一份实现、用参数区分差异」，实际做的是「把逐字相同的记账提出来、各留求值」——接口只有 `fingerprint` 与 `compute` 两个字段，零开关。

### 没动，各带前置条件

**mcp 接入生命周期骨架**：障碍是「state 由 apply 产出」。接入路径：先把 `AgentScope` 改成 `reconcileOnce` 的入参，双索引留在 mcp 自己的闭包里。之后接入零阻力。

**`catalog.ts` 的定位接缝改「注入式」**：`officialRoot()` 与 `npmOfficialScopes()` 读五条进程事实（`DSH_APP_ASAR`、`resourcesPath`、`execPath`、`argv`、`import.meta.url`），不可注入、不可单测。2026-12-12 查了宿主侧：`ProfileContext` 给 `name` / `dir` / `patchPath` / `installAnchor` / `cwd` / `home` / `startedBundles` / `overlayPaths`，**没有**「dsh 装在哪个目录」或 asar 位置。所以注入式只能覆盖 npm / 源码安装那一路，桌面端（官方包打进 `app.asar`）仍得读进程事实。前置：实测 `installAnchor` 在 npm 全局安装与源码安装下分别指向哪、是否包含官方包。

当次只做了确定的那一半：`nodeModulesRoots()` 收掉 `npmOfficialScopes` 与 `describeOfficialScopes` 各自重写一遍的候选枚举，并给定位补了第一批用例（此前这块**零测试**，而它被修过三次）。

**客户端共享层改「一份作用域」**（原候选 7 的第 3 级）：`panel-base.js` 仍被拼进四个 IIFE 各一份，产物约 16000 行里仍有四份抄本。2026-12-12 做掉了它的前两级——伪参数化（`T_EXTRA` / `S_EXTRA` 改成可选）与三域的死 chip 代码——但「改一份作用域」本身没动：它改的是 `client.js` 的加载形状，撞「一炸整个桌面端起不来」那条红线。前置：`check-panels` 只看静态字符串、`test-helpers/panel.mjs` 的假 React 不渲染 DOM，改完只能靠人眼看。先补一层真实渲染的验收。

### 教训（2026-12-12）

**共享层是跨包的，删它的键要看全部消费者。** 我判定 `CHIP_CSS` / `S.chip` / `S.chipText` 是死代码并删了，结果 `check-panels` 立刻报「引用了未定义的 S 样式键」——`dsh-attachment-cleanup` 的浮层关闭按钮一直在用它们。它在同一份共享层上，只是不在「四域」这个边界内。三处已恢复，注释里写明「space-pack 的四域不用；attachment-cleanup 在用」。

**常量不一定是死的：先查计算属性名。** `SHOW_OFFICIAL_FIELD` 与 `UI_DEFAULTS` 我按「grep 不到引用」判定为死常量并删掉，实际 `panel-protocol.js:166` 用 `{ [SHOW_OFFICIAL_FIELD]: false, ...UI_DEFAULTS }` 读它们——我漏 grep 了 protocol 层。`check-panels` 没抓到（它只加载不渲染），`client.test.js` 的 unhandledRejection 抓到了。两个常量已恢复。

**红线写了、代码违反了、检查没抓到。** `ui-baseline.md` 红线 14 明写「统一用『包名前缀 + `-row`』的类 + `data-state`」，而四域 pack 行的类名是硬编码的 `dsh-<域>-pack-row`，CSS 规则 `.__PREFIX__-row[data-state]` **一处都匹配不上**。`data-state` 一直挂着，样式从没生效；`check-panels` 的红线 14 只数 `data-state` 出现次数（≥2），照样绿。表现是「选中底色怎么调都不明显」——我连调两轮颜色（0.16 → 0.3 → 0.4）都在调一条死规则，最后是用户指出「官方明明有区分」才去查选择器。

处置：四域 12 处 className 补 `__PREFIX__-row`；`check-panels` 那条判据改成逐个核对「挂了 `data-state` 的元素，className 是否含 `__PREFIX__-row`」，并自验证过（篡改一处即红，报出文件与原因）。

这条也说明「客户端共享层改一份作用域」的前置（真实渲染验收）不是可选项：**CSS 与类名的对齐只能靠渲染或结构化检查，靠人眼看效果是最后一环**。

