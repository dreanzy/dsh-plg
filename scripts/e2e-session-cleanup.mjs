#!/usr/bin/env node
/**
 * 隔离 profile 端到端验收：只验这个插件自己的那一层。
 *
 * 单测覆盖了判定、搬移与命令解析，但测不到装配后的三件事：
 * 1. 包被装进 profile 后，`apply` 在真实 cordis 上不抛。
 * 2. `/api/session-cleanup/reminder` 这条路由真的注册到了宿主 `connection.fetch`。
 * 3. 客户端入口进了 `__DSH_BOOT__`（manifest 的 `dsh.client` 生效）。
 *
 * 自己建 profile、装包、起服务、打路由、清理。不碰真实 `~/.dsh` 与 `~/.dsh-cleanup`。
 *
 * 用法：node scripts/e2e-session-cleanup.mjs
 */

import { spawn } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { closeSync, existsSync, openSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const BASE = join(ROOT, '.tmp', 'e2e-session-cleanup')
const HOME = join(BASE, 'home')
const WORKSPACE = join(BASE, 'workspace')
const PROFILE = 'sc-verify'
/** 3300 被主 e2e 占着；3139–3238 与 3307–3406 是 Windows 保留段。 */
const PORT = 3301

const log = []
const check = (name, cond, detail) => log.push({ name, pass: !!cond, detail: cond ? undefined : detail })
let runSeq = 0

/** 剔掉宿主注入的 DSH_*：留着 DSH_PROFILE_DIR 会让隔离 profile 读到真实 profile。 */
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
  await mkdir(BASE, { recursive: true })
  const outFile = join(BASE, 'cmd-' + String(Date.now()) + '-' + String(runSeq) + '.log')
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
    // spawn 阶段就失败时没有输出，由 code 判据兜住。
  }
  return { code, stdout: text, stderr: text }
}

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

async function waitForServer(timeoutMs = 90000) {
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

function today() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${String(now.getFullYear())}-${month}-${day}`
}

async function main() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(BASE, { recursive: true, force: true })
      break
    } catch (error) {
      if (attempt === 4) throw error
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  await mkdir(HOME, { recursive: true })
  await mkdir(WORKSPACE, { recursive: true })

  const created = await run(...dshCommand([PROFILE, '--from-default-profile', 'web', '--dump-config']))
  if (created.code !== 0) throw new Error('建 profile 失败：' + created.stderr.slice(-800))

  const installed = await run(...dshCommand(['plugin', '--profile', PROFILE, 'add', 'link:' + join(ROOT, 'packages', 'dsh-session-cleanup')]))
  if (installed.code !== 0) throw new Error('装包失败：' + installed.stderr.slice(-800))

  const serverLog = join(BASE, 'server.log')
  const logFd = openSync(serverLog, 'a')
  const server = spawn(...dshCommand(['--profile', PROFILE, '--no-open', '--port', String(PORT)]), {
    cwd: WORKSPACE,
    env: childEnv(),
    stdio: ['ignore', logFd, logFd],
    shell: process.platform === 'win32',
  })

  try {
    await waitForServer()
    const token = await readToken(serverLog)
    const authRes = await fetch(`http://127.0.0.1:${PORT}/?token=${token}`, { redirect: 'manual' })
    const cookie = (authRes.headers.getSetCookie?.() ?? []).map((part) => part.split(';')[0]).join('; ')

    const post = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie === '' ? {} : { cookie }) },
        body: JSON.stringify(body ?? {}),
      })
      const text = await res.text()
      let json
      try {
        json = JSON.parse(text)
      } catch {
        json = { raw: text.slice(0, 200) }
      }
      return { status: res.status, json }
    }

    // 客户端入口：manifest 里的 dsh.client 生效才会被编进 boot 图。
    {
      const page = await fetch(`http://127.0.0.1:${PORT}/`, { headers: cookie === '' ? {} : { cookie } })
      const html = await page.text()
      check('boot 图里有清理客户端', html.includes('dsh-session-cleanup'), html.length)
    }

    // 第一次问：从未清理过，附件面必然到期。
    const first = await post('/api/session-cleanup/reminder', {})
    check('提醒路由 HTTP 200', first.status === 200, first.status)
    check('信封 ok', first.json.ok === true, JSON.stringify(first.json).slice(0, 200))
    const value = first.json.value ?? {}
    check('首次提醒 show 指向附件', value.show === 'attachment', value.show)
    check('附件面 prompt=true', value.attachment?.prompt === true, JSON.stringify(value.attachment ?? {}).slice(0, 120))
    check('默认候选阈值 30', value.candidateDays === 30, value.candidateDays)
    check('默认空会话门槛 7', value.blankDays === 7, value.blankDays)
    check('两个提醒开关默认都开', value.attachmentRemind === true && value.blankRemind === true, JSON.stringify({ a: value.attachmentRemind, b: value.blankRemind }))
    check('文案里有清理', typeof value.attachment?.text === 'string' && value.attachment.text.includes('清理'), value.attachment?.text)

    // 第二次问：同一天不再弹。
    const second = await post('/api/session-cleanup/reminder', {})
    check('同日第二次 show=null', second.json.value?.show === null, second.json.value?.show)

    // 记账落在隔离的 $DSH_HOME/dsh-cleanup 里。
    {
      const statePath = join(HOME, 'dsh-cleanup', 'state.json')
      let state = null
      try {
        state = JSON.parse(await readFile(statePath, 'utf8'))
      } catch {
        state = null
      }
      check('state.json 写在 $DSH_HOME/dsh-cleanup', state !== null, statePath)
      check('lastAttachmentPromptAt 记成今天', state?.lastAttachmentPromptAt === today(), state?.lastAttachmentPromptAt)
    }

    // 命令确实注册进了宿主（通过会话无关的 commands 面：boot 图里的命令清单不查，
    // 直接验服务端没崩即可——命令 handler 由单测覆盖）。
    check('服务端日志没有 session-cleanup 警告', !/session-cleanup:.*(失败|未注册)/u.test(await readFile(serverLog, 'utf8')), 'server.log')
  } finally {
    await killTree(server)
    try {
      closeSync(logFd)
    } catch {
      // 已关。
    }
  }

  const failed = log.filter((entry) => !entry.pass)
  for (const entry of log) {
    console.log((entry.pass ? '✔ ' : '✖ ') + entry.name + (entry.pass ? '' : ' → ' + String(entry.detail)))
  }
  console.log(`\n${String(log.length - failed.length)}/${String(log.length)} 通过`)
  if (failed.length > 0) process.exit(1)
}

await main()
