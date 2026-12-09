import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isRunning, readLastRun, startCleanup } from '../lib/run.js'
import { renderStatus, parseInput } from '../lib/command.js'
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '../lib/settings.js'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
const NOW = new Date(2026, 11, 8, 12, 0, 0)

async function scratch() {
  await mkdir(join(ROOT, '.tmp'), { recursive: true })
  const dir = await mkdtemp(join(ROOT, '.tmp', 'ac-run-'))
  const home = join(dir, 'home')
  const root = join(dir, 'cleanup')
  await mkdir(home, { recursive: true })
  await mkdir(root, { recursive: true })
  const paths = {
    dshHome: home,
    root,
    settings: join(root, 'settings.json'),
    lock: join(root, '.cleanup.lock'),
  }
  await writeSettings(paths.settings, DEFAULT_SETTINGS)
  return { dir, home, root, paths, async dispose() { await rm(dir, { recursive: true, force: true }) } }
}

/** 等后台那一轮写完 last-run.json。 */
async function waitForRun(paths, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const run = await readLastRun(paths)
    if (run !== null && !isRunning()) return run
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('后台清理没在超时内写出 last-run.json')
}

test('startCleanup: 立即返回，不阻塞', async () => {
  const env = await scratch()
  try {
    const scope = { get: () => undefined }
    const started = startCleanup({ paths: env.paths, scope: () => scope, now: NOW })
    assert.equal(started.kind, 'success')
    assert.match(started.text, /已开始/)
    await waitForRun(env.paths)
  } finally {
    await env.dispose()
  }
})

test('startCleanup: 后台跑完写 last-run 并更新上次清理日', async () => {
  const env = await scratch()
  try {
    const scope = { get: () => undefined }
    startCleanup({ paths: env.paths, scope: () => scope, now: NOW })
    const run = await waitForRun(env.paths)
    assert.equal(run.ok, true)
    assert.equal(run.day, '2026-12-08')
    assert.equal(run.filesFail, 0)
    assert.equal(run.moved, 0)
    assert.equal(readSettings(env.paths.settings).settings.lastCleanupAt, '2026-12-08')
  } finally {
    await env.dispose()
  }
})

test('startCleanup: 引用源读不出来时写失败摘要，不改上次清理日', async () => {
  const env = await scratch()
  try {
    await mkdir(join(env.home, 'sessions'), { recursive: true })
    await writeFile(join(env.home, 'sessions', 'broken.zstd'), Buffer.from('junk'))
    const scope = { get: () => undefined }
    startCleanup({ paths: env.paths, scope: () => scope, now: NOW })
    const run = await waitForRun(env.paths)
    assert.equal(run.ok, false)
    assert.equal(run.filesFail, 1)
    assert.match(run.message, /中止/)
    assert.equal(readSettings(env.paths.settings).settings.lastCleanupAt, null)
  } finally {
    await env.dispose()
  }
})

test('renderStatus: 读到上次结果并显示', async () => {
  const env = await scratch()
  try {
    const scope = { get: () => undefined }
    startCleanup({ paths: env.paths, scope: () => scope, now: NOW })
    await waitForRun(env.paths)
    const outcome = await renderStatus(env.paths, NOW)
    assert.equal(outcome.kind, 'success')
    assert.match(outcome.text, /上次清理：2026-12-08（没搬东西/)
    assert.match(outcome.text, /秒）/)
  } finally {
    await env.dispose()
  }
})

test('startCleanup: 先出进度，再把结果顶到同一格', async () => {
  const env = await scratch()
  try {
    const calls = []
    const scope = { tuiStatus: { setField(key, text, options) { calls.push({ key, text, options }) } } }
    startCleanup({ paths: env.paths, scope: () => scope, now: NOW })
    await waitForRun(env.paths)
    await new Promise((r) => setTimeout(r, 50))
    // 扫描一开始就该有 0%，不必等第一批文件读完
    const first = calls[0]
    assert.equal(first.key, 'attachment-cleanup')
    assert.equal(first.text, '附件 扫描 0%')
    // 结果顶在同一格上，10 秒后由 refreshStatus 交回
    const flash = calls.find((call) => call.text === '附件 无孤儿')
    assert.ok(flash !== undefined, '应该往底栏写过一次结果')
    assert.equal(flash.key, 'attachment-cleanup')
    assert.equal(flash.options.tone, 'dim')
    assert.match(flash.options.detail, /用时/)
  } finally {
    await env.dispose()
  }
})

test('parseInput: now 仍解析为 run（由装配层换成异步启动器）', () => {
  assert.equal(parseInput('now').op, 'run')
})
