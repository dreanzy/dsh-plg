# 四个 pack 插件合并为 Space Pack

> **执行记录**：第 12 条的「删目录」已由 [ADR-0024](./0024-remove-legacy-pack-directories.md) 落地（2026-12-05），删除时点早于「一个版本周期」的理由写在那一份里。

## 背景与决定

`dsh-model-pack`、`dsh-skill-pack`、`dsh-mcp-pack`、`dsh-plugin-pack` 做的是同一件事的四个切面：按工作区把某个领域的可见性交给一张具名策略表（**pack**）。四个包各自有一条 entry、一个设置页 section、一枚输入栏 chip、一套 `/api/*-pack/*` 路由和一条 `/pack-*` 命令。装齐之后，设置页侧栏有四行，输入栏有四枚 chip，术语表与 ADR 里有四份几乎同构的边界说明。

决定合并为**一个包**：`@dreanzy/dsh-space-pack`，版本从 `0.1.0` 起。具体十二条：

1. **一条 entry**（id `space-pack`），四个域作为包内模块在同一次 `apply` 里装配。整包同装同卸、同一个版本号。
2. **域名收进术语**：模型、技能、MCP、插件是四个**域（Domain）**；域内那张具名策略表仍叫 **pack**。包本身叫 **Space Pack**。
3. **域开关（Domain switch）**：按域关掉它对本进程的生效面——命令、提示词段、工具与拦截。关闭不等于卸载，名册与配置留在原处。
4. **路由属于配置面，始终注册**：域开关不撤路由。关闭的域仍可在设置页读写配置，只是不生效。这条同时否掉了「关闭后该 tab 只显示已关闭」。
5. **域开关的状态落在 `$DSH_HOME/packs/space/settings.json`，作用域是全局**（整个 DSH 安装），不按 profile、不按工作区。文件带 `version` 字段，因为 `settings.json` 这个名字是跨域通用的预留。
6. **设置页合并为一个 `settings.section`**：顶部四个域 tab，tab 顺序 = 启用域优先，组内 模型 > 技能 > MCP > 插件，默认选中第一个；域开关排在 tab 行右端。每个 tab 内部沿用今天那份整页布局。
7. **tab 首次激活时挂载，之后常驻隐藏**（`display: none`）。待保存改动与滚动位置因此跨 tab 保留；代价是四个域的数据订阅同时活着，非激活域要暂停定时探测。
8. **chip 合并为一枚**。文本按域拼接，格式 `[字母]名称pack`，字母用 emoji（`U+1F17C` 等负圈大写）；**域是 default pack 时整段省略**，**域被关闭时整段省略**；分隔符 `|` 只连接实际显示的项；全部省略时显示 `Space Pack`。
9. **新增一条聚合读**：`POST /api/space-pack/state` 返回四域摘要（启用状态、当前 pack 名、路由可用性），页头与 chip 读它。四域内部的整页仍读各自的 `/api/*-pack/{global,workspace,apply}`；**写不合并**，apply 仍按域分工。
10. **四条 `/sp-model`、`/sp-skill`、`/sp-mcp`、`/sp-plugin` 保留**，不提供 `/pack <域>` 聚合入口。
11. **`@dreanzy/dsh-pack-core` 内联进新包的 `src/core/`，core 包删除**。合并后它不再有跨包消费者。客户端共享层（`scripts/client-shared/`）继续存在，仍按 [ADR-0017](./0017-client-panel-shared-layer.md) 的构建期拼接工作，只是拼接输入从「一个包的四份文件」变成「一个共享层 + 四组域业务面」。
12. **旧四包 `npm deprecate`，目录保留一个版本周期**，下一个版本再删目录、删 `scripts/release.mjs` 的条目、删 e2e 里的旧包断言。新包**攒到 0.1.0 一次发**，不先发服务端半成品。

## 取代关系

这份决定让三份先前文档部分失效，逐段写清楚，避免以后两份文档互相矛盾：

