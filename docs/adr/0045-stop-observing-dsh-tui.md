# 停止观察 dsh-tui

用户决定：dsh-tui 相关的后续都可以忽略，不再把它作为上游观察对象。Space Pack 与 `dsh-session-cleanup` 对 TUI 可选服务的探测代码保留，但不再维护对应的 API 观察条目，不再在 `my-dsh-upstream-check` 的 `dsh-packages` 目标里做 dsh-tui peer 交叉校验或报告它的版本状态。这修订 [ADR-0044](./0044-deprecate-dsh-tui-only-plugins.md) 第 2 条中继续观察 dsh-tui 的部分。

## 决定

1. 从 [docs/dsh-api-watch.md](../dsh-api-watch.md) 删除剩余 8 条 dsh-tui 相关条目：`tui-command-trees`、`tui-session-switched`、`tui-status-setfield-budget`、`dsh-tui-peer-freeze`、`tui-session-mounts-occupancy`、`tui-session-summary-updated-at`、`dst-session-index-hasprompt`、`tui-settings-section-write-op`；scope 收敛为 `@deepseek-ai/*` 与外部端点。
2. `my-dsh-upstream-check` 的 `dsh-packages` 目标删掉 dsh-tui 交叉校验一节，报告附加项不再列 dsh-tui peer；技能描述不再提 dsh-tui。
3. 运行时探测、术语与历史 ADR 不改写；活动源码注释里指向已删观察条目的引用同步去掉。`GLOSSARY.md` 的「补全树」仍描述能力，去掉「登记在观察清单」的声明。

## 考虑过的替代方案

### 继续观察 dsh-tui 以守住 TUI 兼容

否决（用户决定）。两个 TUI 专属包已废弃，保留的包只把 TUI 服务当可选增强；不再把 dsh-tui 当作兼容目标。

## 后果

- TUI 可选探测保留，但 TUI 接口变化不再有观察条目或技能检查兜底；降级为无补全、无底栏时不会提前预警。
- 观察清单剩 27 条：replica 11、fragile 16、blocked 0。
