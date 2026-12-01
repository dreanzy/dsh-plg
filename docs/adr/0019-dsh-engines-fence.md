# 声明 engines.dsh 上界到 0.2.3 之前，不做跨代探测

## 背景与决定

五个包原先只声明 `engines.node`，没有 `engines.dsh`。宿主兼容性实际靠 `@deepseek-ai/dsh-home-paths` 的依赖区间 `^0.2.0-rc.2 || ^0.2.1-0 || ^0.2.2-rc.0` 间接封顶——三者合并等于 `>=0.2.0-rc.2 <0.3.0-0`，**放行 0.2.3 全线**。

宿主在 `0.2.3-alpha.3` 删除了 `dsh-tools` 的 `tools.schemas()` 与私有的 `tools.view()`（上游 `dsh-skill-scope` 的 v0.5.0 记录了这一迁移）。而 `packages/dsh-mcp-pack/src/hooks.ts` 的 `denyFor` 只用 `view(scope).restrictableNames` 一档，取不到就返回空数组：`const view = tools?.view; if (tools === null || typeof view !== 'function') return []`。

后果不是报错，是**用户关掉的 server 其工具仍然对模型可见**，日志一行没有。本仓库也没有任何宿主版本探测（在 `src` 里 grep `visible` / `schemas` 零命中），所以升级后既不会坏得明显，也不会被拦住。

决定：五个包的 `engines` 增加 `"dsh": ">=0.2.2-rc.1 <0.2.3-0"`。

依据 `dsh-app-boot` 的判定规则：`engines.dsh` 一旦声明就**单独决定**，`peerDependencies` 里的 dsh 项被忽略（`dsh-app-boot/lib/index.js:7992-8011`，官方 JSDoc 明写 An own `engines.dsh` range decides alone and peerDependencies are ignored）。下限取 `0.2.2-rc.1` 是因为 `docs/dsh-api-watch.md` 各条的「起始版本」都定在这一代；上界写 `<0.2.3-0` 而不是 `<0.2.3`，因为预发布参与比较时后者会放行 `0.2.3-alpha.x`。

## 考虑过的替代方案

**照上游做四档探测链（`visible → schemas → names().known → getAll`）。** 否掉。`dsh-skill-scope` 是单插件，探测链只在它的 `hooks.ts` 一处；这里是四包 monorepo，同一条链要在 `mcp-pack`、`plugin-pack`、`skill-pack` 三处各维护一份，而 `getAll` 在 PTC 会话里经 `selectRoot` 只剩程序入口、把 43 个工具静默画成 1 条这类坑，每个包都要各自踩一遍。声明上界把「升级」变成一次显式决策。

**上界只封到 0.2.2 补丁线。** 否掉。上游 v0.4.2 的教训正是封太紧：它的上界曾停在补丁线，宿主一升到 `0.2.3-alpha` 插件就在 preflight 被判不兼容并停用，而那时它其实已经适配。本机装机版是 `0.2.2-rc.5`，必须放行整个 `0.2.2` 线（含 rc）。

**把依赖区间也同步收紧到 `<0.2.3-0`。** 否掉。上游的规则是「`engines.dsh` 与依赖、peer 用同一区间」，理由是区间不一致会让 pnpm 在新宿主上另解析一份 `0.2.2.x`，插件同时加载两份 dsh 包。那条风险的前提是依赖里有**有状态**的 dsh 包（`dsh-tools` / `dsh-agent` 之类）；本仓库的 dsh 依赖只有 `dsh-home-paths` 与 `dsh-atomic-write`，都是无状态纯函数，两份不构成状态分裂。收紧依赖区间的代价是宿主升级时在 `pnpm install` 阶段炸掉，而 `engines.dsh` 给的是插件 preflight 阶段的干净拒绝——后者的报错位置更对。

## 后果

- 宿主升到 `0.2.3` 任何版本时，五个包会在装载前的兼容性判定阶段被拒绝，而不是静默失效。这是本决定唯一想要的效果。
- 适配 `0.2.3` 时要做两件事：把 `denyFor` 换成新 API，把 `engines.dsh` 上界抬到 `<0.4.0-0`（与上游同口径）。
- 依赖区间保持宽松，宿主升级时 pnpm 可能装到比 `engines.dsh` 允许的更新的 `dsh-home-paths`；它是纯函数，无害。
- `0.2.2-rc.1` 之前的宿主无法安装。本仓库没有为那一代做过任何验证，拒装比装作支持诚实。

## 参考

- `docs/dsh-api-watch.md`：本仓库对 `@deepseek-ai/*` 的脆弱依赖清单。
- 上游 `dsh-skill-scope` v0.5.0 release notes：`tools.schemas()` 与 `tools.view()` 被删除的那一代。
