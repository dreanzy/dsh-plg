# AGENTS.md

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/` in this repo. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label strings unchanged: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

多 context 布局：根 `GLOSSARY-MAP.md` 指向各 context 的术语表，系统级决策在 `docs/adr/`。本仓库的 context 单位是包——根 `GLOSSARY.md` 管装配语义与四域共有的作用域词汇，域级术语在 `packages/dsh-space-pack/docs/<域>/GLOSSARY.md`。见 `docs/agents/domain.md`。

## 上游 API 观察清单

`docs/dsh-api-watch.md` 记本项目对 `@deepseek-ai/*` 的脆弱依赖：官方没提供、本地手工复刻的规则，以及担心会变的接口。写代码时出现下面任一情况，当场加一条：

- 手工复刻宿主的规则或对象形状，因为对应的包不是依赖
- 用到某个接口，但觉得下游版本可能改名或改签名
- 绕过了某个限制，期待官方以后提供正规做法
- 想做某个能力，但上游还没提供接口或服务

每条必填一个可执行判据和一个退役条件：`check` + `retireWhen`（已落地的），或 `probe` + `unblocksWhen`（还没法做的）。缺一不收。条件达成就删，不留着。检查 DSH 更新时先过这份清单，见 `my-dsh-upstream-check`。

## 客户端插件红线

浏览器侧的 `client.js` 在 web boot 阶段加载。**它的任何异常都会把该 entry 判成 failed，进而让整个桌面端启动失败**——不是"面板不出来"，是 DSH 起不来。所以：

1. `apply` 必须整体包 `try/catch`，失败只 `console.error`，绝不外抛。
2. **服务是否在 `ctx` 上，由 `inject` 决定，不由环境决定**。没在 `inject` 里声明的服务，`ctx.remote` 这类属性访问得到 `undefined`；而 `ctx.get(name)` 对取不到的**已声明**服务会**抛错**，不是返回 `undefined`。两条一起看：想用某个服务就必须 `inject` 声明它，并且探测处包 `try/catch`。把 "避免硬依赖" 做成"从 inject 去掉"，只会让功能静默失效（模型目录读不到 → 所有下拉为空 → 看着像"不能编辑"）。
3. 这一步不能只靠 `node --check` 或假 ctx 冒烟——假 ctx 返回 undefined 会掩盖真实行为。冒烟时把 `get` 写成抛错版，才测得到降级路径。
4. 组件必须以稳定标识符注册（`const Card = (props) => ...`），不要传内联箭头函数：每次渲染都是新类型，React 会整棵卸载重挂，输入框逐字失焦。

## 宿主插件红线

`agent/created` 是 serial 派发，监听器抛错会让**会话创建失败**。所有 `applyOne` 路径包 `try/catch`，失败只 `logger.warn`；该回调里只做**有界**读盘（1–3 个小配置文件，结果按 cwd 缓存），不扫目录、不做无界遍历。

## 验收

改动插件后，**跑测试脚本不算验收完成**。测试只覆盖函数级行为，路由层、信封形状、跨包不一致都测不到——`mcp-pack` 的原型链 op 报 `internal` 就是这么漏掉的：其余三包已修，只有它没修，而单包测试全绿。

验收分两步，缺一不可：

1. **测试脚本**：`pnpm test`，或逐包 `node --test --test-isolation=none packages/<pkg>/test/`。
2. **隔离 profile 端到端**：`pnpm e2e`（即 `node scripts/e2e.mjs`）。它自己建 profile、装包、起服务、跑断言、清理，不碰 `~/.dsh/profiles`。手动做时见下面的步骤。

端到端判据：

- 每包至少覆盖：读初始状态、新建、改名、绑定、试算不落盘、删除、名册回到初始。
- 试算（`dryRun: true`）必须验证「响应变了但磁盘没变」，两条都要断言。
- **四域对比同一操作的信封 `code`**：不一致就是缺陷。`bad-request` 与 `internal` 混用会让客户端把输入错误当成服务端故障。
- 隔离 profile 用完即删，不留在 `~/.dsh/profiles/` 下。

web 服务有浏览器认证栅栏：无 cookie 的 `/api/*` 请求一律 401。端到端脚本要先完成认证——用 `~/.dsh/.credentials.yaml` 里的签名 secret 自签 cookie，或从启动 URL 的 `?token=` 换。凭据只在本机用，不进提交、不进文档。

### 变异测试：证明测试真的会红

`pnpm mutation`（即 `node scripts/mutation.mjs`）把**已知的 bug** 重新注入代码，看哪一层能抓住。

为什么需要它：「测试全绿」只说明没测到的地方没报错，不说明已知的错误会被抓住。2026-11-17 那轮分包页 bug（开关全显示成开、排序错、新建的包丢失）全是用户发现的，测试一条都没红。补完测试后用这个脚本量了一遍，才发现还有 3 个变异漏网——补上之后才敢说「下次能抓住」。

判据：**每个变异至少被一层抓住**。有漏网就退出 1 并列出是哪几个。

写新变异时：

- 单行、无转义用 `from` / `to`；多行片段用 `lines` + `repl`（1-based，含两端）。多行写 `from` 时 JS 字符串转义与源码转义叠在一起，锚点几乎必然失配。
- 变异要来自**真出过的 bug**，不是编出来的。编出来的变异只证明测试能抓编出来的错。
- 加一条「任何测试都不该抓」的自测变异，验证脚本本身会报红——否则脚本可能一直在安静地放行。

它不进 `pnpm test`：变异会改源码，不适合每次跑。改动测试或求值逻辑之后手动跑一次。

### 沙箱限制与绕开

本机 DSH 文件沙箱是 `workspace-write`，且**强制不完整**（`File sandbox enforcement is partial`）。下面几条是实测踩到的，不是猜测。

**写不出去的位置**：

- `~/.dsh/profiles/` —— `dsh <name> --from-default-profile web` 默认写这里，报 `EPERM: mkdtemp` 或 `EPERM: open ... cordis.yml`。**绕开**：先 `$env:DSH_HOME = (Resolve-Path .tmp/e2e/home).Path`，再跑 `dsh`。profile 落在工作区内，用完连 `.tmp/e2e` 一起删。
- `~/AppData/Local/pnpm-store-operation-locks/` —— `pnpm --filter <pkg> test` 报 `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`。**绕开**：不进 pnpm，直接 `node --test --test-isolation=none test/`（在包目录下），或 `node node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/bin/tsc -p tsconfig.json`（在仓库根下）。
- 上面的锁**不跟 `--store-dir`、也不跟 `npm_config_store_dir` 走**（实测两者都仍打到 `%LOCALAPPDATA%`），它跟 `os.homedir()` 走。所以 `pnpm e2e` 或 `node scripts/e2e.mjs` 在装包那步失败时，**绕开**：把 `USERPROFILE` 与 `HOME` 指到工作区内再跑，`dsh plugin add` 内部那条 pnpm 链也一起通。实测 `node scripts/e2e.mjs` 85/85 通过；代价是 pnpm store 与缓存落到工作区，首次会重新下载。跑完先确认没有 `dsh`/`node`/`pnpm` 残留进程，再删 `.tmp/e2e`、`.tmp/home` 与 store 目录，否则 `EBUSY`。

**管道被拦**：

- `<program> | <cmdlet>` 会报 `Access to the path '\\.\pipe\LOCAL\dotnet_...' is denied`。这是沙箱禁止程序打开命名管道，不是命令写错。**绕开**：不用管道，改用程序自己的输出参数（`git show <ref>:<path> --output=<file>`）或先落盘再读。注意 `--output=` 在部分 git 版本上同样静默失败（文件 0 字节），落盘后要 `Test-Path` + 查大小。
- `npx <tool>` 会先跑 `npx.ps1` 里的 `$NPM_PREFIX=(& $NODE_EXE ...)`，同样撞管道限制，报错但 `exit code` 仍是 0 —— **看起来成功，实际没跑**。**绕开**：直接 `node <path-to-bin>`。

**恢复被误改的文件**：

- `git checkout -- <path>` 可用。`git show <ref>:<path> > file` 与 `| Out-File` 都不可用（管道/重定向）。批量裁剪脚本改坏文件时，先 `git checkout` 恢复再重做，不要试图从管道拼回原文。

**后台任务与端口**：

- 端到端要起 web 服务，用 `run_in_background` 起，**不要用 `cmd /c "dsh ... > log 2>&1"`**：外层 `cmd` 会一直等 dsh 退出，dsh 又因为端口被占一直重试，两者互相卡死，日志文件也被占着删不掉。
- **端口被占时 dsh 的报错藏在 stderr**：`listen EADDRINUSE` 会让 `webserver` 插件判成 failed，但前台跑时这条被管道限制吞掉，表现是「进程起来了但端口不通」。换端口（3199 → 3201 → 3202）比重试快。
- **Windows 有 TCP 保留段**：`netsh interface ipv4 show excludedportrange protocol=tcp` 列出的区间里 listen 会报 `EACCES`（不是 `EADDRINUSE`），同样藏在 stderr 里。本机实测保留 3139–3238 与 3307–3406，所以 e2e 用 3300，不用 3210。换端口前先查这张表，否则会以为是代码问题。
- **在 DSH 自己的 bash 会话里跑 e2e，必须剔掉宿主注入的 `DSH_*` 环境变量**：`dsh-shell-env` 会把 `DSH_PROFILE_DIR` / `DSH_PROFILE` / `DSH_SESSION_ID` 注入进来，`spawn` 默认继承 `process.env`，隔离 profile 的进程于是读到**真实** profile 的路径。表现是「跨 profile 串味的断言永远通过」——它验的是真实 profile，不是隔离的那份。`scripts/e2e.mjs` 的 `childEnv()` 就是干这个的。
- **回退验证要连缓存一起清**：`catalog.json` 按指纹命中，回退代码后指纹没变，读的还是旧缓存，于是「回退了 bug 但断言仍绿」。验证断言有效性时先删 `.tmp/e2e` 与 `$DSH_HOME/packs/*/catalog.json`。
- **`job_kill` 只杀 job 本身，不保证杀掉它派生的子进程**。清理要两边都查：`job_list` 里没有 `running`，且 `Get-Process | Where-Object { $_.ProcessName -match 'dsh|node' }` 为空。只查一边会留下占着端口的孤儿进程，下一次启动就撞 `EADDRINUSE`。
- 清理 `.tmp/e2e` 前先确认进程已退：文件被占着时 `Remove-Item -Force` 会静默失败，`Test-Path` 仍返回 `True`。

**判据**：报错文本里出现 `\\.\pipe\LOCAL\dotnet_` 或 `EPERM` 且路径在 `~` 下，就是沙箱，不是代码问题。不要重试同一条命令，换上面任一条绕开路径。

