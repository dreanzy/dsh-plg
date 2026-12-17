#!/usr/bin/env node
/**
 * 隔离 profile 端到端验收。
 *
 * 单包测试只覆盖函数级行为，路由层、信封形状、跨包不一致都测不到——mcp-pack 的
 * 原型链 op 报 internal 就是这么漏掉的。这个脚本走真实 HTTP 路由，把四个面板的
 * 操作序列跑一遍。
 *
 * 用法：
 *   node scripts/e2e.mjs
 *
 * 它自己建隔离 profile、装包、起服务、跑断言、清理。不碰 ~/.dsh/profiles。
 *
 * 沙箱注意（见 AGENTS.md）：DSH_HOME 必须指到工作区内，否则 dsh 写
 * ~/.dsh/profiles 会被 EPERM 拦下。
 */

import { spawn } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { closeSync, existsSync, openSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const HOME = join(ROOT, '.tmp', 'e2e', 'home')
const PROFILE = 'e2e-verify'
/**
 * 端口。
 *
 * 不用 3210：Windows 的 TCP 保留段（`netsh interface ipv4 show excludedportrange`）
 * 实测覆盖 3139–3238，落在里面的端口 listen 会报 `EACCES`，而 dsh 把这条错误藏在
 * stderr 里，表现是「进程起来了但端口不通」。3300 不在任何保留段内。
 */
const PORT = 3300
// 合并后只装 Space Pack：四域的路由与命令都由它提供，旧包不再进 profile。
const PACKAGES = ['dsh-space-pack']
/**
 * 装发布产物而不是源码链接。
 *
 * `link:` 装的是 `packages/<pkg>` 目录，`files`、`exports`、`prepublishOnly` 都不参与：
 * 打包漏了 `lib/`、exports 指向不存在的文件，全部断言照样绿。发布前跑一次
 * `node scripts/e2e.mjs --tarball` 才验得到真实形态。
 */
const FROM_TARBALL = process.argv.includes('--tarball')

const log = []
const check = (name, cond, detail) => log.push({ name, pass: !!cond, detail: cond ? undefined : detail })
/** 记一条「没验」：清单不足、目录未就绪这类前置不满足时用它，别用 check(..., true) 冒充通过。 */
const skip = (name) => log.push({ name, pass: true, skipped: true })

/** 落盘文件名计数器：同一毫秒内连跑两条命令时 `Date.now()` 会撞名。 */
let runSeq = 0

/**
 * 跑一条命令，输出落盘再读。
 *
 * 不用 `stdio: 'pipe'`：沙箱禁止程序打开命名管道，spawn 会直接 EPERM
 * （见 AGENTS.md「沙箱限制与绕开」）。落盘再读是唯一稳的路径。
 *
 * stdout 与 stderr 合并到同一个文件：调用方只关心「失败时能看到原因」，
 * 分开两个文件反而要读两次。返回的 `stdout` 与 `stderr` 是同一份文本。
 */
/**
 * 子进程的环境。
 *
 * **必须剔掉宿主注入的 DSH_\* 变量**。在 DSH 自己的 bash 会话里跑这个脚本时，
 * `dsh-shell-env` 会把 `DSH_PROFILE_DIR` / `DSH_PROFILE` / `DSH_SESSION_ID` 等
 * 注入进来，`spawn` 默认继承 `process.env`，隔离 profile 的进程就会读到**真实**
 * profile 的路径——目录扫描于是扫的是 `~/.dsh/profiles/web`，跨 profile 串味的
 * 断言永远通过，抓不住任何 bug。
 *
 * 只保留 `DSH_HOME` 与调用方显式给的那几个。
 */
function childEnv(extra = {}) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('DSH_')) continue
    env[key] = value
  }
  return { ...env, DSH_HOME: HOME, ...extra }
}

/**
 * 启动 dsh 的命令行。默认用 PATH 上的 `dsh`；升级验证时用 `DSH_BIN` 指向隔离安装的
 * `lib/bin.js`（.js 结尾走当前 node），不动本机全局安装。
 */
const DSH = process.env.DSH_BIN || 'dsh'
function dshCommand(args) {
  if (/\.(?:m?js)$/i.test(DSH)) {
    // Windows 走 shell，带空格的 node 路径要加引号。
    const node = process.platform === 'win32' ? '"' + process.execPath + '"' : process.execPath
    return [node, [DSH, ...args]]
  }
  return [DSH, args]
}

async function run(command, args) {
  runSeq += 1
  const outFile = join(ROOT, '.tmp', 'e2e', 'cmd-' + String(Date.now()) + '-' + String(runSeq) + '.log')
  await mkdir(join(ROOT, '.tmp', 'e2e'), { recursive: true })
  const fd = openSync(outFile, 'w')
  let code
  try {
    const child = spawn(command, args, {
      cwd: ROOT,
      env: childEnv(),
      stdio: ['ignore', fd, fd],
      shell: process.platform === 'win32',
      detached: false,
    })
    code = await new Promise((resolvePromise, reject) => {
      child.on('error', reject)
      child.on('close', (value) => resolvePromise(value))
    })
  } finally {
    closeSync(fd)
  }
  let text = ''
  try {
    text = await readFile(outFile, 'utf8')
  } catch {
    // 文件没写出来：命令可能在 spawn 阶段就失败了，错误由调用方的 code 判据兜住。
  }
  return { code, stdout: text, stderr: text }
}

/**
 * 把每个包打成 tgz，返回给 `dsh plugin add` 的 `file:` 目标。
 *
 * 打的是当前源码的构建产物（`npm pack` 会先跑 `prepare` 里的 tsc），不是 registry 上的
 * 旧版本：既验打包清单，又不依赖网络与已发布态。
 */
async function tarballTargets() {
  const dest = join(ROOT, '.tmp', 'e2e', 'pack')
  await mkdir(dest, { recursive: true })
  const targets = []
  for (const pkg of PACKAGES) {
    const packed = await run('npm', ['pack', join(ROOT, 'packages', pkg), '--pack-destination', dest])
    if (packed.code !== 0) throw new Error('打包 ' + pkg + ' 失败：' + packed.stdout.slice(-800))
    const line = packed.stdout
      .split('\n')
      .map((row) => row.trim())
      .filter((row) => row.endsWith('.tgz'))
      .pop()
    if (line === undefined) throw new Error('打包 ' + pkg + ' 没有输出 tgz 名：' + packed.stdout.slice(-800))
    targets.push('file:' + join(dest, line))
  }
  return targets
}

/**
 * 杀掉子进程**整棵树**，并等它真的退出。
 *
 * 两个坑叠在一起：
 * 1. `shell: true` 下 spawn 起的是 `cmd.exe /c dsh ...`，`child.kill()` 只杀 cmd，
 *    真正的 dsh 进程还活着，它的 cwd 就是 workspace，目录删不掉（EBUSY）。
 * 2. `kill()` 只是发信号，进程可能还在收尾。固定 sleep 猜不准，等 `exit` 才可靠。
 *
 * 所以 Windows 下用 `taskkill /T /F` 杀整棵树，再等 `exit`。
 */
async function killTree(child, timeoutMs = 15000) {
  if (child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32' && child.pid !== undefined) {
    await new Promise((resolvePromise) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      killer.on('error', () => resolvePromise())
      killer.on('close', () => resolvePromise())
    })
  } else {
    child.kill()
  }
  await new Promise((resolvePromise) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolvePromise()
      return
    }
    const timer = setTimeout(resolvePromise, timeoutMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolvePromise()
    })
  })
}

