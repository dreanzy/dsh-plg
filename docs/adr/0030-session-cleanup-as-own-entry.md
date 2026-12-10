# 会话删除另立入口，直调 archive-manager 的删除

生效版本 0.1.0（待发布）。dst 的 `/resume` 对 DSH 会话没有删除入口，而且那是**后端契约上的缺**，不是 UI 上的疏忽；插件又进不去那个屏幕。所以删除做成一条新命令 + 一个全屏 scene，删除动作直调 archive-manager 挂在 `workspaceRegistry` 上的实现。

## 背景

dst 的 `/resume` 实现在 `SessionSupervisor.js`，删除键写成 `!dshBackend && Ctrl+D`。这条门控的原因是通道：删除走 `channel.deleteSession` → `deps.catalog.delete`，而 `catalog` 就是 `AgentBackend.catalog`（`agent/backend.d.ts`）。DSH 内核**刻意不是** `AgentBackend`——`backend-registry.js` 的 `DSH_MANIFEST` 注释写明「not an `AgentBackend`」，`capabilities: []`——所以 `catalog` 恒为 `undefined`，`deleteSession` 只会 `unavailable('resume')` 返回 `false`。

插件侧同样没有出口：

- `/resume` 是内置本地命令，插件命令合并时 locals 优先，同名接管不了。
- `SessionSupervisor` 是内置 screen，插件 `tuiScenes` 注册的 scene 只能由插件自己的命令打开。
- `tuiShortcuts` 文档把 session browser 明确排除在匹配范围外（"Overlays … and the session browser own the keyboard while open"）。

archive-manager 已经把完整实现挂在了 `workspaceRegistry` 上：`installArchiveWorkspace` 把 `ArchiveWorkspaceRegistry.prototype` 的全部方法拷到活的服务对象，`deleteSession` 是其中之一。它做的事比「删个文件」完整得多：flush live 会话、摘投影缓存、级联删子代理子会话、清 spill、端删会话目录（先验目录所有权、拒符号链接）、从工作区台账摘除、发 `api-session/removed`。

## 决定

1. 删除入口是一条新命令 `/session-cleanup` + 一个 `tuiScenes` 全屏 scene，不动 `/resume`。
2. 删除动作调 `ctx.get('workspaceRegistry').deleteSession(id)`，不调 dst 的 `channel.deleteSession`。
3. `deleteSessionCore` 里缺的三道守卫（当前绑定、运行中、跨进程占用）由本插件实现。

## 考虑过的替代方案

### 在 `/resume` 里加键

否决。没有扩展点：命令名被 locals 占着，`SessionSupervisor` 没有插件插槽，快捷键在 session browser 打开时不匹配。不改源码就做不到。

### patch dst 已发布的 `lib/`

否决。形式上不算改源码，实质上把 TUI 的发行节奏变成我们的维护负担——升级即失效，且失效方式是静默的（键还在，但按下去到了别人手里）。

### 用 `channel.deleteSession`

否决。DSH 后端没有 catalog，调用只会返回 `unavailable('resume')`，什么都不会发生。

### 给 dst 提 PR 加多选与删除

不否决，但不是本插件的路线。那条路是上游的改动，解决的是「dst 自己该会」，而这里要的是不改 dsh/dst 源码就能用。两条可以并存：上游做了之后，本插件的 scene 就该退役。

## 后果

- 用户要记住第二个入口；它与 `/resume` 并列，不是合并。
- 删除能力变成了「archive-manager 的 host 侧能力」。archive-manager 没装、被禁用、或 patch 没生效时，本插件不可用——scene 内红字说明原因，而不是静默什么都不做。
- `deleteSessionCore` 缺的三道守卫要自己写。写漏一条就等于绕过了 dst 自己的保护，而 dst 加那几道保护的代价是「删除键只在非 DSH 后端出现」——我们等于把那道保护搬到了自己身上。

## 何时重新考虑

- dst 把会话删除做成插件可用的扩展点（screen 插槽，或 `channel` 上暴露 DSH 的删除）——那时本插件的 scene 可以退役，只留一条命令转发。
- DSH 内核获得 `SessionCatalog`，`/resume` 对 DSH 会话能直接删——那时整个删除实现退回 dst，本插件只剩「多选 + 批量」这一层价值。
