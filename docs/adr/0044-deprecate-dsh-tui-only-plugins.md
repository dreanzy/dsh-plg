# 废弃 dsh-tui 专属插件（DSH 0.3.0-rc.3 收尾）

> 状态：第 2 条中继续观察 dsh-tui、保留其观察条目的部分已被 [ADR-0045](./0045-stop-observing-dsh-tui.md) 修订（2026-12-17）。

跟随 DSH 0.3.0-rc.3 收尾时，废弃两个只服务 dsh-tui 的 private 包：`@dreanzy/dsh-tui-opencode-usage`（底栏用量）与 `@dreanzy/dsh-tui-web-gate`（`/open-web`）。两者未发布 npm、不在任何 profile 装配里，保留它们只增加对第三方私有服务的适配维护面；按工作区裁剪可见性的 Space Pack 与清理会话的 `dsh-session-cleanup` 继续保留，并继续对 dsh-tui 可选服务做探测。删除范围沿用 [ADR-0040](./0040-upgrade-dsh-0.3.0-rc.2.md) 删除 `dsh-lsp-lens` 的先例：包目录、术语表链接与专属观察条目一并清理，历史 ADR 不改写。

## 决定

1. **删除两个 TUI 专属包**：移除 `packages/dsh-tui-opencode-usage`、`packages/dsh-tui-web-gate` 目录、[GLOSSARY-MAP.md](../../GLOSSARY-MAP.md) 两条链接与观察清单 7 条专属条目（`tui-status-field-ownership`、`tui-session-projection-model-selection`、`opencode-go-usage-endpoint`、`web-gui-open-services`、`tern-ctl-browser-open`、`tui-session-mounts`、`tui-session-switched-notification`）；lockfile 去掉两个 importer。
2. **保留的包继续兼容 TUI**：Space Pack、`dsh-session-cleanup` 对 `tuiCommandTrees`、`tuiStatus`、`sessionMounts` 等可选探测保留；`dsh-tui-peer-freeze`、`tui-status-setfield-budget` 等仍在用的观察条目保留，位置锚到保留包。`dsh-tui` 0.21.3 的 `@deepseek-ai/dsh-*` peer 最高只到 `0.3.0-rc.2`；本机 DSH 为 `0.3.0-rc.3`，不匹配是未解决的既有风险，记录在观察清单，不阻塞 Web。
3. **不覆写 rc.3 内置 chat 预设**：`dsh-tool-registry-native` 的 `Config.allow` 在 rc.3 的 `chat` 预设里只放行 `web_search`/`web_fetch`；四域插件不把自己的工具塞进 chat 会话，确有需要时按 rc.3 升级指南覆写 `preset-chat.config.plugins`。
4. **Space Pack 客户端 `apply` 整体兜底**：[shell.js](../../packages/dsh-space-pack/client/shell.js) 的 `apply(ctx)` 包外层 try/catch，`ctx.__spacePack` 赋值局部兜底；宿主 ctx 拒绝挂通道时只记日志、后续注册继续，不外抛拖垮 client entry，生成物 `client.js` 重建。`OfficialManagerView.configured`/`status` 收紧为必填，贴齐宿主 `McpManagedServerView`。

## 考虑过的替代方案

### 保留两个 TUI 包继续适配 rc.3

否决（用户决定）。两者 `private`、未被 profile 引用、npm 无发布物，且依赖 dsh-tui 的私有底栏与挂载账本；继续适配的维护成本高于保留的功能。

### 在 chat 预设里覆写一份包含本插件工具的列表

否决（用户决定）。四域的预期使用面是标准/PTC 工作区会话；chat 保持上游只读 web 工具语义，避免多维护一份要跟着上游走的预设。

## 后果

- 不再提供 TUI 底栏 opencode-go 用量显示与 `/open-web` 命令；相关观察条目不再维护。
- 标准/PTC 会话中的工作区 pack 行为不变；chat 会话沿用上游 rc.3 默认工具面。
- Web 客户端入口的意外只降级为缺失或刷新失效，不再外抛。
- `dsh-tui` 0.21.3 与 DSH `0.3.0-rc.3` 的 peer 不匹配仍在；升级 dsh-tui 覆盖 rc.3 前按观察清单处理。
