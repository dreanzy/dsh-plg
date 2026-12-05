# 删除旧四包与 pack-core 目录

## 背景与决定

[ADR-0023](./0023-merge-four-packs-into-space-pack.md) 第 12 条写的是「旧四包 `npm deprecate`，目录保留一个版本周期，下一个版本再删目录、删 `scripts/release.mjs` 的条目、删 e2e 里的旧包断言」。2026-12-05 已发布并 deprecate 旧四包的 0.4.0（连同全部历史版本），Space Pack 0.1.1 与 lsp-lens 0.1.1 也已上线。

决定把这条执行完：

1. **删五个目录**：`dsh-model-pack`、`dsh-skill-pack`、`dsh-mcp-pack`、`dsh-plugin-pack`、`dsh-pack-core`。core 的唯一消费者是前四个包，删完它没有下游；活的那份是 space-pack 的 `src/core/`。
2. **不等下一个版本**。ADR-0023 的「一个版本周期」防的是用户措手不及，而**删仓库目录不撤已发布版本**：registry 上的 0.4.0 永远可装，受影响的只有「从源码安装」这条路与仓库自身的可读性。再等一版不会获得新信息，只会让死代码多活一个周期。
3. **四包自带文档迁入** `packages/dsh-space-pack/docs/<域>/`：9 份 ADR、3 份 `host-pitfalls.md`、2 份专项（`postmortem-workspace-visibility.md`、`migration-disabled-skills.md`）、4 份领域 `GLOSSARY.md`。`docs/dsh-api-watch.md` 有 5 处、`GLOSSARY-MAP.md` 有 1 处在引用这些路径，搬完只改前缀，一条不断。
4. **四包 README 不迁**。它们是包的对外门面，包名、安装命令（`/sp-*`）、chip 形态都已变；留在 git 历史里比搬进新包更诚实。
5. **脚本同步**：`release.mjs` 的 `ALL` 只剩 `dsh-space-pack` 与 `dsh-lsp-lens`，`withRealCoreVersion` 连同 `pendingRestores`、信号处理器整块删除（没有 `workspace:` 依赖就没有要改写的清单）；`check-panels.mjs` 的规则改为按域索引，并用 `domainOf()` 兼容单域包目录名；`mutation.mjs` 的 16 处路径改到 space-pack 的域目录，锚点逐条修到命中。
6. `e2e.mjs` 增加 `--tarball`：用 `npm pack` 的 tgz 装 profile。此前 e2e 走 `link:`，`files` / `exports` / `prepublishOnly` 全不参与，打包漏文件也能全绿。

## 考虑过的替代方案

**保留 core 目录一个周期。** 否掉。它没有下游，也没有测试跑它——留着只会让人以为还有两个发布单元。

**只删 `src/`，保留 README 与 docs 当历史。** 否掉。一个只剩 README 的目录看起来仍像包，`pnpm install` 还会尝试 link 它；历史该由 git 承担，不是由半死的目录承担。

**四包 README 一起搬进 `docs/<域>/README.md`。** 否掉。读者会把「安装 `@dreanzy/dsh-mcp-pack`」当成现行指令，而那个包已经 deprecated。

**把文档只留在 git 历史，六处引用改成「见 git 历史」。** 否掉。`host-pitfalls.md` 记的是宿主行为坑，是仓库最有价值的资产之一，不该要求读者去翻提交。

## 后果

- `packages/` 从 9 个目录降到 4 个：space-pack、lsp-lens、两个 tui 插件。
- 源码安装的旧包名彻底失效（github 路径指向的目录不存在）。registry 上的 0.4.0 不受影响。
- `docs/dsh-api-watch.md` 里的路径已改指域目录，但**行号仍是合并前的**，可能偏移；文件头已注明。
- 四份领域术语从「包级 GLOSSARY」变成「域级 GLOSSARY」，`GLOSSARY-MAP.md` 的 Contexts 从六个减到五个。
- `release.mjs` 不再处理 `workspace:` 协议。将来若有包重新需要，得把那段写回来——这是有意接受的代价，见「删优于加」。
- 旧包的 `npm deprecate` 提示指向 Space Pack，与本文并存：版本还在 registry 上，迁移路径仍然有效。

## 参考

- [ADR-0023](./0023-merge-four-packs-into-space-pack.md)：合并决定与「一个版本周期」的原始表述，本文执行其第 12 条。
- [ADR-0007](./0007-shared-core-package.md)：共享核心的边界，包已删、边界仍按它执行。
- [ADR-0017](./0017-client-panel-shared-layer.md)：客户端共享层的构建期拼接，不受本次删除影响。
- `GLOSSARY-MAP.md`：域级术语的新落点。
