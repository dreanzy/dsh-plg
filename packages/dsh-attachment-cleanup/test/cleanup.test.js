import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { applyCleanup, listBatches, planCleanup } from '../lib/collect.js'
import { runCleanup, renderStatus, setOption } from '../lib/command.js'
import { DEFAULT_SETTINGS, readSettings, writeSettings } from '../lib/settings.js'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
const NOW = new Date(2026, 11, 8, 12, 0, 0)
const DAY = 86_400_000

const ID_LIVE = 'a'.repeat(64)
const ID_ORPHAN = 'b'.repeat(64)
const ID_YOUNG = 'c'.repeat(64)

async function scratch() {
  await mkdir(join(ROOT, '.tmp'), { recursive: true })
  const dir = await mkdtemp(join(ROOT, '.tmp', 'ac-cleanup-'))
  return {
    dir,
    home: join(dir, 'home'),
    root: join(dir, 'cleanup'),
    async dispose() {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** 一个带 mtime 的附件对象；mtime 决定年龄。 */
async function putObject(home, id, at, bytes = 16) {
  const dir = join(home, 'attachments', 'v1', 'objects', id.slice(0, 2))
  await mkdir(dir, { recursive: true })
  const path = join(dir, id)
  await writeFile(path, Buffer.alloc(bytes, 7))
  await utimes(path, at, at)
  return path
}

/** 多 frame 追加上写的会话日志（与宿主写法一致）。 */
async function putSession(home, name, lines) {
  const dir = join(home, 'sessions', name)
  await mkdir(dir, { recursive: true })
  const frames = lines.map((line) => zstdCompressSync(Buffer.from(line + '\n')))
  const path = join(dir, 'session.v4.jsonl.zstd')
  await writeFile(path, Buffer.concat(frames))
  return path
}

async function seed(env) {
  await putSession(env.home, 's1', [
    JSON.stringify({ t: 'header' }),
    JSON.stringify({ attachmentId: `sha256:${ID_LIVE}`, mediaType: 'image/png', bytes: 16 }),
  ])
  const livePath = await putObject(env.home, ID_LIVE, new Date(NOW.getTime() - 40 * DAY))
  const orphanPath = await putObject(env.home, ID_ORPHAN, new Date(NOW.getTime() - 40 * DAY))
  const youngPath = await putObject(env.home, ID_YOUNG, new Date(NOW.getTime() - 1 * DAY))
  await mkdir(join(env.root, '2026-10-01T08-00-00', 'attachments', 'v1', 'objects', 'zz'), { recursive: true })
  await mkdir(join(env.root, '2026-12-05T08-00-00', 'attachments', 'v1', 'objects', 'yy'), { recursive: true })
  await mkdir(join(env.root, 'attachments', 'v1', 'objects', 'xx'), { recursive: true })
  return { livePath, orphanPath, youngPath }
}

test('plan: strong 引用保留、未到天数保留、孤儿选中', async () => {
  const env = await scratch()
  try {
    const paths = await seed(env)
    const plan = await planCleanup(DEFAULT_SETTINGS, { dshHome: env.home, cleanupRoot: env.root, now: NOW })
    assert.equal(plan.scan.filesOk, 1)
    assert.equal(plan.scan.filesFail, 0)
    assert.equal(plan.scan.strong.size, 1)
    assert.equal(plan.objects.count, 3)
    assert.equal(plan.held.count, 1)
    assert.equal(plan.tooYoung.count, 1)
    assert.equal(plan.orphans.length, 1)
    assert.equal(plan.orphans[0].id, ID_ORPHAN)
    assert.equal(plan.orphans[0].rel.split('\\').join('/'), `attachments/v1/objects/bb/${ID_ORPHAN}`)
    assert.deepEqual(plan.expired.map((batch) => batch.name), ['2026-10-01T08-00-00'])
    assert.deepEqual(plan.stale.map((dir) => dir.name), ['attachments'])
    assert.ok(paths)
  } finally {
    await env.dispose()
  }
})

test('plan: 清理天数 0 只搬今天以前的，1 小时安全垫先挡', async () => {
  const env = await scratch()
  try {
    const late = new Date(2026, 11, 8, 0, 20, 0)
    await putObject(env.home, ID_ORPHAN, new Date(2026, 11, 7, 23, 50, 0))
    const plan = await planCleanup(
      { ...DEFAULT_SETTINGS, cleanDays: 0 },
      { dshHome: env.home, cleanupRoot: env.root, now: late },
    )
    assert.equal(plan.orphans.length, 0, '30 分钟前的对象被安全垫挡住')
    assert.equal(plan.tooYoung.count, 1)
  } finally {
    await env.dispose()
  }
})

test('plan: 引用源读不出来时 filesFail 非 0', async () => {
  const env = await scratch()
  try {
    await seed(env)
    await mkdir(join(env.home, 'sessions', 'broken'), { recursive: true })
    await writeFile(join(env.home, 'sessions', 'broken', 'session.v4.jsonl.zstd'), Buffer.from('not zstd at all'))
    const plan = await planCleanup(DEFAULT_SETTINGS, { dshHome: env.home, cleanupRoot: env.root, now: NOW })
    assert.equal(plan.scan.filesFail, 1)
    assert.equal(plan.scan.failed.length, 1)
  } finally {
    await env.dispose()
  }
})

test('plan: 尾部撕开的多 frame 日志只解出完整部分', async () => {
  const env = await scratch()
  try {
    const path = await putSession(env.home, 's2', [
      JSON.stringify({ attachmentId: `sha256:${ID_ORPHAN}` }),
      JSON.stringify({ attachmentId: `sha256:${ID_YOUNG}` }),
    ])
    const whole = await readFile(path)
    await writeFile(path, whole.subarray(0, whole.length - 5))
    const plan = await planCleanup(DEFAULT_SETTINGS, { dshHome: env.home, cleanupRoot: env.root, now: NOW })
    assert.equal(plan.scan.filesFail, 0, '撕开不算失败')
    assert.equal(plan.scan.torn, 1)
    assert.equal(plan.scan.strong.size, 1, '第一帧的引用读到了')
  } finally {
    await env.dispose()
  }
})

test('apply: 搬进批次、写 journal、删超期批次', async () => {
  const env = await scratch()
  try {
    const paths = await seed(env)
    const plan = await planCleanup(DEFAULT_SETTINGS, { dshHome: env.home, cleanupRoot: env.root, now: NOW })
    const result = await applyCleanup(plan, DEFAULT_SETTINGS, { dshHome: env.home, cleanupRoot: env.root, now: NOW })
    assert.equal(result.moved.length, 1)
    assert.equal(result.removed.length, 1)
    assert.deepEqual(result.errors, [])

    const batch = result.batch
    assert.equal(batch, '2026-12-08T12-00-00')
    await assert.rejects(stat(paths.orphanPath))
    const moved = await stat(join(env.root, batch, 'attachments', 'v1', 'objects', 'bb', ID_ORPHAN))
    assert.equal(moved.size, 16)

    const journal = JSON.parse(await readFile(join(env.root, batch, 'journal.json'), 'utf8'))
    assert.equal(journal.cleanDays, 30)
    assert.equal(journal.moved.length, 1)
    assert.equal(journal.moved[0].rel.split('\\').join('/'), `attachments/v1/objects/bb/${ID_ORPHAN}`)

    const names = (await readdir(env.root)).sort()
    assert.deepEqual(names, ['2026-12-05T08-00-00', '2026-12-08T12-00-00', 'attachments'])
    // 存活与未到天数的对象原地不动
    await stat(paths.livePath)
    await stat(paths.youngPath)
  } finally {
    await env.dispose()
  }
})

test('listBatches: 名字不合格式的目录单独归类', async () => {
  const env = await scratch()
  try {
    await mkdir(join(env.root, '2026-12-01T00-00-00'), { recursive: true })
    await mkdir(join(env.root, 'attachments'), { recursive: true })
    await mkdir(join(env.root, '临时'), { recursive: true })
    await writeFile(join(env.root, 'settings.json'), '{}')
    const { batches, stale } = await listBatches(env.root, '2026-12-08')
    assert.deepEqual(batches.map((batch) => batch.name), ['2026-12-01T00-00-00'])
    assert.equal(batches[0].age, 7)
    assert.deepEqual(stale.map((dir) => dir.name).sort(), ['attachments', '临时'])
  } finally {
    await env.dispose()
  }
})

test('runCleanup: 跑完更新上次清理日并生成批次', async () => {
  const env = await scratch()
  try {
    await seed(env)
    await mkdir(env.root, { recursive: true })
    const settings = { ...DEFAULT_SETTINGS }
    await writeSettings(join(env.root, 'settings.json'), settings)
    const outcome = await runCleanup(
      { dshHome: env.home, root: env.root, settings: join(env.root, 'settings.json'), lock: join(env.root, '.cleanup.lock') },
      settings,
      NOW,
    )
    assert.equal(outcome.kind, 'success')
    assert.match(outcome.text, /已搬 1 个/)
    const next = readSettings(join(env.root, 'settings.json')).settings
    assert.equal(next.lastCleanupAt, '2026-12-08')
  } finally {
    await env.dispose()
  }
})

test('runCleanup: 引用源读不全时中止且不动文件、不更新上次清理日', async () => {
  const env = await scratch()
  try {
    const paths = await seed(env)
    await mkdir(env.root, { recursive: true })
    const settingsFile = join(env.root, 'settings.json')
    await writeSettings(settingsFile, DEFAULT_SETTINGS)
    await writeFile(join(env.home, 'sessions', 'broken.zstd'), Buffer.from('junk'))
    const outcome = await runCleanup(
      { dshHome: env.home, root: env.root, settings: settingsFile, lock: join(env.root, '.cleanup.lock') },
      DEFAULT_SETTINGS,
      NOW,
    )
    assert.equal(outcome.kind, 'error')
    assert.match(outcome.text, /中止/)
    await stat(paths.orphanPath)
    assert.equal(readSettings(settingsFile).settings.lastCleanupAt, null)
  } finally {
    await env.dispose()
  }
})

test('setOption: 一次一项，写后立即生效', async () => {
  const env = await scratch()
  try {
    await mkdir(env.root, { recursive: true })
    const paths = { dshHome: env.home, root: env.root, settings: join(env.root, 'settings.json'), lock: join(env.root, '.cleanup.lock') }
    await setOption(paths, DEFAULT_SETTINGS, 'clean', 7)
    assert.equal(readSettings(paths.settings).settings.cleanDays, 7)
    assert.equal(readSettings(paths.settings).settings.destroyDays, 30)
    await setOption(paths, readSettings(paths.settings).settings, 'destroy', 90)
    await setOption(paths, readSettings(paths.settings).settings, 'remind', false)
    const after = readSettings(paths.settings).settings
    assert.equal(after.destroyDays, 90)
    assert.equal(after.remind, false)
    assert.equal(after.cleanDays, 7)
  } finally {
    await env.dispose()
  }
})

test('renderStatus: 不扫描也能给出批次与旧目录', async () => {
  const env = await scratch()
  try {
    await seed(env)
    const paths = { dshHome: env.home, root: env.root, settings: join(env.root, 'settings.json'), lock: join(env.root, '.cleanup.lock') }
    const outcome = await renderStatus(paths, NOW)
    assert.equal(outcome.kind, 'success')
    assert.match(outcome.text, /清理 30 天 · 销毁 30 天 · 提醒 开/)
    assert.match(outcome.text, /清理目录：2 个/)
    assert.match(outcome.text, /超期 1 个/)
    assert.match(outcome.text, /attachments/)
  } finally {
    await env.dispose()
  }
})
