# Glossary Map

## Contexts

- [dsh-space-pack](./packages/dsh-space-pack): 合并后的单一插件包，四个域（模型、技能、MCP、插件）住在同一条 entry 里。四个域的术语随 [ADR-0024](./docs/adr/0024-remove-legacy-pack-directories.md) 从旧四包迁入本包 `docs/<域>/`

  - [模型域](./packages/dsh-space-pack/docs/model/GLOSSARY.md): 按工作区决定新建会话模型路由的领域词汇；与三个 manager 同属「按工作区求值」家族，被管理对象从可见性换成了模型路由
  - [技能域](./packages/dsh-space-pack/docs/skill/GLOSSARY.md): 按工作区绑定 pack 来控制 skill 可见性的领域词汇
  - [MCP 域](./packages/dsh-space-pack/docs/mcp/GLOSSARY.md): 按工作区控制 MCP 服务器可见性与加载方式的领域词汇
  - [插件域](./packages/dsh-space-pack/docs/plugin/GLOSSARY.md): 按工作区停用插件（工具 + 提示词段）的领域词汇

- [仓库全局](./GLOSSARY.md): DSH 装配语义、四个域共有的作用域词汇，以及仓库组织约定
- [dsh-lsp-lens](./packages/dsh-lsp-lens/GLOSSARY.md): 把语言服务器诊断在改完代码后回灌给模型的领域词汇（回灌、脏文件、发现来源、待处理）
- [dsh-tui-opencode-usage](./packages/dsh-tui-opencode-usage/GLOSSARY.md): 在 dsh-tui 底栏常显 opencode-go 订阅用量的终端插件领域词汇（底栏字段、字段槽、用量窗口、峰谷档、重显、会话挂载）
- [dsh-tui-web-gate](./packages/dsh-tui-web-gate/GLOSSARY.md): 在 dsh-tui 里按需打开本进程 Web GUI 的领域词汇（Web GUI 门、本进程 Web GUI、登录 URL、按需打开、宿主终端、宿主浏览器块、浏览器块通道、终端内打开、失败退化）

- [dsh-attachment-cleanup](./packages/dsh-attachment-cleanup/GLOSSARY.md): 把无人引用的附件对象搬进 `~/.dsh-cleanup` 并按天数回收的领域词汇（孤儿附件、引用、仅提及、清理天数、销毁天数、提醒开关、清理批次、安全垫）

- [dsh-tui-session-cleanup](./packages/dsh-tui-session-cleanup/GLOSSARY.md): 在 dsh-tui 里删除会话的领域词汇（删除、归档、待删态、受保护会话、被占用的会话、运行中的会话、工作区范围、清理命令）

## Relationships

- 域级术语依赖全局术语定义的外部契约（bundle、entry、patch、profile），不重新定义。
- 四个域共有的作用域词汇——工作区、层、跟随、覆盖、求值链、能力项——只由根术语表定义，域级不重复；域级只声明自己的求值链形状。
- 技能域与插件域的求值链带组级：先读工作区绑定的 pack（项级、组级），再读 `default` pack（项级、组级）。
- MCP 域的求值链逐字段独立：同一行上「允许」「模式」「工具规则」「描述」各自跟随或覆盖；`dynamic` 是覆盖，`null` 才是跟随。
- 插件域的作用单位是插件（包），一个开关同时摘掉该插件注册的工具与注入的提示词段；它取代了早期按单个工具裁剪的思路。
- 「残留键」与「当前名册」由根术语表定义，四域共用同一套判定（策略里有、名册里没有），但名册来源各不相同：插件域用当前 profile 装了的包名（见 [ADR 0002](./packages/dsh-space-pack/docs/plugin/adr/0002-catalog-scope-is-current-profile.md)），技能域用宿主快照，MCP 域用 Loader 里的行，模型域无此概念。
- 四域共用「按工作区裁剪模型可见性」这层语义，但被管理的对象不同（skill、插件的贡献、MCP 的行、模型路由）。共用的服务端骨架见 [ADR 0007](./docs/adr/0007-shared-core-package.md)；只共享词汇的旧结论见 [ADR 0002](./docs/adr/0002-keep-workspace-plugins-separate.md)。
- 模型域复用同一套作用域词汇（工作区、层、跟随、覆盖、求值链），但被管理对象不是「模型可见的什么」，而是模型路由本身：会话路由经 `agent.model` 写进会话日志，档位路由经 `agentOptions` 交给子智能体派发。它因而不并入另外三个域，取舍与路线见 [ADR 0003](./docs/adr/0003-model-scheme-over-agent-preset.md)。
- 「待删态」与根表的「删除的确认态」是同一意图的两种语域，各自定义、不互相替代：前者是键盘语域（`Ctrl+D` 进入，`esc`/别的键/超时退出），后者是点击语域（按钮进危险态，点别处/超时复原）。
