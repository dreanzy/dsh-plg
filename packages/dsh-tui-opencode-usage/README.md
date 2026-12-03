# @dreanzy/dsh-tui-opencode-usage

在 **dsh-tui** 底栏常显 opencode-go 订阅用量。三段百分比 + 一档峰谷价格，鼠标悬停给详情。

## 底栏长什么样

```
off|0%|12%|13%
```

四段：**峰谷档**、5 小时、周、月的**已用百分比**，在**同一个字段**里（宿主会在相邻字段之间插 ` · `，两段永远拼不成一个串）。指针停在这一段上时，宿主把底栏上方的补充行换成：

```
5h 0% 重置 09:41 · 周 12% 重置 周一 · 月 13% 重置 1/1 · 峰谷 off 低价 09:00–12:00 14:00–18:00 ×2 · 更新 01:05
```

规则：

- **只在当前模型 `provider === 'opencode-go'` 时出现**；换到别的 provider 立刻消失。
- 模型不参与峰谷计价（`cost.multipliers` 为空）时省略第一段，只剩 `0%|12%|13%`。实测 37 个模型里只有 `deepseek-v4.1-flash` 与 `deepseek-v4-pro` 参与。
- 峰谷档：`off` 绿（低价）、`on` 红（高价），按 UTC 时段表与本地时钟判定。
- 整段只有一个颜色（`setField` 没有字形属性，加不了粗）：**峰谷档独占颜色** —— `off` 绿、`on` 红；不参与峰谷计价的模型按用量阈值着色（<80% 暗、80–95% 黄、≥95% 红）。
- **用量 ≥80% 的窗口在数字后打 `!`**，例如 `on|0%|13%|85%!`。标记是文本，不是加粗；换标记只改 `src/format.ts` 的 `HOT_MARK`。
- **启动与 `/resume` 都会显示**：事件（`session/created`、`session/event`、`modelSelection` 变化）直接采纳回调里的会话；另外每 3 秒按 `sessions.list()` 的进入顺序对账一次，兜住没有事件的启动与 resume。首条请求前模型依次取 `modelSelection` 投影 → `agent.model.current()`（回落到 live options）→ `agentDefaultModel.currentSelection()`。
- 无 key、401、断网：**不显示占位**。有历史快照时继续显示上一次的值，详情末尾标「取数失败」。
- `rate-limited` 只进详情，不改底栏颜色。

## 取数

| 用途 | 端点 | 频率 |
| --- | --- | --- |
| 三个窗口的已用百分比 | `GET https://opencode.ai/inference/go/v1/usage`（Bearer） | 60 秒 |
| 峰谷时段表与月度额度 | `GET https://opencode.ai/inference/go/v1/models`（免鉴权） | 启动一次 + 6 小时 |

凭据顺序：`OPENCODE_API_KEY` 环境变量 → `$DSH_HOME/.credentials.yaml`（默认 `~/.dsh`）`refs` 段里 `DSH_OPENCODE_GO_ACCOUNT_*`。只读匹配的那一行，不写、不打印、不进日志。

## 安装

包是 cordis 插件 + `dsh.bundle.patch`，与其它 dsh 插件同形态；当前标记 `private: true`，未发布到 registry。

1. 构建：`node <repo>/node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/bin/tsc -p tsconfig.json`（或 `pnpm build`）。
2. 装进 dsh-tui 的 profile（`$DSH_HOME/profiles/dsh-tui`）：`/plugin install <spec>`（TUI 内）或 `dsh plugin --profile dsh-tui add <spec>`。
3. 重启 TUI。新装第三方 UI bundle 是否免重启，作者文档没给承诺（`guide/dsh-tui-guide/plugins.md` 只写「不重启不保证出现」），按需重启。

## 测试

```powershell
node --test --test-isolation=none test/
```

宿主准入冒烟（用真实 `TuiStatusStore` 验证两段字段被接收且保序）：

```powershell
$env:DSH_TUI_HOME = "$(npm root -g)/@deepseek-harness-tui/dsh-tui"
node --test --test-isolation=none test/admission.test.js
```

未设置 `DSH_TUI_HOME` 时该用例跳过。

## 已知边界

- **「当前会话」是启发式**：取 `sessions.list()` 里最后一个根会话（`header.parentSession` 为空）。`dsh-tui` 没有向插件公开「屏幕上那个会话」，定时任务或后台新建根会话时会短暂抢占字段。
- 峰谷时段按固定 UTC 日期换算到本地时区，跨午夜的时段不折行。
- 排查开关：`OPENCODE_USAGE_DEBUG=<文件路径>` 会让插件逐点写 `render visible=…` / `sync sessions=…`，不设就不写。
- 只认 provider `opencode-go`；`opencode`（zen）不在范围内。