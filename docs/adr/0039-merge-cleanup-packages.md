# 两包合并成 dsh-session-cleanup，附件改为直接删、设置迁到 Config

生效版本 0.4.0（待发布）。修订 [ADR-0028](./0028-attachment-cleanup-move-and-remind.md)（搬移与批次、
双天数）、[ADR-0029](./0029-attachment-cleanup-rename-and-remind-switch.md)（命令名与「旧名不保留」的判断在
短名上反转）、[ADR-0037](./0037-blank-session-cleanup-command.md)（空会话清理不再是一条独立命令）。
动机是用户的一句话：「把 attachment-cleanup 并入会话清理，包改名、命令收成一个域、两个面都要提醒」。

## 决定

1. **一个包、一个 entry**：`@dreanzy/dsh-session-cleanup`，entry id 与插件 `name` 都是 `session-cleanup`，
   版本 0.4.0（私有包）。旧的 `@dreanzy/dsh-attachment-cleanup` 与 `@dreanzy/dsh-tui-session-cleanup` 删除。
2. **两条命令、四个域**：`/session-cleanup` 与短名 `/sc` 各注册一条（宿主没有别名机制），共用一份解析器与
   一份用法文本；域是 `session` / `blank-session` / `attachment` / `status`，都没有第二层参数。旧写法
   `now`、`set …`、`settings …` 不保留，落到 `bad` 并给出新写法。
3. **附件不再搬移，改成屏上确认后直接删**。批次目录、`journal.json`、EXDEV 回退、销毁天数、可回滚承诺全部作废。
   理由：那个「可回滚」在代码里从来没有恢复路径，只靠 README 教人 robocopy；而用户要的是「扫描 → 选择 → 删」。
   保留三道安全网：引用源读不全就中止、mtime 1 小时内的不动、仅提及（suspect）不进候选。
4. **范围只到 `attachments/v1/objects`**。`file-objects`（文件附件，带硬链接别名，删一个名会留另一个）与
   `request-images`（二次哈希，无法按原 digest 反查）不清。落 `shortcut:` 注释写明升级时机。
5. **设置搬进插件的 `Config`**（schemastery，四项全 `.volatile()`）：`candidateDays`、`blankDays`、
   `attachmentRemind`、`blankRemind`。dst 的 `/settings` 经 `tuiSettingsSections` 声明式渲染，Web 侧读同一份
   Host 配置。值不再住 `~/.dsh-cleanup/settings.json`。
   为什么不做「自己写 json + 两端各读一遍」：Host 的 `tuiSettings` 在 dst 进程内、拿不到；`tuiSettingsSections`
   的 `write` 只有 `set/clear`，没有自定义存取钩子——那样做等于复刻宿主文件形状，还要自己造锁。声明 Config 之后
   这两件事都由 Host 负责，插件只 `config.field.get()` 读活值。
6. **记账与设置分家**：`$DSH_HOME/dsh-cleanup/state.json` 只放四条日期加一份上次结果。旧
   `~/.dsh-cleanup/settings.json` 只在迁移时读一次（四条记账搬过来，旧 `cleanDays` 走 `configEditor.edit` 写进
   `candidateDays`）；旧目录**不删**，里面可能有历史上搬出去的批次副本。
7. **提醒三面共用一段判定**：命令回执、TUI 底栏**一格**（`session-cleanup`）、GUI 卡片（`POST
   /api/session-cleanup/reminder`，每天每面一次）。两面同时到期时显示**天数更大**的那条，相等时附件优先——
   「越久没清越该提醒」。
8. **两条口径不同源**：附件面是时间驱动（距上次清理超过阈值就出声，不扫日志——底栏与 toast 负担不起 6.5 秒
   扫描）；空会话面是候选驱动（有满门槛的候选才出声）。
9. **两个提醒开关分开**：用户可能只想被其中一件事打扰，一个总闸管两个面会逼他全关。
10. **短名 `/sc` 与 ADR-0029 的判断相反**。那篇否掉 `gc`/`agc`/`ac` 的理由是「缩写念不出来、认不出是哪个
    插件」。`sc` 两字母可念、与包名可辨，而合并后单条命令负重变大、输入成本成了主要矛盾。完整名仍是正统入口，
    两者行为逐字一致；不注册第三个名字。

## 考虑过的替代方案

### 三个面各自一条命令、不合并

否决。合并的全部收益就是「一条命令、一个入口」，两个包同时在册只会让人记两个名字、两套提醒。

### 附件保留搬移，只在屏上选择

否决。搬移的价值是可回滚，而回滚从来没有代码路径；保留批次等于保留一个只增不减的目录和一套没人用的设置项。

### 让 web 侧直接读写 `$DSH_TUI_HOME/settings.json`

否决。`tuiSettings` 在 dst 进程内，Host 侧没有它的服务；直接改文件要复刻形状与锁，还得自己处理 revision。
声明 Config 走官方表单，两端同源且没有一层自造的存储（探测记录见 api-watch 的
`tui-settings-section-write-op`）。

### 空会话门槛继续写死 7 天

否决（用户要求）。ADR-0037 说 7 天是本机唯一区间，但设置页既然存在，放开成一个 `number` 的成本几乎为零，
且默认值仍是 7。

## 后果

- 改包名 = 换 entry id：profile 里装着的两个旧包都会失效，必须重装（`@dreanzy/dsh-session-cleanup`）。
- 旧目录 `~/.dsh-cleanup` 成为死数据，README 写明「可自行删除」；里面的批次副本删了就没了。
- 底栏与路由里的空会话候选数来自 `sessionPersistence.list()` + dst 的 `session-index.json`（未命中按「有
  prompt」处理），与 `blank-session` 屏里那份列表**可能差几条**。已登记为 `dst-session-index-hasprompt`。
- 附件删除不可逆，且判据依赖日志扫描：任何一次判据漂移都是不可恢复的数据损失。三道安全网是这条线的全部防线，
  改它们要单独出 ADR。
- `file-objects` 与 `request-images` 只增不减，磁盘占用不会因为这个插件而下降多少。
