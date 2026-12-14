# 合并 attachment-cleanup 与会话清理 spec

Status: implemented

> 实施完成（2026-12-14）。与本文的偏差三处：1) 设置改用插件的 `Config`（schemastery，四项全 volatile），
> 值住 profile 的插件配置而不是 `$DSH_TUI_HOME/settings.json`——URL 那套需要复刻宿主文件形状与本进程外的锁，
> 而声明 Config 后两端读的是同一份 Host 配置；2) 静态 `inject` 只留 `commands`，`tuiScenes` 改成运行时现取，
> 否则纯 web profile 下整包不激活、提醒路由不注册（e2e 第一轮就是这么红的）；3) 迁移只在 `DSH_HOME` 是默认
> `~/.dsh` 时执行，隔离 profile 不能读用户真实的 `~/.dsh-cleanup`。
>
> 验收：`pnpm test` 全绿（新包 108 条），`node scripts/e2e-session-cleanup.mjs` 13/13 通过。`pnpm mutation` 未跑：新包还没有变异条目，加条目后再跑才有意义。

把 `packages/dsh-attachment-cleanup` 并入 `packages/dsh-tui-session-cleanup`，合并包改名 `dsh-session-cleanup`，命令收成 `/session-cleanup <域>` 与短名 `/sc`。附件那条线的语义从「搬进批次目录、可回滚」改成「扫描 → 选中 → 直接删除」，并可配项迁到 dst 的设置页（web 侧另做一块，读同一份值）。术语见合并后的 [GLOSSARY.md](../../packages/dsh-session-cleanup/GLOSSARY.md)，决策记录见 [ADR-0039](../../docs/adr/0039-merge-cleanup-packages.md) 与 0028/0029/0037 的修订指针。

## 目标

1. 两个清理面收进一个包、一条命令，用户不必再记两个插件名。
2. 附件与空会话的提醒都能出声，且**底栏只占一格**。
3. 附件的删除改为用户在屏上确认后直接删，不再有批次目录与销毁天数。
4. 可配项集中在 dst 的 `/settings` 里改，TUI 与 Web 两侧看到同一份值。
5. 旧命令名、旧语法一律不保留（宿主没有别名机制，留着只是多一个入口）。

## 非目标

- 不做归档，不做回收站，不引入新的备份层。
- 不清理 `attachments/v1/file-objects`（文件附件）与 `cache/attachments/request-images`（请求图片缓存）。
- 不提供 `/attachment-cleanup`、`/session-blank-cleanup` 的兼容入口。
- 不做自动清理（仍然只有用户触发）。
- 不碰 DSH 与 dst 的源码。

## 形态

- 包目录 `packages/dsh-session-cleanup/`，包名 `@dreanzy/dsh-session-cleanup`，版本 `0.4.0`。
- 一包一 entry：`cordis.patch.yml` 的 `id` 与插件 `name` 都是 `session-cleanup`。
- 命令两条：`session-cleanup` 与 `sc`，共用一个解析器、一份用法文本、一棵补全树各一棵（`root` 分别 `session-cleanup` 与 `sc`）。
- 命令名须匹配宿主 `/^[a-z][a-z0-9_-]*$/u`；重复注册会抛，`applyOne` 路径全部包 `try/catch`，失败只 `logger.warn`。
- `inject`：`['commands', 'tuiScenes']`；`tuiStatus`、`tuiSettingsSections`、`tuiCommandTrees`、`connection`、`loader` 一律**运行时** `ctx.inject([...])` 现取，取不到就降级，不进静态 `inject`（旧宿主上没有这些服务时不该整包不激活）。

## 命令与域

四个域，`/session-cleanup` 与 `/sc` 行为逐字一致：

| 域 | 动作 | 参数 |
| --- | --- | --- |
| `session` | 打开逐条删会话的 scene（当前工作区） | 无 |
| `blank-session` | 打开空会话批量删的 scene（跨工作区） | 无 |
| `attachment` | 打开附件清理 scene：扫描 → 选择 → 直接删除 | 无 |
| `status` | 命令回执，只看不动 | 无 |

