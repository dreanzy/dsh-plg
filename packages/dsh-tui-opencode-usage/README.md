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
- **直接跟当前会话**：`session/created`、`session/event`、`modelSelection` 变化都直接采纳回调里的会话，配合落笔定时器在 ≤120ms 内更新底栏。TUI 的 `tui/session-switched` 通知本该更直接，但它的受控订阅要求包根有 `dsh-plugin.json` 的 verified Component 身份，本包暂未提供（见「已知边界」）。
- **模型只来自当前会话本身**：`modelSelection` 投影优先，Agent 的 live 路由只做兜底。读不到就不显示——不拿默认模型顶替。因此启动瞬间（`sessions=0`）与刚建的空会话都不会先画一段别人的用量。投影优先的来由见 [ADR 0032](../../docs/adr/0032-model-selection-projection-first.md)。
- **底栏写入不在事件回调里做**：会话事件派发跑在事件源的 activation 作用域里，宿主的 `tuiStatus.setField` 会拒绝这种调用（不抛错，只留一行宿主 warn）。所以事件只标脏，真正落笔交给插件上下文里的定时器（≤120ms），判据与来由见 [ADR 0038](../../docs/adr/0038-footer-write-from-plugin-context.md)。
- **兜底对账**每 3 秒一次：只用 `~/.dsh-tui/session-mounts.json`，且仅在本进程只挂着一个会话时把它当初始值；多个会话时不猜。同一会话在账本里出现两次（`model switch` 会让 registry 里同一个 SessionId 有两个 agent）按一个算。
- 无 key、401、断网：**不显示占位**。有历史快照时继续显示上一次的值，详情末尾标「取数失败」。
- **切换模型后多久生效**：切到 opencode-go **立刻取一次数**，不等下一次轮询；切走靠 3 秒对账消失。字段写入本身最多晚一次落笔周期（≤120ms）。相邻两次字段写入之间出现 5 分钟以上空白，即为故障。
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

- **「当前会话」靠事件与挂载集合**：`dsh-tui` 没有公开「屏幕上那个会话」的接口。`tui/session-switched` 的受控订阅要求包根有 `dsh-plugin.json` 的 verified Component 身份（实测报 `ComponentIdentityError`），本包没有，所以切换通知目前收不到；`/resume` 依赖 `session/created` 与 `session/event`，再加 3 秒对账兜底。
- 峰谷时段按固定 UTC 日期换算到本地时区，跨午夜的时段不折行。
- 排查开关：`OPENCODE_USAGE_DEBUG=<文件路径>` 会让插件逐点写 `event …` / `proj …` / `adopt …` / `render …` / `write … landed=…` / `sync …`，按 pid 分文件（`<路径>.<pid>.log`），不设就不写。
- 只认 provider `opencode-go`；`opencode`（zen）不在范围内。