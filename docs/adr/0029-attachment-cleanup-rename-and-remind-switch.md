# 改名 attachment-cleanup，提醒从天数改成开关

生效版本 0.2.0（2026-12-09）。修订 [ADR-0028](./0028-attachment-cleanup-move-and-remind.md) 的第 3、4 条（提醒的三个面不变，判定与配置形状变了），其余决定（只搬移不销毁、双天数、不做自动清理、设置与批次同处 `~/.dsh-cleanup`）继续有效。

0.3.0（2026-12-10）起命令名再改为完整拼写 `attachment-cleanup`（旧名 `att-cleanup`），理由同本篇（缩写念不出来）；旧名不保留，因为宿主没有别名机制、留着只会多一个入口。本篇其余决定与正文按当时状态记录，不改写。**命令名与「旧名不保留」的判断已被 [ADR-0039](./0039-merge-cleanup-packages.md) 部分修订**：合并后完整名仍是正统入口，但另外注册两字母短名 `/sc`（那条「缩写念不出来」的理由在两字母上不成立）。

## 背景

三件事同时到了临界点：

1. **包名念不出来**。`attachment-gc` 里的 `gc` 是「garbage collection」的缩写，但对使用者是三个字母的噪音；命令 `agc` 更是。用户原话是「插件名改为 attachment-cleanup，命令简写也一并调整」。
2. **提醒天数是冗余旋钮**。`remindDays` 与 `cleanDays` 在实际使用中一直设成同一个数——「7 天清理」和「7 天提醒」本来就是一件事的两面。多一个可配项只会让人怀疑它们是否该不一样。
3. **位置参数记不住**。`/agc set 7 30 3` 要求记住「清理、销毁、提醒」的顺序，写错一个数就静默改错一项。

## 决定

**改名到每一层**（除了数据位置）：

| 层 | 旧 | 新 |
| --- | --- | --- |
| 包名 | `@dreanzy/dsh-attachment-gc` | `@dreanzy/dsh-attachment-cleanup` |
| 插件名 / entry id | `attachment-gc` | `attachment-cleanup` |
| 命令 | `agc` | `att-cleanup` |
| TUI 字段 key | `attachment-gc` | `attachment-cleanup` |
| toast slot id | `attachment-gc-reminder` | `attachment-cleanup-reminder` |
| 路由 | `/api/attachment-gc/reminder` | `/api/attachment-cleanup/reminder` |
| e2e 脚本 | `scripts/e2e-agc.mjs` | `scripts/e2e-cleanup.mjs` |
| 包目录 | `packages/dsh-attachment-gc/` | `packages/dsh-attachment-cleanup/` |
| 数据位置 | `~/.dsh-cleanup`、`DSH_CLEANUP_ROOT` | **不变**（那是用户数据，改了要迁移 1 GB） |

命令名中途变过一次：先定 `ac`（两字母），实际用起来认不出是哪个插件，改成 `att-cleanup`。

**提醒从天数改成开关**：`remindDays: number` → `remind: boolean`，间隔复用 `cleanDays`。

- 开关开 + `dayDiff ≥ cleanDays` → 提醒
- 开关关 → 三个面都不出声
- `cleanDays = 0` → 提醒不生效（0 天等于没有间隔可言），底栏与 toast 都不占位

**命令改成 `set <键> <值>`**：

```
/att-cleanup set clean 7        清理天数
/att-cleanup set destroy 30     销毁天数
/att-cleanup set remind on      提醒开关
```

一次一项，不再有位置顺序。补全树跟着变三层：`set` → `clean`/`destroy`/`remind` → 值。

**底栏仍然只占一格**：key `attachment-cleanup`，按优先级切换显示——扫描中 `附件 扫描 42%` → 跑完 10 秒 `附件 搬3个` → 到期 `附件 18d`；未到期整格消失。

中途试过「拆两字段 + 提示常驻」，为的是让 DST 的底栏设置（只列**此刻存在**的字段）里常年能看到开关。但它与「未到期不打扰」直接冲突：常驻就得常年占一格，而用户明确要的是不占。最终按「不打扰优先」定案，接受设置页里那段时间没有这一项。两个字段唯一的收益是进度与结果不互相覆盖，为此占满 DST 的两格配额不值。

## 考虑过的替代方案

### 保留 `remindDays`，只是不再单独暴露

把提醒间隔写死等于 `cleanDays`，但设置文件里还留着 `remindDays` 字段。否决：两个来源迟早不一致，而且读代码的人要判断哪个生效。

### 保留位置参数，只改命令名

`/att-cleanup set 7 30 3` 改动最小。否决：这正是用户点名的第三个问题——顺序记不住。键名比顺序更省心，代价是两个字符。

### 只改用户可见的名字，内部标识保持 `attachment-gc`

改显示名能解决「念不出来」，但留下「包叫 cleanup、字段叫 gc」的分裂。否决：以后排查先要背对照表。

### 写 `remindDays` → `remind` 的迁移逻辑

读旧字段、转布尔、下次写盘丢掉。否决（用户决定）：这是一次性破坏性升级，代码里留一段只为兼容一个本地文件的逻辑不划算；直接把 `settings.json` 重置成新结构即可。

## 后果

- **`settings.json` 是破坏性的**：旧的 `remindDays` 被忽略，`remind` 取默认值 `true`。升级时删掉文件或手改一次即可。
- **profile 要重装**：包名变了，`link:` 指向旧路径的 entry 失效。`remove` 旧包名再 `add` 新包名。
- **术语表跟着改**：「提醒天数」退役，「提醒开关」登场；「清理天数」的定义里补一句它兼任提醒间隔。
- 三个面（命令回执、GUI toast、TUI 底栏）与 `lastPromptAt` 的每日记账**不变**。

## 何时重新考虑

- 如果出现「清理很频繁但不想被提醒」的真实需求 —— 那时提醒间隔才需要与清理天数分开，可把 `remindDays` 以「可选覆盖」的形式加回来。
- 如果命令数继续增长到需要分组 —— 那时 `set <键> <值>` 可能要换成 `/att-cleanup config` 子命令树，而不是继续平铺。