- 无参数（`/session-cleanup`、`/sc`）→ 等同 `status`。
- 未知域 → `{kind:'error'}`，正文为「未知域」+ 空行 + 用法；不静默打开任何界面。
- 旧语法 `now`、`set …`、`settings …` 一律落 `bad`（`attachment`/`status` 域带参数也 `bad`），错误信息里给出新写法。
- `settings` 不再是域：可配项在 dst 的 `/settings` 里改（见「设置」）。
- 补全树两层：第一层四个域；四个域都没有下一层（`children` 返回空，避免重复 Tab）。
- `status` 回执内容：两面的提醒状态行、当前四项设置、附件上次清理日与上次结果、空会话候选数与最旧年龄、对象目录体积、装配期诊断行（补全树注册失败、底栏写入失败等，正常时不占位）。**不扫描日志**。

## 附件：从搬移改成直接删除

删除对象：`$DSH_HOME/attachments/v1/objects/<前两位>/<64hex>`。存储层没有索引，`id → 路径` 由 digest 推导，删文件不会留索引行；会话日志里的 `attachmentId` 会成为悬空引用，宿主 `readImage` 报 `ATTACHMENT_NOT_FOUND`（不静默、不重生成）。因此判定必须保守。

保留的三道安全网：

1. **引用源读不出就中止**：`filesFail > 0` 时一个文件都不删，回执说明原因。
2. **1 小时安全垫**：mtime 距今不到 1 小时的对象不动（日志可能还没落盘）。
3. **仅提及不进候选**：日志正文里出现过 id 但不构成 `"attachmentId":"sha256:…"` 引用的对象，只在汇总行计数（如「另有 N 个被提及，不动」），不做成可勾选的行。

删除即最终态：不再有批次目录、`journal.json`、EXDEV 回退、销毁天数、可回滚承诺。旧 `~/.dsh-cleanup` 下的历史批次目录**不迁移、不删除、不提示**，README 写一句「已废弃，可自行删除」。

候选判定：对象 mtime 距今天的日历日数 **严格大于** `candidateDays` 才算候选。

范围：只清 `objects/`。`file-objects`（带 `files/<xx>/<hash>/<名>` 硬链接别名，删一个名会留另一个）与 `request-images`（二次哈希，无法按原 digest 反查）不在范围内，落 `shortcut:` 注释写明何时升级。

## 五个 scene（三个清理屏 + 无设置屏）

scene id：`session-cleanup`、`session-blank-cleanup`（两个都不改名）、新增 `attachment-cleanup`。

三屏共用一份 runtime 对象，字段取并集：`langOf`、`now`、`notify`、`deleteSession`、`runningOf`、`readOccupied`、`projectionRows`、`projectionRemove`、`planAttachments`（带 `onProgress`）、`removeAttachments`、`settingsOf`。

附件屏：

- 打开即后台扫描（基线 6.5 秒 / 2310 文件 / 1733 MB），屏内显示进度（已扫文件数、百分比），`esc` 取消扫描并退出。
- 扫完进入选择态，每行：对象 id 前 12 位、大小、年龄（天数）。排序：最旧优先。
- **默认全选**，空格取消当前行。
- `Ctrl+D` 第一次进待删态（显示数量、合计体积），第二次执行；`esc`、其他任意键、10 秒无操作退出待删态；删除中吞掉除 `esc` 外的所有键，`esc` 在删除中无效。
- 结束后：全部成功 → toast + `close()`；有失败 → 停在屏上列失败项。
- 附件对象不归属工作区，此屏**不受工作区范围限制**。

## 提醒

三面：命令回执、TUI 底栏一格、GUI toast 一张卡。共用同一段「显示哪一个面」的判定。

- **附件面**：`attachmentRemind` 开着且 `candidateDays > 0` 且「距上次附件清理的日历日数 ≥ `candidateDays`」→ 到期。**不扫描日志**，纯时间驱动（底栏与 toast 都负担不起 6.5 秒的扫描）。
- **空会话面**：`blankRemind` 开着且存在满 `blankDays` 的候选 → 到期。候选来自会话列表 summary，便宜。
- **两格一格：取天数更大者**，相等时附件优先。天数口径分别是「距上次附件清理的天数」与「距上次空会话清空的天数」。
- 底栏字段：单格，key `session-cleanup`，`slot: left-tail`，`maxCells: 32`；未到期时清掉该格（不打扰）。扫描进度临时占用同一格（`扫描 42%`），结束后恢复。
- GUI toast：一条路由 `POST /api/session-cleanup/reminder`，HTTP 恒 200，信封 `{ok, value}` / `{ok:false, error:{code,message}}`，`value` 含两面状态与 `show: 'attachment' | 'blank' | null`。客户端一张卡，含「知道了」与角上 ×。**每日每面一次**：`lastAttachmentPromptAt`、`lastBlankPromptAt` 各自在**返回该面 due 的同一趟**里记账（文件锁内回读再写）。
- 命令回执里的提醒行与底栏同源，不单独记账。
- 提醒判定与底栏文案共用一个纯函数，避免三面各说一套。

