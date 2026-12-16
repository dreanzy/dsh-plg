# 全局属性只存 default，pack 只覆盖开合

> 状态：MCP 部分已被 [MCP ADR-0003](../packages/dsh-space-pack/docs/mcp/adr/0003-use-official-on-demand-and-manager.md) 取代（2026-12-16）。MCP 的 `mode` / `tools` / `description` 三个全局属性已删除，加载方式归官方每台服务器的 `toolLoading`，工具过滤规则与描述已废弃；MCP pack 只剩 `enabled`。其余域与「pack 只覆盖开合、全局属性不随 pack 变化」的一般原则仍有效。以下为历史决策记录。

## 背景与决定

MCP 的一行有四个字段：`enabled` / `mode` / `tools` / `description`。后三项回答的是「这台 server 本身怎么加载、说什么」，与工作区无关；只有 `enabled`（列不列给模型）才按目录变化。

它们物理上写在 `packs.json` 的 `packs.default.rows.<rowKey>` 里，读起来像是「`default` 这张 pack 恰好是值源」。本决定把这件事说清，并按同一个判断收紧写侧：

1. **求值只有一条链。** `enabled` 走「绑定 pack → default → 内置缺省」四环；`mode` / `tools` / `description` 合称**全局属性**，只读 `default` 的对应行。别的 pack 里出现这三项一律不参与求值。
2. **写侧拒绝无效记录。** `packId !== default` 的补丁里带非 `null` 的全局属性，整批返回 `bad-request`。`null` 与全 `null` 补丁照常放行——那是删除语义（删托管定义时要靠它清掉各 pack 里的残留键），不是覆盖。
3. **创建托管 server 时可同时填描述。** 描述属于策略、定义属于 `servers.json`，两套存储照旧分开；前端在创建时串行两条请求（先 `upsert` 定义，再往 `default` 写描述），第二条失败提示「已创建，描述未保存」。

## 考虑过的替代方案

### 把三项搬进独立容器（`servers.json` 的字段，或 `packs.json` 里另开 `global` 段）

做法：按 `serverName` 索引，物理上也跟 server 走。

否掉的理由是成本远超收益：要动 `RowPolicy` 的四字段形状、序列化、副本的深拷贝、残留键的计算，以及四个领域同一套信封口径的对照。换来的是「文件位置看起来更像 server 表」，而求值语义一个字都不用变。真正会咬人的只是「写入落盘却不生效」，拦一处就够。

### 让 pack 也能覆盖 `mode`

否掉的理由：同一台 server 在美术目录 `lazy`、在开发目录 `eager`，出问题时排查要从「这个目录绑了哪张 pack」开始，而症状是「工具时有时无」。按工作区换加载方式没有真实场景支撑。

### 后端 `upsert` 收一个可选 `description`，服务端内部补写策略

否掉的理由：`routes.ts` 刻意把「策略」与「定义」分成两套存储、两套校验，合并会立刻造出「一个请求写两个文件」的半原子语义——失败时用户分不清哪一半写成了。前端串行两条虽然也不原子，但错误点落在用户看得见的那一步。

## 后果

- 非 `default` pack 里历史遗留的这三项（旧工作区层迁移而来）永久不生效，且今后再写入会被拒；面板在 pack 页只显示一行「全局值在 MCP 页设置」的提示。
- `default` 保持可绑定：工作区绑它，等于吃全局默认。禁止绑会让「跟随全局」这个配置无法表达。
- 删除托管定义时的清理路径依赖「`null` 放行」，改拦截规则时必须同时跑 `test/domains/mcp/routes.test.js` 里删定义那条用例。
- 术语表把三项命名为**全局属性**，求值链从四行缩到两行，避免读者把 `default` 当成值源。

## 何时重新考虑

- 宿主给出 per-server 的全局配置存储（不属于任何 pack、也不属于插件策略），三项搬过去就是自然归位。
- 出现「同一台 server 在不同工作区必须用不同加载方式」的真实需求，且能给出排查路径；届时先补一条 ADR，再动求值链。