- [ADR-0001](./0001-multi-bundle-monorepo.md)：**「每个插件一个独立 bundle 包、各自声明 patch、各自版本与发布」被取代**。其中「单包多 entry 被否」的结论仍然有效——本次正是单包单 entry，没有走多 entry。
- [ADR-0002](./0002-keep-workspace-plugins-separate.md)：**整体被取代**。「三个按工作区裁剪的插件保持独立发行」不再成立；它的其余结论（工作区以路径识别、不走 `ctx.workspaceRegistry`）仍由根术语表承担。
- [ADR-0007](./0007-shared-core-package.md)：**「抽出 `@dreanzy/dsh-pack-core`、四包各自发版」被取代**；它的边界表在包内仍然有效——`src/core/` 收什么、不收什么（`hooks`、条目 schema、mcp 的 carrier/pool/gate、写循环的短路语义）照旧执行。ADR-0017 的客户端结论不受影响，继续有效。
- `GLOSSARY.md`：「共享核心」不再是一个独立发布的包；「一包一 entry」**仍然成立**。

## 考虑过的替代方案

- **一个包、四条 entry**：保留按域回滚与宿主级行启停。否掉：四条 entry 共享版本号与构建，四项 `inject` 的并集本来就得一起满足，多出来的只是四个 patch 行。
- **保留 `dsh-pack-core` 作为第六个包**：唯一消费者会是新包自己，等于给单包加一层跨包边界。否掉。
- **关闭域时撤掉路由**：设置页那个 tab 会变成只读的「已关闭」，先关掉、改好配置、再打开这个最自然的动作做不成。否掉。
- **域开关塞进各域 `packs.json` 的 `ui` 段**：关掉技能域要写进技能域自己的文件，而关闭恰恰意味着那个域不该被依赖。否掉。
- **客户端并发打四份旧 `global` 路由拼摘要**：四份读发生在四个时刻，页头的启用状态与 pack 名可能互相矛盾。否掉。
- **chip 保留四枚、只把设置页合并**：输入栏的拥挤与重复入口正是这次要解决的问题的一半。否掉。
- **合成一份 12000 行的 `panel.js`**：四份业务面各自 3000 行上下，合并后没人能改。否掉，采用「共享层拼一次 + 四组域业务面」。
- **`1.0.0` 起步**：会让使用者把它当稳定版接线，而合并后的形态还需要打磨。否掉。

## 后果

- **落盘路径一个字不动**：四域继续读写 `$DSH_HOME/packs/{model,skill,mcp,plugin}/`。老用户的 pack 名册、绑定表、组注册表升级后直接可用，无迁移代码。
- **双面板是已知且接受的过渡态**：旧四包与新包同装会出现五个 section、五枚 chip。不做运行时探测，靠 `npm deprecate` 与 README 迁移段处理。
- **`e2e.mjs` 的判据改变**：四包对坏命令回同一个 code 变成四域对坏命令回同一个 code，守卫对象不变；新增「关掉某域后提示词段/工具/拦截消失，而路由仍能读出原配置」。
- **`check-panels.mjs` 的检查对象从四个包变成四个域**，并需要认识两级 CSS 前缀（`dsh-space-pack` + 域名）。
- **`mutation.mjs` 新增两条变异**：「域开关读了但恒按 true 处理」「关闭的域仍注入提示词段」。判据沿用现有规矩：每个变异至少被一层抓住，抓不住即退出 1；变异落在源码，不落在产物上。
- **0.x 意味着 API 未冻结**：README 必须明写这一点，否则使用者会按稳定版接线。
- **`settings.json` 是跨域全局名字**：将来第二个不带域归属的设置项会想用这个名字，届时加命名空间或升成目录；文件内的 `version` 是退路。
- **MCP 域的按需工具随开关增删。** 关闭时释放三个注册器的 disposer，打开时重新探测并注册；探测结果缓存在进程内，不会每次重连。闸门、托管挂载、遮蔽与名册段同样随开关立即切换。

## 参考

- [ADR-0001](./0001-multi-bundle-monorepo.md)、[ADR-0002](./0002-keep-workspace-plugins-separate.md)、[ADR-0007](./0007-shared-core-package.md)：被取代或部分取代的三份前序决定。
- [ADR-0017](./0017-client-panel-shared-layer.md)：客户端共享层，本次继续沿用。
- [ADR-0006](./0006-pending-changes-before-commit.md)：待保存改动，决定「tab 常驻隐藏」的直接原因。
- [docs/ui-baseline.md](../ui-baseline.md)：第 6 条（chip 尺寸）、第 13 条（样式表每个挂载点各注入一次），合并后仍适用。
- `GLOSSARY.md`：Space Pack、域、域开关、pack、绑定命令。