## 设置

四项，全部在 dst 的 `/settings` 里改（`tuiSettingsSections` 注册，落 general 页，节标题「会话清理」，`ns` 为 `session-cleanup`）：

| 项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `candidateDays` | number | 30 | 附件候选阈值：对象超过它才算候选；同时是附件提醒的间隔 |
| `blankDays` | number | 7 | 空会话候选门槛 |
| `attachmentRemind` | boolean | true | 附件提醒开关 |
| `blankRemind` | boolean | true | 空会话提醒开关 |

- 注册方式照抄 `dsh-tui-provider-usage`：`ctx.inject(['tuiSettingsSections'], child => …)` → `child.settings.configure({auto:false}, ctx.fiber)` → `child.tuiSettingsSections.register({ns, title, descriptions, fields})`。不静态 inject，服务缺失时用默认值继续工作。
- 值存在 `$DSH_TUI_HOME/settings.json` 的 `values['session-cleanup'].*`。
- **web 侧可写**：插件页注册一个自建块（space-pack 先例），经我们自己的路由读写同一份文件，与 dst 用同一把 `withFileLock` 互斥；只改 `values['session-cleanup']` 子树，其余键原样保留。这是复刻宿主文件形状，登记 [docs/dsh-api-watch.md](../../docs/dsh-api-watch.md)，退役条件：dst 提供对外的设置读写服务。
- **不缓存**：每次判定现读设置；底栏另加 60 秒轻轮询，兜住「改了设置但底栏没动」。
- 旧字段不兼容：`remind`、`lastPromptAt`、`destroyDays`、`cleanDays` 一律不读。迁移时把旧 `cleanDays`（若非默认）写入新的 `values['session-cleanup'].candidateDays`，写不进去就忽略。

> 需要复核：附件面「有东西可清」在底栏上无法便宜地证明（要扫 6.5 秒），所以它退化成纯时间驱动；空会话面仍以「有候选」为前提。两面的天数用于比较与显示，不改变各自的触发条件。

## 数据与迁移

- 记账文件：`$DSH_HOME/dsh-cleanup/state.json`（不是 `~/.dsh` 字面），含 `lastCleanupAt`、`lastBlankCleanupAt`、`lastAttachmentPromptAt`、`lastBlankPromptAt`，原子写。
- 旧目录 `~/.dsh-cleanup`：只把四条记账搬到新文件（旧 `cleanDays` 按上一节处理），其余不删不动；README 写清「已废弃，可自行删除」。
- `DSH_HOME` 必须参与路径计算：隔离 profile 的 e2e 不能写进真实 home。

## i18n

全量 zh/en：新增面（四域用法、`status` 回执、三个 scene 的界面、提醒文案、web 卡片）与旧附件诊断行都要有英文侧。语言跟随 dst（环境变量 → `settings.json` → locale），缺语言回退英文。

## 文档

1. `packages/dsh-session-cleanup/GLOSSARY.md`：两份并一份。「清理天数」改「候选阈值」，「销毁天数」「清理批次」「销毁」「可回滚」等随批次概念删除；「提醒开关」拆成「附件提醒开关」「空会话提醒开关」；保留「孤儿附件」「引用」「仅提及」「安全垫」「空会话」「待删态」「受保护会话」「孤儿投影」。
2. `packages/dsh-session-cleanup/README.md`：合并一份，写清四个域、删除不可逆、旧目录已废弃。
3. `GLOSSARY-MAP.md`：两行并一行，指向新包。
4. 新增一篇 ADR（编号取现有最大 +1）：记录合并、附件改直接删除、设置迁到 dst `settings.json`、双端可写靠复刻文件；并在 ADR-0028、0029、0037 顶部加「已被本篇修订」指针。
5. `docs/dsh-api-watch.md`：新增条目——复刻 `$DSH_TUI_HOME/settings.json` 的 `values` 子树与锁约定，给 `check` 与 `retireWhen`。

