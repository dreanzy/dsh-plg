# dsh-skill-pack

按工作区绑定的 pack 控制 skill 可见性的 DSH 插件。本节只收本插件独有的词；DSH 装配语义与仓库约定见[根术语表](../../../../GLOSSARY.md)，这里不重复。

## 术语

**能力项（Item）**:
本插件管理的一个 skill，以名字为键。
_Avoid_: 条目、skill 条目、开关

**开关状态（Switch）**:
某个能力项在某一层被显式定下的取值，只有开与关两种。键不存在不是一种状态，那是跟随。

「关」在本插件里同时关掉两条路径：模型侧（从 `available_skills` 目录消失、`skill` 工具拒绝）与用户侧（`/name` 注入被跳过）。遮蔽副本把 `modelInvocable` 与 `userInvocable` 都置为 `false`，两者缺一都算没关掉。
_Avoid_: 启用、禁用、打开、隐藏（只描述模型侧）

**遮蔽副本（Shadow copy）**:
某个能力项被关掉时，本插件在**该 Agent 的作用域层**注册一份同名 skill，把 `modelInvocable` 与 `userInvocable` 都置为 `false`，用它顶掉上游那一份——`dsh-skill` 的层序是「agent 层压 global 层」，同名取最近层。

逐名维护，不是整组句柄：名字离开隐藏集才释放，清单变短不触发任何释放。与 `dsh-mcp-pack` 的[遮蔽](../mcp/GLOSSARY.md)不是同一套实现——那里是 `tools.restrict` 的掩码，只改可见性、不动定义；这里必须换定义，因为 skill 的开关语义就在定义里。
_Avoid_: 屏蔽、封条、影子副本
**副本（Copy）**:
以一张 pack 为底深拷贝出来的另一张 pack：项级与组级开关逐条复制，之后**与原 pack 再无关联**——改任一边都不影响另一边，删掉原 pack 副本照常存在，反之亦然。缺省名是「原名 + 空格 + 序号」（`前端` → `前端 2` → `前端 3`），不做尾部数字识别。副本不带任何工作区绑定：绑定是目录到 pack 的一对一映射，副本没有目录。
_Avoid_: 克隆、clone、派生、继承、模板、子 pack
**绑定（Binding）**:
某个工作区绑到哪个 pack 的那一条记录，键是规范化后的目录。未绑定、或绑定的 pack 已不存在时，按 `default` pack 求值。
_Avoid_: 关联、映射、选择、作用域

**层（Layer）**:
通用定义见[根术语表](../../../../GLOSSARY.md)。本插件的层内键分两类：项级与组级。
_Avoid_: 范围、作用域、级别

**求值链（Resolution chain）**:
四个决定的先后顺序：工作区绑定的 pack 的项级、同一 pack 的组级、`default` pack 的项级、`default` 的组级，四者都缺席时取内置缺省（开）。前一环存在即不读后面的。
_Avoid_: 合并规则、覆盖顺序、优先级

**分组（Group）**:
一组能力项的命名集合，一个能力项最多属于一个分组。未归属的项不属于任何分组，它们本身不构成一个分组。
_Avoid_: 标签、类别、文件夹、集合

**组定义（Group definition）**:
分组的身份与成员来源，存在 `groups.json` 里，不含任何开关决定。pack 里的组级开关引用它的 id，因此改名不影响任何 pack。
_Avoid_: 组配置、分组设置

**官方技能（Official skill）**:
路径含 `@deepseek-ai`，或 provider 为 `dsh-office` 的 skill。面板默认不展示，但模型仍可调用。
_Avoid_: 内置技能、系统技能、官方包

**残留键（Stale key）**:
策略里有、当前名册里没有的 skill 名。通用定义见[根术语表](../../../../GLOSSARY.md)。本插件的名册是宿主 `skills.snapshot()` 给出的那一份，随工作区与 preset 变化。
_Avoid_: 孤儿、失效项、脏数据

**意图（Intent）**:
一次写入表达的目标状态，与写入者读到的现状无关。
_Avoid_: 补丁、差量、变更集