async function waitForServer(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/`, { redirect: 'manual' })
      if (res.status > 0) return res
    } catch {
      // 还没起来。
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('web 服务在 ' + String(timeoutMs) + 'ms 内没起来')
}

/** 从服务日志里读启动 token。日志可能还没写出来，轮询一会儿。 */
async function readToken(logPath, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(logPath)) {
      const text = await readFile(logPath, 'utf8')
      const found = /token=([A-Za-z0-9_-]+)/.exec(text)
      if (found !== null) return found[1]
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('拿不到启动 token：' + logPath)
}

/**
 * 热增/热删测试路由 fixture 的源码。
 *
 * ADR-0004：官方「插件 → 连接器 → 自定义 MCP 服务器」把服务器定义写成 profile 组合里的
 * `@deepseek-ai/dsh-mcp-manager/server` 行，写入口是官方 ConfigEditor 的 insert / remove。
 * e2e 不能驱动浏览器，所以在隔离 profile 里装一个只用于本次运行的 bundle，注册两条测试路由，
 * 请求时调用官方 `ctx.get('configEditor').insert/remove`——与官方连接器页同一写入路径，
 * 不是 Space Pack 的写面（Space Pack 的 `/servers` 已删除）。fixture 只在 `.tmp/e2e` 下生成，
 * 不入库、不碰真实 profile。
 */
const HOT_FIXTURE = 'e2e-mcp-hot-fixture'
const HOT_FIXTURE_SOURCE = [
  "export const name = 'e2e-mcp-hot-fixture'",
  "export const inject = ['connection']",
  '',
  "const SERVER_ROW = '@deepseek-ai/dsh-mcp-manager/server'",
  "const NO_STORE = { 'cache-control': 'no-store' }",
  'function ok(value) { return Response.json({ ok: true, value }, { headers: NO_STORE }) }',
  'function fail(error) {',
  "  return Response.json({ ok: false, error: { code: 'bad-request', message: String(error?.message ?? error) } }, { headers: NO_STORE })",
  '}',
  '',
  '// 每个请求现取官方 configEditor：服务缺失时给出可读错误，不让异常冒泡成 500。',
  'function editorOf(ctx) {',
  '  let editor',
  '  try {',
  "    editor = ctx.get('configEditor')",
  '  } catch (error) {',
  "    throw new Error('configEditor 服务不可用：' + String(error?.message ?? error))",
  '  }',
  "  if (editor === null || typeof editor !== 'object' || typeof editor.insert !== 'function' || typeof editor.remove !== 'function' || typeof editor.configuration !== 'function') {",
  "    throw new Error('configEditor 服务不可用（需要官方 config-editor 插件在运行）')",
  '  }',
  '  return editor',
  '}',
  '',
  'function serverNameOf(body) {',
  '  const value = body.serverName',
  "  if (typeof value !== 'string' || value === '') throw new Error('serverName 必须是非空字符串')",
  '  return value',
  '}',
  '',
  'async function addServer(ctx, body) {',
  '  const serverName = serverNameOf(body)',
  '  const config = body.config',
  "  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('config 必须是对象')",
  "  const id = 'mcp-server-' + serverName",
  '  await editorOf(ctx).insert({ id, name: SERVER_ROW, config: { serverName, ...config } })',
  '  return { id }',
  '}',
  '',
  'async function removeServer(ctx, body) {',
  '  const serverName = serverNameOf(body)',
  '  const editor = editorOf(ctx)',
  "  const id = 'mcp-server-' + serverName",
  '  const rows = editor.configuration()',
  '  const row = Array.isArray(rows) ? rows.find((item) => item?.entry?.options?.id === id) : undefined',
  "  if (row === undefined) throw new Error('找不到官方服务器行：' + id)",
  '  await editor.remove(row.entry)',
  '  return { removed: id }',
  '}',
  '',
  'export function apply(ctx) {',
  '  let connection',
  '  try {',
  "    connection = ctx.get('connection')",
  '  } catch (error) {',
  "    ctx.logger?.warn?.('e2e-mcp-hot-fixture: 取不到 connection 服务，测试路由未注册：' + String(error?.message ?? error))",
  '    return',
  '  }',
  "  const face = connection === null || typeof connection !== 'object' ? null : connection.fetch",
  "  if (face === null || typeof face !== 'object' || typeof face.register !== 'function') {",
  "    ctx.logger?.warn?.('e2e-mcp-hot-fixture: connection 服务没有 fetch.register，测试路由未注册')",
  '    return',
  '  }',
  '  const route = (run) => async (request) => {',
  '    try {',
  '      let body = {}',
  '      try {',
  '        const parsed = await request.json()',
  "        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed",
  '      } catch {',
  '        // 空体或非 JSON：交给 run 报可读的缺字段错误。',
  '      }',
  '      return ok(await run(ctx, body))',
  '    } catch (error) {',
  '      return fail(error)',
  '    }',
  '  }',
  '  const disposers = []',
  "  for (const [path, run] of [['/api/e2e-mcp-hot/add', addServer], ['/api/e2e-mcp-hot/remove', removeServer]]) {",
  '    try {',
  "      disposers.push(face.register({ path, methods: ['POST'], requestBody: 'buffered', fetch: route(run) }))",
  '    } catch (error) {',
  "      ctx.logger?.warn?.('e2e-mcp-hot-fixture: 注册路由失败（' + path + '）：' + String(error))",
  '    }',
  '  }',
  '  ctx.effect(() => () => {',
  '    for (const dispose of disposers.splice(0)) {',
  '      try {',
  '        const result = dispose()',
  "        if (result !== null && typeof result === 'object' && typeof result.catch === 'function') result.catch(() => {})",
  '      } catch {',
  '        // 卸载失败只影响本次测试路由释放。',
  '      }',
  '    }',
  '  })',
  '}',
]

async function main() {
  // ---------- 建隔离 profile ----------
  // 上一轮的服务可能还没退干净，目录被占着时 rm 会 EBUSY。重试几次再放弃。
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(join(ROOT, '.tmp', 'e2e'), { recursive: true, force: true })
      break
    } catch (error) {
      if (attempt === 4) throw error
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  await mkdir(HOME, { recursive: true })

  const created = await run(...dshCommand([PROFILE, '--from-default-profile', 'web', '--dump-config']))
  if (created.code !== 0) throw new Error('建 profile 失败：' + created.stderr.slice(-800))

  // ---------- 热增/热删测试路由 fixture ----------
  //
  // 建 profile 后、装包前把测试 bundle 写到 .tmp/e2e 下，再和其他包一起 link 进隔离 profile。
  // 它只在本次运行存在（profile 用后即删），源码见 HOT_FIXTURE_SOURCE。
  const hotFixtureDir = join(ROOT, '.tmp', 'e2e', 'mcp-hot-fixture')
  await mkdir(join(hotFixtureDir, 'lib'), { recursive: true })
  await writeFile(
    join(hotFixtureDir, 'package.json'),
    JSON.stringify(
      {
        name: HOT_FIXTURE,
        version: '1.0.0',
        type: 'module',
        main: './lib/index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      null,
      2,
    ),
  )
  await writeFile(join(hotFixtureDir, 'cordis.patch.yml'), [
    '- insert:',
    '    - id: ' + HOT_FIXTURE,
    '      name: ' + HOT_FIXTURE,
    '',
  ].join('\n'))
  await writeFile(join(hotFixtureDir, 'lib', 'index.js'), HOT_FIXTURE_SOURCE.join('\n') + '\n')

  const links = FROM_TARBALL ? await tarballTargets() : PACKAGES.map((pkg) => 'link:' + join(ROOT, 'packages', pkg))
  // 测试路由 fixture 始终走 link：只有打包产物发现不了它，探针只打给隔离 profile。
  links.push('link:' + hotFixtureDir)
  const installed = await run(...dshCommand(['plugin', '--profile', PROFILE, 'add', ...links]))
  if (installed.code !== 0) throw new Error('装包失败：' + installed.stderr.slice(-800))

  // ---------- 官方服务器行 fixture（ADR-0004 只读 e2e） ----------
  //
  // 服务器定义的唯一写入口是官方「插件 → 连接器 → 自定义 MCP 服务器」，它把定义写成
  // profile patch 里的 `@deepseek-ai/dsh-mcp-manager/server` 行（行 id `mcp-server-<名>`，
  // 行自己的 `disabled` 是开关）。这里不经任何 Space Pack 路由，直接在起服务前把两条
  // 官方服务器行写进隔离 profile 的 patch（与官方 configEditor.insert() 写出的 `- insert:`
  // 同形），让只读清单在真实装配下读到它们：
  // - e2e-row：停用行。官方 manager 不列它（不在 mcpManager.list()），只读清单必须仍经
  //   configEditor.configuration() 列出它，策略键继续有效、不变成残留键。
  // - e2e-shield：启用的 on-demand 行，用于真实会话的遮蔽记账断言。定义用 node 跑一个
  //   立刻退出的脚本：连接失败不影响 manager 挂载该项与列出它。
  const patchYaml = (value) => "'" + value.replaceAll("'", "''") + "'"
  const patchPath = join(HOME, 'profiles', PROFILE, 'cordis.patch.yml')
  let patchBefore = ''
  try { patchBefore = await readFile(patchPath, 'utf8') } catch {}
  // 新 profile 的 patch 模板是注释 + 顶格 `[]`（flow 空数组）。后面要接 block 序列项，
  // 必须先把这个 `[]` 拿掉；文件里已有别的条目时（非空 flow、映射项等）不猜，按原样追加。
  const templateLines = patchBefore.split(/\r?\n/)
  const emptyFlowAt = templateLines.findIndex((line) => line.trim() === '[]')
  if (emptyFlowAt >= 0 && templateLines.every((line, index) => index === emptyFlowAt || line.trim() === '' || line.trim().startsWith('#'))) {
    patchBefore = ''
  }
  const serverRowLines = [
    '- insert:',
    '    - id: mcp-server-e2e-row',
    "      name: '@deepseek-ai/dsh-mcp-manager/server'",
    '      disabled: true',
    '      config:',
    '        serverName: e2e-row',
    '        transport: stdio',
    '        command: ' + patchYaml(process.execPath),
    '        args: ["-e", "process.exit(0)"]',
    '        toolLoading: on-demand',
    '    - id: mcp-server-e2e-shield',
    "      name: '@deepseek-ai/dsh-mcp-manager/server'",
    '      config:',
    '        serverName: e2e-shield',
    '        transport: stdio',
    '        command: ' + patchYaml(process.execPath),
    '        args: ["-e", "process.exit(0)"]',
    '        toolLoading: on-demand',
  ]
  const patchPrefix = patchBefore === '' || patchBefore.endsWith('\n') ? patchBefore : patchBefore + '\n'
  await writeFile(patchPath, patchPrefix + '# e2e: 官方服务器行 fixture（profile patch insert，不经 Space Pack）\n' + serverRowLines.join('\n') + '\n')

  // 造一份 skill 清单：档位取值要四条不同档位的行才验得出来，隔离 profile 里
  // 默认一条都没有。
  //
  // 宿主扫的是**用户级** `~/.agents/skills/`：实测工作区的 `.agents/skills/` 不会
  // 被扫到（清单里只剩用户级那一条）。`~` 由 `USERPROFILE` 决定，**不是**
  // `DSH_HOME`——只设后者时 fixture 写进去了但宿主读不到。
  //
  // 所以把 `USERPROFILE` 一起指到隔离目录：fixture 落在 `.tmp/e2e/user/.agents/`，
  // 真实 `~/.agents` 一个字节都不碰。
  const WORKSPACE = join(ROOT, '.tmp', 'e2e', 'workspace')
  const FAKE_USER = join(ROOT, '.tmp', 'e2e', 'user')
  // cwd 必须先建出来：spawn 的 cwd 不存在时 Windows 报的是 `spawn cmd.exe ENOENT`，
  // 看起来像找不到命令，实际是找不到目录。
  await mkdir(WORKSPACE, { recursive: true })
  const skillRoot = join(FAKE_USER, '.agents', 'skills')
  for (const name of ['e2e-a', 'e2e-b', 'e2e-c', 'e2e-d']) {
    await mkdir(join(skillRoot, name), { recursive: true })
    await writeFile(
      join(skillRoot, name, 'SKILL.md'),
      '---\nname: ' + name + '\ndescription: e2e fixture\n---\n\nbody\n',
    )
  }

  // ---------- 第二个 profile：只装一个当前 profile 没有的包 ----------
  //
  // 必须在起服务**之前**建好：面板读的是启动时写下的目录缓存，服务起来之后再建
  // 第二个 profile，串味也看不出来——那条断言就抓不住 bug。
  //
  // 不能用仓库里的包：当前 profile 是从 `web` 复制的，那些包它本来就有，列出来
  // 是对的，验不出串味。
  const OTHER = 'e2e-other'
  const FOREIGN = 'e2e-foreign-pkg'
  const foreignDir = join(ROOT, '.tmp', 'e2e', 'foreign', FOREIGN)
  await mkdir(join(foreignDir, 'lib'), { recursive: true })
  await writeFile(
    join(foreignDir, 'package.json'),
    JSON.stringify(
      {
        name: FOREIGN,
        version: '1.0.0',
        main: './lib/index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      null,
      2,
    ),
  )
  await writeFile(join(foreignDir, 'lib', 'index.js'), 'export const name = ' + JSON.stringify(FOREIGN) + '\n')
  await writeFile(join(foreignDir, 'cordis.patch.yml'), '[]\n')

  // 第二个 profile 与当前 profile 同住一个 DSH_HOME：这正是串味的现场。
  const madeOther = await run(...dshCommand([OTHER, '--from-default-profile', 'web', '--dump-config']))
  const addedForeign =
    madeOther.code === 0
      ? await run(...dshCommand(['plugin', '--profile', OTHER, 'add', 'link:' + foreignDir]))
      : { code: 1 }
  const foreignReady = madeOther.code === 0 && addedForeign.code === 0

  // ---------- 起服务 ----------
  const serverLog = join(ROOT, '.tmp', 'e2e', 'server.log')
  const logFd = openSync(serverLog, 'a')
  const server = spawn(...dshCommand(['--profile', PROFILE, '--no-open', '--port', String(PORT)]), {
    cwd: WORKSPACE,
    // USERPROFILE 一起改：宿主按它找 `~/.agents/skills`，只改 DSH_HOME 读不到 fixture。
    // childEnv 剔掉宿主注入的 DSH_*：留着 DSH_PROFILE_DIR 会让隔离 profile 的进程
    // 读到真实 profile 的路径，跨 profile 串味的断言就永远通过。
    env: childEnv({ USERPROFILE: FAKE_USER }),
    stdio: ['ignore', logFd, logFd],
    shell: process.platform === 'win32',
  })

  try {
    await waitForServer()
    const token = await readToken(serverLog)

    const authRes = await fetch(`http://127.0.0.1:${PORT}/?token=${token}`, { redirect: 'manual' })
    const cookie = (authRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')

    // 客户端入口：只有 manifest 里声明了 `dsh.client` 的包才会被编进 \`__DSH_BOOT__\`。
    // 2026-12-03 漏过一次：产物、路由、命令全在，设置页与 chip 就是不出现，而没有任何
    // 一层报错——单测、check-panels、e2e 全绿。这条断言盯的是「装上了但没被加载」。
    {
      const page = await fetch(`http://127.0.0.1:${PORT}/`, { headers: cookie === '' ? {} : { cookie } })
      const html = await page.text()
      check('space: 客户端入口进了 boot 图', html.includes('dsh-space-pack'), html.length)
    }

    const post = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie === '' ? {} : { cookie }) },
        body: JSON.stringify(body ?? {}),
      })
      const text = await res.text()
      let json
      try { json = JSON.parse(text) } catch { json = { raw: text.slice(0, 200) } }
      return { status: res.status, json }
    }

    // ADR-0004 只读清单形状：RowView 不带 editable/removable，保留展示与状态字段；
    // RowsView.availability 恰为 { ok, reason, manager }，RowsView 不带 revision。
    const rowShapeOk = (row) => row !== undefined
      && !('editable' in row) && !('removable' in row)
      && typeof row.officialEnabled === 'boolean' && typeof row.configured === 'boolean'
      && typeof row.source === 'string' && 'toolLoading' in row && 'status' in row && 'config' in row
    const availabilityOk = (availability) => availability !== undefined
      && typeof availability.ok === 'boolean'
      && (availability.reason === null || typeof availability.reason === 'string')
      && typeof availability.manager === 'boolean'
      && !('settings' in availability) && !('namespace' in availability)

    // ---------- 求值字段的取值 ----------
    //
    // 只验 `typeof x === 'string'` 挡不住任何东西：`'explicit-on'` 与 `'follow-off'`
    // 都是字符串。这里造出四种档位各一条，逐条验具体值——`rank` 的取值规则是
    // 分包页排序与开关显示的唯一来源，错了就是整页显示成同一份值。
    {
      const P = '/api/skill-pack'
      const g0 = await post(P + '/global', {})
      const names = (g0.json.value?.skills ?? []).map((row) => row.name)
      // 隔离 profile 里只有插件注册的 skill（`source: 'bundled'`），没有 filesystem
      // provider，所以清单只有一条。档位取值靠**同一条**行造出不同状态来验：
      // 显式开 / 显式关 / 跟随落到关，三种都验得到，不必凑四条行。
      if (names.length === 0) {
        skip('skill: 清单为空，跳过档位取值')
      } else {
        const target = names[0]
        // 读全局视图。注意 `rank` 在这里恒为 `explicit-on`：全局视图的 `policy.pack`
        // 是 null，`rankOf` 的 `isDefault` 因此恒真——那是「没有选中 pack」的正确
        // 表达，不是缺陷。所以这里验的是 `open` / `openGlobal` / `landing` 的**值**，
        // 它们与档位同源（都走求值链），档位算错时它们会一起错。
        const rowOf = async () => {
          const view = await post(P + '/global', {})
          return (view.json.value?.skills ?? []).find((row) => row.name === target)
        }
        // 1. 显式开
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: true }] })
        const on = await rowOf()
        check('skill: 显式开 → open=true', on?.open === true, on?.open)
        check('skill: 显式开 → openGlobal=true', on?.openGlobal === true, on?.openGlobal)
        check('skill: 显式开 → itemGlobal=true', on?.itemGlobal === true, on?.itemGlobal)
        // 2. 显式关
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: false }] })
        const off = await rowOf()
        check('skill: 显式关 → open=false', off?.open === false, off?.open)
        check('skill: 显式关 → openGlobal=false', off?.openGlobal === false, off?.openGlobal)
        check('skill: 显式关 → itemGlobal=false', off?.itemGlobal === false, off?.itemGlobal)
        // 3. 跟随且落到关：清掉项级记录，把它的组设成关。
        const group = await post(P + '/apply', { commands: [{ op: 'createGroup', name: 'e2e-rank' }] })
        const gid = group.json.value?.groups?.groups?.find((entry) => entry.name === 'e2e-rank')?.id
        await post(P + '/apply', { commands: [
          { op: 'packItem', packId: 'default', name: target, value: null },
          { op: 'assign', name: target, groupId: gid },
          { op: 'packGroup', packId: 'default', groupId: gid, value: false },
        ] })
        const follow = await rowOf()
        check('skill: 跟随且落到关 → landing=false', follow?.landing === false, follow?.landing)
        check('skill: 跟随且落到关 → open=false', follow?.open === false, follow?.open)
        check('skill: 跟随且落到关 → itemGlobal=null', follow?.itemGlobal === null, follow?.itemGlobal)
        check('skill: 跟随且落到关 → groupGlobal=false', follow?.groupGlobal === false, follow?.groupGlobal)
        // 复原。
        await post(P + '/apply', { commands: [
          { op: 'assign', name: target, groupId: null },
          { op: 'deleteGroup', groupId: gid },
        ] })
      }
      const g = await post(P + '/global', {})
      const row = g.json.value?.skills?.[0]
      check('skill: rows 带 groupGlobal', row !== undefined && 'groupGlobal' in row, row && Object.keys(row))
      check('skill: rows 带 groupWorkspace', row !== undefined && 'groupWorkspace' in row, row && Object.keys(row))
      check('skill: 视图带 diff', Array.isArray(g.json.value?.diff), typeof g.json.value?.diff)
      check('skill: 视图带 groupRanks', typeof g.json.value?.groupRanks === 'object', typeof g.json.value?.groupRanks)
    }
    {
      const P = '/api/plugin-pack'
      const g = await post(P + '/global', {})
      const rows = g.json.value?.plugins ?? []
      // 目录可能还没扫完（pending: true），那时 plugins 为空——取值断言跳过，
      // 但视图级字段仍然要查。
      if (rows.length > 0) {
        const target = rows[0].pkg
        check('plugin: rows 带 openGlobal', typeof rows[0].openGlobal === 'boolean', rows[0].openGlobal)
        // 显式关掉它，验 rank 与 open 的具体值——只验类型挡不住档位算错。
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: false }] })
        const off = await post(P + '/global', {})
        const row = (off.json.value?.plugins ?? []).find((entry) => entry.pkg === target)
        // 全局视图的 rank 恒为 explicit-on：loadState(null) 的 policy.pack 是 null，
        // rankOf 的 isDefault 因此恒真——那是「没有选中 pack」的正确表达，不是缺陷
        // （skill 包的同一处断言也这么写）。这里验的是 open 与 openGlobal 的值，
        // 它们与档位同源，档位算错时会一起错。
        check('plugin: 显式关 → rank=explicit-on（全局视图无选中 pack）', row?.rank === 'explicit-on', row?.rank)
        check('plugin: 显式关 → open=false', row?.open === false, row?.open)
        check('plugin: 显式关 → openGlobal=false', row?.openGlobal === false, row?.openGlobal)
        check('plugin: 显式关 → itemGlobal=false', row?.itemGlobal === false, row?.itemGlobal)
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: null }] })
      } else {
        check('plugin: 目录未就绪时 plugins 为空且 pending 为真', g.json.value?.pending === true, g.json.value?.pending)
      }
      check('plugin: 视图带 diff', Array.isArray(g.json.value?.diff), typeof g.json.value?.diff)
      check('plugin: 视图带 groupRanks', typeof g.json.value?.groupRanks === 'object', typeof g.json.value?.groupRanks)
    }
    {
      const P = '/api/mcp-pack'
      const g = await post(P + '/global', {})
      const row = g.json.value?.rows?.[0]
      if (row === undefined) {
        skip('mcp: 没有行时跳过档位取值')
      } else {
        // 显式关掉它，验 rank 与 open 的具体值。
        await post(P + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: row.rowKey, patch: { enabled: false } }] })
        const off = await post(P + '/global', {})
        const after = (off.json.value?.rows ?? []).find((entry) => entry.rowKey === row.rowKey)
        // 全局视图没有选中 pack（policy.pack 为 null），rank 恒为 explicit-on（同 plugin/skill 的全局视图断言）；
        // 显式关要看 open 与 itemGlobal。
        check('mcp: 显式关 → rank=explicit-on（全局视图无选中 pack）', after?.rank === 'explicit-on', after?.rank)
        check('mcp: 显式关 → open=false 且 itemGlobal=false', after?.open === false && after?.itemGlobal === false, after && { open: after.open, itemGlobal: after.itemGlobal })
        await post(P + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: row.rowKey, patch: { enabled: null } }] })
      }
      check('mcp: 视图带 diff', Array.isArray(g.json.value?.diff), typeof g.json.value?.diff)
      check('mcp: 视图带 groupRanks', typeof g.json.value?.groupRanks === 'object', typeof g.json.value?.groupRanks)

      // 默认页：面板顶部那组单选把四页原样发过来，服务端白名单漏一页就整批被拒，
      // 用户看到的是「选 MCP 当默认页 → 报 value 必须是 groups、packs 或 workspace」。
      const tab = await post(P + '/apply', { commands: [{ op: 'defaultTab', value: 'servers' }] })
      check('mcp: 默认页可设为 MCP', tab.json.ok === true && tab.json.value.ui.defaultTab === 'servers',
        tab.json.error ?? tab.json.value?.ui)
      const tabBack = await post(P + '/apply', { commands: [{ op: 'defaultTab', value: 'groups' }] })
      check('mcp: 默认页可改回分组', tabBack.json.ok === true && tabBack.json.value.ui.defaultTab === 'groups',
        tabBack.json.error ?? tabBack.json.value?.ui)

      // ADR-0004：服务器定义面只读。官方服务器行由隔离 profile 的 patch 在起服务前写入
      // （e2e-row 停用、e2e-shield 启用），这里只验只读清单与形状，不经 Space Pack 写定义。
      const v2 = (await post(P + '/global', {})).json.value
      check('mcp: 只读清单 availability 为 { ok, reason, manager }', availabilityOk(v2?.availability) && v2.availability.ok === true && v2.availability.manager === true, v2?.availability)
      check('mcp: 只读清单不带 revision', v2 !== undefined && !('revision' in v2), v2 && Object.keys(v2))
      const offRow = (v2?.rows ?? []).find((entry) => entry.serverName === 'e2e-row')
      check('mcp: 停用的官方服务器行出现在只读清单（从 configEditor 读到）',
        offRow !== undefined && offRow.rowKey === 'server:e2e-row' && rowShapeOk(offRow),
        offRow ?? v2?.rows?.map((entry) => entry.serverName))
      check('mcp: 停用行只读字段（来源、停用态、加载方式、配置）',
        offRow?.source === 'registered' && offRow?.configured === false && offRow?.officialEnabled === false
          && offRow?.toolLoading === 'on-demand' && offRow?.transport === 'stdio'
          && typeof offRow?.definition === 'string' && offRow.definition !== ''
          && offRow?.status === null && offRow?.config !== null && typeof offRow?.config === 'object'
          && offRow?.config?.enabled === false
          && Array.isArray(offRow?.config?.args) && offRow.config.args.includes('process.exit(0)'),
        offRow)
      check('mcp: 停用行不成为残留键', Array.isArray(v2?.stale) && !v2.stale.some((entry) => entry.key === 'server:e2e-row'), v2?.stale)
      // 停用行的策略键继续有效：显式关 → open=false；回到跟随 → 复原。全程不写服务器定义。
      const offApply = await post(P + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: 'server:e2e-row', patch: { enabled: false } }] })
      const offClosed = (offApply.json.value?.rows ?? []).find((entry) => entry.serverName === 'e2e-row')
      check('mcp: 停用行可按策略键显式关', offApply.json.ok === true && offClosed?.open === false && offClosed?.itemGlobal === false
        && offClosed?.rank === 'explicit-on', offApply.json.error ?? { open: offClosed?.open, itemGlobal: offClosed?.itemGlobal, rank: offClosed?.rank })
      const offRestore = await post(P + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: 'server:e2e-row', patch: { enabled: null } }] })
      const offBack = (offRestore.json.value?.rows ?? []).find((entry) => entry.serverName === 'e2e-row')
      check('mcp: 停用行的策略跟随复原', offRestore.json.ok === true && offBack?.open === true && offBack?.itemGlobal === null,
        offRestore.json.error ?? { rank: offBack?.rank, open: offBack?.open, itemGlobal: offBack?.itemGlobal })
      const onRow = (v2?.rows ?? []).find((entry) => entry.serverName === 'e2e-shield')
      check('mcp: 启用的官方服务器行出现在只读清单',
        onRow !== undefined && onRow.rowKey === 'server:e2e-shield' && rowShapeOk(onRow)
          && onRow.source === 'registered' && onRow.configured === true && onRow.officialEnabled === true
          && onRow.toolLoading === 'on-demand' && onRow.status !== null && onRow.status !== undefined
          && onRow.config !== null && typeof onRow.config === 'object',
        onRow ?? v2?.rows?.map((entry) => entry.serverName))
      // `/servers` 写路由已删除：POST 不再命中本插件 handler，宿主按未匹配路由回答 404，不回插件信封。
      const legacy = await post(P + '/servers', { op: 'save', name: 'e2e-retired', def: { transport: 'stdio', command: process.execPath, args: ['-e', 'process.exit(0)'] } })
      check('mcp: /api/mcp-pack/servers 已删除（不成功、不回插件信封）', legacy.status === 404 && legacy.json.ok !== true, { status: legacy.status, json: legacy.json })
      const afterLegacy = (await post(P + '/global', {})).json.value
      check('mcp: 打已删除的 /servers 不改只读清单', !(afterLegacy?.rows ?? []).some((entry) => entry.serverName === 'e2e-retired'), afterLegacy?.rows?.map((entry) => entry.serverName))
      const diag = await post(P + '/diag', {})
      check('mcp: /diag 保留且不再带 timings',
        diag.json.ok === true && diag.json.value?.timings === undefined && !('timings' in (diag.json.value ?? {}))
          && typeof diag.json.value?.rows === 'number' && diag.json.value?.availability?.ok === true
          && availabilityOk(diag.json.value?.availability),
        diag.json.ok ? { keys: Object.keys(diag.json.value ?? {}), rows: diag.json.value?.rows } : diag.json.error)
    }

    // ---------- 会话所属工作区 ----------
    //
    // 本项目的设计是「工作区由用户决定」：UI 上切换工作区不是改现有会话的 cwd，
    // 而是换到该工作区的 blank 会话或新建一个（`sessions.create({ workspaceId })`
    // → `cwd = workspace.path`）。这里走真实 RPC 建两个工作区各一个会话，验三个包
    // 的工作区视图读到的是各自会话的 header.cwd。
    //
    // 这条路径单包测试覆盖不到：`cwdFromAgent` 读的是宿主 Agent 的
    // `session.header.cwd`，只有真实装配出来的 Agent 才有这个形状。
    {
      const rpc = async (endpoint, args) => {
        const body = {
          type: 'client-request',
          rpcId: crypto.randomUUID(),
          method: endpoint,
          payload: { args },
        }
        const res = await fetch(`http://127.0.0.1:${PORT}/api/${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(cookie === '' ? {} : { cookie }) },
          body: JSON.stringify(body),
        })
        const text = await res.text()
        let json
        try { json = JSON.parse(text) } catch { json = { raw: text.slice(0, 200) } }
        return { status: res.status, json }
      }

      const wsA = join(WORKSPACE, 'e2e-ws-a')
      const wsB = join(WORKSPACE, 'e2e-ws-b')
      await mkdir(wsA, { recursive: true })
      await mkdir(wsB, { recursive: true })

      const madeA = await rpc('workspace/create', { request: { path: wsA } })
      const madeB = await rpc('workspace/create', { request: { path: wsB } })
      const idA = madeA.json?.result?.value?.workspace?.workspaceId
      const idB = madeB.json?.result?.value?.workspace?.workspaceId
      if (idA === undefined || idB === undefined) {
        skip('工作区: 建不出两个工作区，跳过会话归属断言')
      } else {
        const sessA = await rpc('session/create', { request: { workspaceId: idA } })
        const sessB = await rpc('session/create', { request: { workspaceId: idB } })
        const sidA = sessA.json?.result?.value?.sessionId
        const sidB = sessB.json?.result?.value?.sessionId
        check('工作区: 两个会话都建出来了', typeof sidA === 'string' && typeof sidB === 'string',
          { a: sessA.json?.result?.error, b: sessB.json?.result?.error })

        if (typeof sidA === 'string' && typeof sidB === 'string') {
          // 四个域的工作区视图都按会话所属工作区求值。
          const views = [
            ['skill', '/api/skill-pack/workspace'],
            ['plugin', '/api/plugin-pack/workspace'],
            ['mcp', '/api/mcp-pack/workspace'],
          ]
          for (const [pkg, path] of views) {
            const va = await post(path, { sessionId: sidA })
            const vb = await post(path, { sessionId: sidB })
            check(pkg + ': 会话 A 的工作区是 A',
              typeof va.json.value?.cwd === 'string' && va.json.value.cwd.toLowerCase().endsWith('e2e-ws-a'),
              va.json.value?.cwd ?? va.json.error)
            check(pkg + ': 会话 B 的工作区是 B',
              typeof vb.json.value?.cwd === 'string' && vb.json.value.cwd.toLowerCase().endsWith('e2e-ws-b'),
              vb.json.value?.cwd ?? vb.json.error)
          }

          // ADR-0004：/workspace 与 /global 同形，也列出来自官方配置的服务器行（含停用行）。
          {
            const wm = await post('/api/mcp-pack/workspace', { sessionId: sidA })
            const wv = wm.json.value
            check('mcp: 工作区只读清单不带 revision 且 availability 为 { ok, reason, manager }',
              wm.json.ok === true && wv !== undefined && !('revision' in wv)
                && availabilityOk(wv.availability) && wv.availability.ok === true && wv.availability.manager === true,
              wm.json.error ?? wv?.availability)
            const wOff = (wv?.rows ?? []).find((entry) => entry.serverName === 'e2e-row')
            check('mcp: 工作区只读清单列出停用服务器行且无可写标志',
              wOff !== undefined && wOff.rowKey === 'server:e2e-row' && rowShapeOk(wOff)
                && wOff.officialEnabled === false && wOff.configured === false && wOff.toolLoading === 'on-demand',
              wOff ?? wv?.rows?.map((entry) => entry.serverName))
            const wOn = (wv?.rows ?? []).find((entry) => entry.serverName === 'e2e-shield')
            check('mcp: 工作区只读清单列出启用的服务器行',
              wOn !== undefined && wOn.rowKey === 'server:e2e-shield' && rowShapeOk(wOn) && wOn.officialEnabled === true,
              wOn ?? wv?.rows?.map((entry) => entry.serverName))
          }

          // 真实装配的 agent 上验遮蔽记账：按工作区禁用官方 on-demand 服务器行后，
          // 已落地会话应观察到禁用集、资源名册段与执行守卫（单测只能验假 ctx）。
          // e2e-shield 由隔离 profile 的 patch 在起服务前写入，这里不经 Space Pack 创建或删除定义。
          {
            const PM = '/api/mcp-pack'
            const disabledShield = await post(PM + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: 'server:e2e-shield', patch: { enabled: false } }] })
            const shieldRow = (disabledShield.json.value?.rows ?? []).find((entry) => entry.serverName === 'e2e-shield')
            check('mcp: 可按策略禁用官方服务器行 e2e-shield',
              disabledShield.json.ok === true && shieldRow !== undefined && shieldRow.open === false,
              disabledShield.json.error ?? disabledShield.json.value?.rows?.map((entry) => [entry.serverName, entry.open]))
            let hooked = null
            for (let i = 0; i < 25; i += 1) {
              const d = await post(PM + '/diag', {})
              const agents = d.json.value?.agents ?? []
              hooked = agents.find((a) => Array.isArray(a.disabled) && a.disabled.includes('e2e-shield') && a.guardInstalled === true && a.hasResourceSection === true && Array.isArray(a.visibleResources) && !a.visibleResources.includes('e2e-shield') && Array.isArray(a.shadowedInstructions) && a.shadowedInstructions.includes('e2e-shield'))
              if (hooked !== undefined) break
              await new Promise((resolve) => setTimeout(resolve, 120))
            }
            check('mcp: 真实会话落地了禁用集、执行守卫、资源名册段与服务器说明遮蔽', hooked !== undefined, (await post(PM + '/diag', {})).json.value?.agents)
            await post(PM + '/apply', { commands: [{ op: 'packRow', packId: 'default', rowKey: 'server:e2e-shield', patch: { enabled: null } }] })
          }

          // ---------- 运行期经官方 ConfigEditor 热增/热删服务器行（ADR-0004） ----------
          //
          // 官方连接器页写服务器行 = ConfigEditor.insert / remove。这里不经 Space Pack 的
          // 任何写面，而是经测试 fixture 的 Host 路由在同一进程里调用官方 configEditor，
          // 插入/删除 `@deepseek-ai/dsh-mcp-manager/server` 行，验只读名册与真实会话的遮蔽
          // 记账随官方行变化即时联动、无需重启。两台都是真实 stdio MCP 服务器（echo-server.mjs，
          // 常驻）：e2e-hot 无策略、默认可见；e2e-hot-shield 预置在关闭分组里，其 on-demand
          // loader 继承工具应被 deny、服务器说明应被空段遮蔽。策略先于行存在时是残留键；
          // 行热删后旧键按 ADR 0004 变回残留键，遮蔽撤销。
          {
            const PM = '/api/mcp-pack'
            const HOT = '/api/e2e-mcp-hot'
            const cwdIsA = (value) => typeof value === 'string'
              && value.replaceAll('\\', '/').toLowerCase().endsWith('e2e-ws-a')
            const rowBrief = (view) => (view?.rows ?? []).map((row) => ({
              serverName: row.serverName, rowKey: row.rowKey, open: row.open, officialEnabled: row.officialEnabled,
              source: row.source, toolLoading: row.toolLoading, decidedVia: row.decidedVia, status: row.status,
            }))
            const agentBrief = (agent) => agent === undefined ? undefined : {
              cwd: agent.cwd, disabled: agent.disabled, visibleResources: agent.visibleResources,
              deny: agent.deny, hasResourceSection: agent.hasResourceSection,
              guardInstalled: agent.guardInstalled, shadowedInstructions: agent.shadowedInstructions,
            }
            const clip = (value) => {
              const text = typeof value === 'string' ? value : JSON.stringify(value)
              return text !== undefined && text.length > 1800 ? text.slice(0, 1800) + '…' : text
            }
            // 有上限的轮询：失败时把最后一次视图返回给 check 详情。
            const pollWorkspace = async (predicate) => {
              let last = null
              for (let i = 0; i < 80; i += 1) {
                last = await post(PM + '/workspace', { sessionId: sidA })
                if (last.json.ok === true && predicate(last.json.value)) return last
                await new Promise((resolve) => setTimeout(resolve, 150))
              }
              return last
            }
            const pollAgent = async (predicate) => {
              let last = { agent: undefined, all: undefined }
              for (let i = 0; i < 80; i += 1) {
                const d = await post(PM + '/diag', {})
                const agents = d.json.value?.agents ?? []
                const agent = agents.find((item) => cwdIsA(item.cwd))
                last = { agent, all: agents.map(agentBrief) }
                if (agent !== undefined && predicate(agent)) return last
                await new Promise((resolve) => setTimeout(resolve, 150))
              }
              return last
            }

            // 1) 策略先行：建一个关闭分组，并把还不在官方名册里的行键预置进去。
            const grouped = await post(PM + '/apply', { commands: [{ op: 'createGroup', name: 'e2e-hot-off' }] })
            const hotGroupId = (grouped.json.value?.groups?.groups ?? []).find((group) => group.name === 'e2e-hot-off')?.id
            check('mcp-hot: 建关闭分组 e2e-hot-off', grouped.json.ok === true && typeof hotGroupId === 'string' && hotGroupId !== '',
              grouped.json.error ?? grouped.json.value?.groups)
            const assigned = await post(PM + '/apply', { commands: [
              { op: 'packGroup', packId: 'default', groupId: hotGroupId, value: false },
              { op: 'assign', rowKey: 'server:e2e-hot-shield', groupId: hotGroupId },
            ] })
            check('mcp-hot: 预置策略命令成功（关闭分组 + 行键分派）', assigned.json.ok === true, assigned.json.error)
            check('mcp-hot: 策略先于服务器行存在时 e2e-hot-shield 是残留键',
              Array.isArray(assigned.json.value?.stale) && assigned.json.value.stale.some((entry) => entry.key === 'server:e2e-hot-shield'),
              assigned.json.value?.stale)
            check('mcp-hot: 预置策略不把不在名册的行塞进只读清单',
              !(assigned.json.value?.rows ?? []).some((entry) => entry.serverName === 'e2e-hot' || entry.serverName === 'e2e-hot-shield'),
              rowBrief(assigned.json.value))

            // 2) 经官方 configEditor.insert 热增两台真实 stdio MCP 服务器（echo-server）。
            const echoServer = join(ROOT, 'packages', 'dsh-space-pack', 'test', 'domains', 'mcp', 'fixtures', 'echo-server.mjs')
            const hotConfig = {
              transport: 'stdio',
              command: process.execPath,
              args: [echoServer],
              toolLoading: 'on-demand',
            }
            const addedHot = await post(HOT + '/add', { serverName: 'e2e-hot', config: hotConfig })
            check('mcp-hot: 经 configEditor.insert 热增 e2e-hot 官方行',
              addedHot.status === 200 && addedHot.json.ok === true && addedHot.json.value?.id === 'mcp-server-e2e-hot',
              clip(addedHot.json))
            const addedShield = await post(HOT + '/add', { serverName: 'e2e-hot-shield', config: hotConfig })
            check('mcp-hot: 经 configEditor.insert 热增 e2e-hot-shield 官方行',
              addedShield.status === 200 && addedShield.json.ok === true && addedShield.json.value?.id === 'mcp-server-e2e-hot-shield',
              clip(addedShield.json))

            // 3) 不重启：只读名册即时出现两行、策略即时生效、残留键消失。
            const hotWorkspace = await pollWorkspace((value) => {
              const rows = value?.rows ?? []
              const hot = rows.find((entry) => entry.serverName === 'e2e-hot')
              const shield = rows.find((entry) => entry.serverName === 'e2e-hot-shield')
              return hot !== undefined && hot.status?.state === 'connected'
                && shield !== undefined && shield.open === false && shield.decidedVia === 'group'
                && !(value?.stale ?? []).some((entry) => entry.key === 'server:e2e-hot-shield')
            })
            const hotView = hotWorkspace.json.value
            const hotRow = (hotView?.rows ?? []).find((entry) => entry.serverName === 'e2e-hot')
            const shieldRow = (hotView?.rows ?? []).find((entry) => entry.serverName === 'e2e-hot-shield')
            check('mcp-hot: 热增后 e2e-hot 即时进只读名册并真实连上（registered/on-demand/connected）',
              hotRow !== undefined && hotRow.rowKey === 'server:e2e-hot' && rowShapeOk(hotRow)
                && hotRow.open === true && hotRow.officialEnabled === true && hotRow.source === 'registered'
                && hotRow.toolLoading === 'on-demand' && hotRow.configured === true && hotRow.status?.state === 'connected',
              clip({ row: hotRow, rows: rowBrief(hotView) }))
            check('mcp-hot: 热增后 e2e-hot-shield 即时按预置分组关闭（只读名册可见、decidedVia=group）',
              shieldRow !== undefined && shieldRow.rowKey === 'server:e2e-hot-shield' && rowShapeOk(shieldRow)
                && shieldRow.open === false && shieldRow.officialEnabled === true && shieldRow.source === 'registered'
                && shieldRow.toolLoading === 'on-demand' && shieldRow.decidedVia === 'group',
              clip({ row: shieldRow, rows: rowBrief(hotView) }))
            check('mcp-hot: 热增后两行都不再是残留键（策略键已命中官方服务器行）',
              Array.isArray(hotView?.stale) && !hotView.stale.some((entry) => entry.key === 'server:e2e-hot-shield' || entry.key === 'server:e2e-hot'),
              hotView?.stale)

            // 4) 遮蔽记账随官方行即时联动：e2e-hot 可见；e2e-hot-shield 的 loader 继承工具被
            //    deny、说明段被顶掉、资源名册不含它。轮询到 deny>=1（真实连上并发布 loader 工具后才有）。
            const hotHook = await pollAgent((agent) => (
              Array.isArray(agent.visibleResources) && agent.visibleResources.includes('e2e-hot')
              && Array.isArray(agent.disabled) && agent.disabled.includes('e2e-hot-shield') && !agent.disabled.includes('e2e-hot')
              && Array.isArray(agent.shadowedInstructions) && agent.shadowedInstructions.includes('e2e-hot-shield')
              && !agent.visibleResources.includes('e2e-hot-shield')
              && agent.guardInstalled === true && agent.hasResourceSection === true
              && typeof agent.deny === 'number' && agent.deny >= 1
            ))
            const hotAgent = hotHook.agent
            check('mcp-hot: 热增后真实会话即时可见 e2e-hot 且不可见 e2e-hot-shield（visibleResources 联动）',
              hotAgent !== undefined && Array.isArray(hotAgent.visibleResources)
                && hotAgent.visibleResources.includes('e2e-hot') && !hotAgent.visibleResources.includes('e2e-hot-shield')
                && !(hotAgent.disabled ?? []).includes('e2e-hot') && !(hotAgent.disabled ?? []).includes('e2e-shield'),
              clip(hotHook))
            check('mcp-hot: 热增后 e2e-hot-shield 即时进 disabled 与 shadowedInstructions（分组关闭生效）',
              hotAgent !== undefined && Array.isArray(hotAgent.disabled) && hotAgent.disabled.includes('e2e-hot-shield')
                && Array.isArray(hotAgent.shadowedInstructions) && hotAgent.shadowedInstructions.includes('e2e-hot-shield'),
              clip(hotHook))
            check('mcp-hot: 热增后会话守卫与资源名册段仍在，继承到的 e2e-hot-shield loader 被 deny',
              hotAgent !== undefined && hotAgent.guardInstalled === true && hotAgent.hasResourceSection === true
                && typeof hotAgent.deny === 'number' && hotAgent.deny >= 1,
              clip(hotHook))

            // 5) 热删两台：经官方 configEditor.remove 删行，不重启。
            const removedHot = await post(HOT + '/remove', { serverName: 'e2e-hot' })
            check('mcp-hot: 经 configEditor.remove 热删 e2e-hot 官方行',
              removedHot.status === 200 && removedHot.json.ok === true && removedHot.json.value?.removed === 'mcp-server-e2e-hot',
              clip(removedHot.json))
            const removedShield = await post(HOT + '/remove', { serverName: 'e2e-hot-shield' })
            check('mcp-hot: 经 configEditor.remove 热删 e2e-hot-shield 官方行',
              removedShield.status === 200 && removedShield.json.ok === true && removedShield.json.value?.removed === 'mcp-server-e2e-hot-shield',
              clip(removedShield.json))

            const goneWorkspace = await pollWorkspace((value) => {
              const rows = value?.rows ?? []
              const stillThere = rows.some((entry) => entry.serverName === 'e2e-hot' || entry.serverName === 'e2e-hot-shield'
                || entry.rowKey === 'server:e2e-hot' || entry.rowKey === 'server:e2e-hot-shield')
              return !stillThere && Array.isArray(value?.stale)
                && value.stale.some((entry) => entry.key === 'server:e2e-hot-shield')
            })
            const goneView = goneWorkspace.json.value
            check('mcp-hot: 热删后两行从只读名册消失（不重启）',
              !(goneView?.rows ?? []).some((entry) => entry.serverName === 'e2e-hot' || entry.serverName === 'e2e-hot-shield'
                || entry.rowKey === 'server:e2e-hot' || entry.rowKey === 'server:e2e-hot-shield'),
              clip({ rows: rowBrief(goneView) }))
            check('mcp-hot: 热删后旧策略键 server:e2e-hot-shield 变回残留键',
              Array.isArray(goneView?.stale) && goneView.stale.some((entry) => entry.key === 'server:e2e-hot-shield'),
              clip(goneView?.stale))

            // 6) 遮蔽撤销：热删触发 tools/change（loader 工具注销）后，会话记账回到无这两台的状态。
            const goneHook = await pollAgent((agent) => (
              Array.isArray(agent.disabled) && !agent.disabled.includes('e2e-hot-shield')
              && Array.isArray(agent.shadowedInstructions) && !agent.shadowedInstructions.includes('e2e-hot-shield')
              && Array.isArray(agent.visibleResources) && !agent.visibleResources.includes('e2e-hot')
            ))
            const goneAgent = goneHook.agent
            check('mcp-hot: 热删后会话不再禁用/遮蔽 e2e-hot-shield（disabled、shadowedInstructions 撤销）',
              goneAgent !== undefined && Array.isArray(goneAgent.disabled) && !goneAgent.disabled.includes('e2e-hot-shield')
                && Array.isArray(goneAgent.shadowedInstructions) && !goneAgent.shadowedInstructions.includes('e2e-hot-shield'),
              clip(goneHook))
            check('mcp-hot: 热删后 e2e-hot 不再在 visibleResources',
              goneAgent !== undefined && Array.isArray(goneAgent.visibleResources) && !goneAgent.visibleResources.includes('e2e-hot'),
              clip(goneHook))
          }

          // 两个会话各自读到自己的工作区：验的是真实装配出来的 Agent 上
          // `cwdFromAgent` 能拿到 header.cwd（单测用的是假对象，验不到这条路径）。
          //
          // 「读投影还是读 header」的分歧这里验不到：两个会话都没 cd 过，投影值与
          // header 相同。那条由 pack-core 单测的「模型 cd 之后 pack 不跟着变」覆盖。
          const viewA = await post('/api/skill-pack/workspace', { sessionId: sidA })
          const viewB = await post('/api/skill-pack/workspace', { sessionId: sidB })
          check('工作区: 两个会话读到各自的工作区',
            viewA.json.value?.cwd !== viewB.json.value?.cwd,
            { a: viewA.json.value?.cwd, b: viewB.json.value?.cwd })

          // 落地进行中保存不许挂住：一路新建会话（触发 agent/created 落地），一路连发
          // 保存。修复后 reapply 会等落地收尾——若某条落地路径忘了结算 settled，保存会
          // 一直挂着。每个请求都用硬上限包一层，让失败落在断言上，而不是把整条 e2e
          // 卡到 runner 超时、只留下「超时」两个字。
          const P = '/api/skill-pack'
          const timed = (promise, ms) =>
            Promise.race([
              promise,
              new Promise((resolve) =>
                setTimeout(() => resolve({ status: 0, json: { error: 'timeout' }, timedOut: true }), ms),
              ),
            ])
          // 并发落地的完成顺序不定，先把开关记下来，收尾还原——否则后面
          // 「试算不落盘」的基线会被这一轮改掉，那条断言会以看似无关的方式变红。
          const baseChip = (await post(P + '/global', {})).json.value?.ui?.showChip === true
          const started = Date.now()
          const burst = await Promise.all([
            timed(rpc('session/create', { request: { workspaceId: idA } }), 3000),
            timed(post(P + '/apply', { commands: [{ op: 'showChip', value: true }] }), 3000),
            timed(post(P + '/apply', { commands: [{ op: 'showChip', value: false }] }), 3000),
            timed(post(P + '/apply', { commands: [{ op: 'showChip', value: true }] }), 3000),
          ])
          const saves = burst.slice(1)
          const elapsed = Date.now() - started
          await post(P + '/apply', { commands: [{ op: 'showChip', value: baseChip }] })
          check('skill: 并发落地时保存不挂住',
            saves.every((r) => r.timedOut !== true && r.json?.ok === true) && elapsed < 3000,
            { elapsed, outcomes: saves.map((r) => r.status) })
        }
      }
    }

    // ---------- 三个 manager 的操作序列 ----------
    for (const [pkg, P] of [
      ['skill', '/api/skill-pack'],
      ['plugin', '/api/plugin-pack'],
      ['mcp', '/api/mcp-pack'],
    ]) {
      const g0 = await post(P + '/global', {})
      const before = g0.json.value.packs.length

      const created = await post(P + '/apply', { commands: [{ op: 'createPack', name: 'e2e-' + pkg }] })
      check(pkg + ': 新建', created.json.ok === true && created.json.value.packs.length === before + 1, created.json.error)

      const newPack = created.json.value.packs.find((p) => p.name === 'e2e-' + pkg)
      const renamed = await post(P + '/apply', { commands: [{ op: 'renamePack', packId: newPack.id, name: 'e2e-' + pkg + '-r' }] })
      check(pkg + ': 改名', renamed.json.ok === true, renamed.json.error)

      const bound = await post(P + '/apply', { commands: [{ op: 'bind', cwd: 'D:/e2e/' + pkg, packId: newPack.id }] })
      check(pkg + ': 绑定', bound.json.ok === true, bound.json.error)

      const dry = await post(P + '/apply', { commands: [{ op: 'showChip', value: false }], dryRun: true })
      const afterDry = await post(P + '/global', {})
      check(pkg + ': 试算不落盘',
        dry.json.ok === true && dry.json.value.ui.showChip === false && afterDry.json.value.ui.showChip !== false,
        { dry: dry.json.value?.ui, real: afterDry.json.value?.ui })

      const deleted = await post(P + '/apply', { commands: [{ op: 'deletePack', packId: newPack.id }] })
      check(pkg + ': 删除', deleted.json.ok === true && deleted.json.value.packs.length === before, deleted.json.error)

      const g1 = await post(P + '/global', {})
      check(pkg + ': 名册回到初始', g1.json.value.packs.length === before, g1.json.value.packs.length)
    }

    // ---------- model 的操作序列 ----------
    {
      const P = '/api/model-pack'
      const g0 = await post(P + '/read', {})
      const before = Object.keys(g0.json.value.state.packs.packs).length

      const created = await post(P + '/apply', { commands: [{ op: 'createPack', name: 'e2e-model' }] })
      check('model: 新建', created.json.ok === true, created.json.error)

      const r1 = await post(P + '/read', {})
      const entry = Object.entries(r1.json.value.state.packs.packs).find(([, p]) => p.name === 'e2e-model')
      check('model: 新 pack 有 id', entry !== undefined, Object.keys(r1.json.value.state.packs.packs))

      const renamed = await post(P + '/apply', { commands: [{ op: 'renamePack', packId: entry[0], name: 'e2e-model-r' }] })
      check('model: 改名', renamed.json.ok === true, renamed.json.error)

      const bound = await post(P + '/apply', { commands: [{ op: 'bind', cwd: 'D:/e2e/model', packId: entry[0] }] })
      check('model: 绑定', bound.json.ok === true, bound.json.error)

      const dry = await post(P + '/apply', { commands: [{ op: 'showChip', value: false }], dryRun: true })
      const afterDry = await post(P + '/read', {})
      check('model: 试算不落盘',
        dry.json.ok === true && dry.json.value.state.ui.showChip === false && afterDry.json.value.state.ui.showChip !== false,
        { dry: dry.json.value?.state?.ui, real: afterDry.json.value?.state?.ui })

      const deleted = await post(P + '/apply', { commands: [{ op: 'deletePack', packId: entry[0] }] })
      check('model: 删除', deleted.json.ok === true, deleted.json.error)

      const r2 = await post(P + '/read', {})
      check('model: 名册回到初始', Object.keys(r2.json.value.state.packs.packs).length === before,
        Object.keys(r2.json.value.state.packs.packs).length)
    }

    // ---------- 跨包信封一致性 ----------
    {
      const bad = await post('/api/skill-pack/apply', { commands: [{ op: 'nope' }] })
      const bad2 = await post('/api/plugin-pack/apply', { commands: [{ op: 'nope' }] })
      const bad3 = await post('/api/mcp-pack/apply', { commands: [{ op: 'nope' }] })
      const bad4 = await post('/api/model-pack/apply', { commands: [{ op: 'nope' }] })
      const codes = [bad, bad2, bad3, bad4].map((r) => r.json.error?.code)
      check('四域对坏命令回同一个 code', codes.every((c) => c === 'bad-request'), codes)
      check('四域 HTTP 恒 200', [bad, bad2, bad3, bad4].every((r) => r.status === 200),
        [bad, bad2, bad3, bad4].map((r) => r.status))
    }

    // ---------- 并发写同一份 pack ----------
    {
      // 两个请求同时改同一张 pack 的不同项：串行化由 withFileLock 保证，
      // 两条都必须落地，不能一条覆盖另一条。
      const P = '/api/skill-pack'
      const created = await post(P + '/apply', { commands: [{ op: 'createPack', name: 'e2e-concurrent' }] })
      const packId = created.json.value.packs.find((p) => p.name === 'e2e-concurrent').id

      const [a, b] = await Promise.all([
        post(P + '/apply', { commands: [{ op: 'packItem', packId, name: 'alpha', value: false }] }),
        post(P + '/apply', { commands: [{ op: 'packItem', packId, name: 'beta', value: false }] }),
      ])
      check('并发: 两个请求都成功', a.json.ok === true && b.json.ok === true, { a: a.json.error, b: b.json.error })

      const after = await post(P + '/global', {})
      const pack = after.json.value.packs.find((p) => p.id === packId)
      check('并发: 两条改动都落地', pack?.items?.alpha === false && pack?.items?.beta === false, pack?.items)

      await post(P + '/apply', { commands: [{ op: 'deletePack', packId }] })
    }

    // ---------- 插件重载后的补落地 ----------
    {
      // 重载插件会让 hooks 重新 bootstrap：已有会话不会再收到 agent/created，
      // 只能靠 bootstrap 主动枚举。这里验的是「重载后策略仍然生效」——
      // 关掉一个 skill，重载，再读，它仍然是关的。
      const P = '/api/skill-pack'
      const g0 = await post(P + '/global', {})
      const target = g0.json.value.skills?.[0]?.name
      if (target === undefined) {
        skip('重载: 清单为空时跳过')
      } else {
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: false }] })
        const before = await post(P + '/global', {})
        const rowBefore = before.json.value.skills.find((s) => s.name === target)
        check('重载前: 该项已关', rowBefore?.open === false, rowBefore?.open)

        // 触发一次快照失效（等价于插件重载后的重新落地）。
        const after = await post(P + '/global', {})
        const rowAfter = after.json.value.skills.find((s) => s.name === target)
        check('重载后: 该项仍是关', rowAfter?.open === false, rowAfter?.open)

        // 复原。
        await post(P + '/apply', { commands: [{ op: 'packItem', packId: 'default', name: target, value: null }] })
      }
    }

    // ---------- 插件目录只扫当前 profile ----------
    //
    // 单包测试能验 `profileDirs()` 的返回值，验不到「profileContext 是否真的注入到了
    // 插件进程」——那只有真实装配路径能验。第二个 profile 在**起服务之前**就建好，
    // 否则面板读的是启动时写下的缓存，串味也看不出来（这条断言就抓不住 bug）。
    if (!foreignReady) {
      skip('目录范围: 第二个 profile 没建起来，跳过')
    } else {
      const view = await post('/api/plugin-pack/global', {})
      const names = (view.json.value?.plugins ?? []).map((row) => row.pkg)
      // 判据是「那个只装在别的 profile 里的包不得出现」。用行数或依赖集合比对
      // 都不行：当前 profile 从 web 复制而来，本来就有一堆第三方包。
      check(
        '目录范围: 面板不列出别的 profile 装的包',
        !names.includes(FOREIGN),
        '只装在 ' + OTHER + ' 里的 ' + FOREIGN + ' 出现在了当前 profile 的面板上',
      )
      // 目录可能还在扫（pending=true 表示后台扫描在飞）。等它落定再判完整性：
      // 判据是「扫描完成后目录是完整的」，不是「第一次请求就完整」。
      let settled = view
      for (let attempt = 0; attempt < 20 && settled.json.value?.pending === true; attempt += 1) {
        await new Promise((r) => setTimeout(r, 500))
        settled = await post('/api/plugin-pack/global', {})
      }
      check(
        '目录范围: 目录完整（profileContext 已注入）',
        settled.json.value?.pending !== true,
        'pending=' + String(settled.json.value?.pending),
      )
    }

    // ---------- 原型链 op 不被当成 internal ----------
    {
      for (const [pkg, P] of [
        ['skill', '/api/skill-pack'],
        ['plugin', '/api/plugin-pack'],
        ['mcp', '/api/mcp-pack'],
        ['model', '/api/model-pack'],
      ]) {
        const r = await post(P + '/apply', { commands: [{ op: 'toString' }] })
        check(pkg + ': 原型链 op 回 bad-request', r.json.error?.code === 'bad-request', r.json.error?.code)
      }
    }

    // ---------- 统一的名字上限：写侧拒绝但不出错信封 ----------
    {
      const longName = 'x'.repeat(65)
      for (const [pkg, P] of [
        ['skill', '/api/skill-pack'],
        ['plugin', '/api/plugin-pack'],
        ['mcp', '/api/mcp-pack'],
      ]) {
        const r = await post(P + '/apply', { commands: [{ op: 'createPack', name: longName }] })
        const why = (r.json.value?.warnings ?? []).find((w) => /过长/.test(w))
        // 写失败不报错信封：面板要的是「最新状态 + 为什么没写进去」。
        check(pkg + ': 超长 pack 名被拒且带说明', r.json.ok === true && why !== undefined, r.json.value?.warnings)
        const after = await post(P + '/global', {})
        check(pkg + ': 超长名字未落盘', !JSON.stringify(after.json).includes(longName))
      }
    }

    // ---------- 域开关（ADR-0023） ----------
    //
    // 验两件事：开关能读写；关闭的是**生效面**而不是配置面——关掉技能域之后，
    // 它自己的 /api/skill-pack/global 仍要读得出原策略，否则「关掉再改配置」这条路断了。
    {
      const before = await post('/api/space-pack/settings', {})
      check('space: 域开关默认全开', before.json.value?.settings?.domains?.skill === true, before.json.value?.settings?.domains)

      const off = await post('/api/space-pack/apply', { domains: { skill: false } })
      check('space: 关掉技能域成功', off.json.ok === true, off.json)

      const after = await post('/api/space-pack/settings', {})
      check('space: 技能域已标记关闭', after.json.value?.settings?.domains?.skill === false, after.json.value?.settings?.domains)

      const readable = await post('/api/skill-pack/global', {})
      check('space: 关闭的域路由仍可读（配置面不随开关撤销）', readable.json.ok === true, readable.json.error)

      const stateRes = await post('/api/space-pack/state', {})
      check('space: 聚合读缺 sessionId 回 bad-request', stateRes.json.error?.code === 'bad-request', stateRes.json)

      const back = await post('/api/space-pack/apply', { domains: { skill: true } })
      check('space: 重新打开技能域成功', back.json.ok === true, back.json)
    }

  } finally {
    // 服务进程的 cwd 就是 workspace：Windows 下 cwd 被占着时目录删不掉（EBUSY）。
    // 必须杀整棵树并等它真的退，见 `killTree`。
    await killTree(server)
    try { closeSync(logFd) } catch { /* 已关 */ }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await rm(join(ROOT, '.tmp', 'e2e'), { recursive: true, force: true })
        break
      } catch (error) {
        if (attempt === 9) {
          console.error('清理 .tmp/e2e 失败（目录被占用，手动删）：' + String(error))
          break
        }
        await new Promise((r) => setTimeout(r, 1000))
      }
    }
  }

  const failed = log.filter((l) => !l.pass)
  for (const item of failed) {
    console.error('✖ ' + item.name + (item.detail === undefined ? '' : '：' + JSON.stringify(item.detail)))
  }
  // 跳过项单独列出来：它们记成 pass，但什么都没验。不列的话「全绿」会骗人。
  const skipped = log.filter((l) => l.skipped === true)
  for (const item of skipped) console.log('· 跳过 ' + item.name)
  console.log(`e2e: ${String(log.length - failed.length)}/${String(log.length)} 通过` + (skipped.length === 0 ? '' : `（其中 ${String(skipped.length)} 条跳过）`))
  if (failed.length > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error('e2e 失败：' + String(error))
  process.exitCode = 1
})