## 测试与验收

单测（`pnpm test` / 逐包 `node --test --test-isolation=none packages/dsh-session-cleanup/test/`）：

1. 解析：四域、无参 → `status`、未知域 → `bad`、旧语法（`now`/`set`/`settings`）→ `bad` 且带新写法。
2. 提醒判定：两面各自开关、`candidateDays = 0` 不提醒、取天数更大者、相等附件优先、每日记账只写一次。
3. 附件：候选阈值严格大于、1 小时安全垫、仅提及不进候选、`filesFail > 0` 中止、删除后对象消失、诊断行不占位。
4. 空会话：`blankDays` 可配、分组排序、保护过滤（当前/运行中/占用）、`planDeletion` 只统计未保护项。
5. 设置：默认值、非法值回默认并告警、`values` 子树读写只动自己的键、锁竞争时给出可读错误。
6. 装配：服务全缺（假 ctx 的 `get` 抛错版）不抛、两条命令都注册、scene 注册被拒时命令回报 error、补全树注册失败只在 `status` 里出现。

端到端（隔离 profile，`node scripts/e2e-session-cleanup.mjs`，脚本由 `e2e-cleanup.mjs` 改名并更新断言）：

7. 起服务 → 认证 → `POST /api/session-cleanup/reminder` 返回 200、`ok:true`、同日第二次对应面 `due:false`。
8. `state.json` 落在 `$DSH_HOME/dsh-cleanup/`，旧 `~/.dsh-cleanup` 不被写入。
9. web 设置块读写 `values['session-cleanup']` 后，TUI 侧 60 秒内底栏按新值变化（可用 `status` 回执断言现值）。
10. 四域命令在 profile 的补全里各出现一次；`/sc` 与 `/session-cleanup` 的 `status` 输出逐字一致。

手动（dst 是全屏交互，自动驱动违反终端契约）：

11. 三个 scene 都能从命令打开，`Ctrl+D` 两次生效，`esc`/别的键/10 秒都能退出待删态。
12. 附件屏扫描进度可见、`esc` 能取消、默认全选、删完 toast + 关屏。
13. 底栏两格合成一格：两面都到期时显示天数更大的那条。

## 已知局限

- 附件面提醒是时间驱动的近似：到期不等于确实有孤儿，真正确认要进 scene 扫一次。
- web 侧写设置复刻了 dst 的内部文件形状，dst 改结构就断；退役条件见 api-watch 条目。
- `file-objects` 与 `request-images` 不清，磁盘里这两块只增不减。
- 合并改名后 profile 里旧 entry 失效，需要重装（`@dreanzy/dsh-attachment-cleanup` 与 `@dreanzy/dsh-tui-session-cleanup` 都要移除，装 `@dreanzy/dsh-session-cleanup`）。

## 实施顺序

1. 建 `packages/dsh-session-cleanup/`：搬 `dsh-tui-session-cleanup` 的 src 与 test，改包名/entry/patch 注释。
2. 搬附件的判定与扫描（`scan.ts`、`days.ts`、1 小时安全垫、仅提及），删批次/搬移/销毁代码与对应测试。
3. 命令解析器与四域、两棵补全树、`status` 回执。
4. 设置层：`tuiSettingsSections` 注册 + 现读 + 60 秒轮询 + web 读写路由。
5. 附件 scene（扫描进度 → 全选 → 两段确认 → 直接删）。
6. 提醒三面：底栏单格、`/api/session-cleanup/reminder`、客户端卡片重写。
7. 记账与迁移（`$DSH_HOME/dsh-cleanup/state.json`）。
8. 文档：GLOSSARY / README / GLOSSARY-MAP / 新 ADR / 旧 ADR 指针 / api-watch。
9. 删旧包目录，更新 lockfile、`pnpm-workspace`（通配符无需改）、`scripts/e2e-session-cleanup.mjs`、`package.json` 的脚本入口。
10. `pnpm test` + 隔离 profile e2e + `pnpm mutation`（若有新变异条目）。
