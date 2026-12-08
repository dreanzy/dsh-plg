import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { batchDay, batchName, dayDiff, dayOf, parseDay } from '../lib/days.js'
import { DEFAULT_SETTINGS, parseSettings, readSettings, serializeSettings, resolvePaths } from '../lib/settings.js'
import { parseInput, reminderOf } from '../lib/command.js'
import { statusOf } from '../lib/status.js'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')

/** 临时目录一律落在仓库 `.tmp/`（AGENTS.md 的约定），先确保父目录在。 */
async function scratchDir() {
  await mkdir(join(ROOT, '.tmp'), { recursive: true })
  return mkdtemp(join(ROOT, '.tmp', 'agc-units-'))
}

test('days: 本地日历日与日差', () => {
  assert.equal(dayOf(new Date(2026, 11, 8, 23, 59, 59)), '2026-12-08')
  assert.equal(dayOf(new Date(2026, 0, 1, 0, 0, 0)), '2026-01-01')
  assert.equal(dayDiff('2026-12-08', '2026-11-08'), 30)
  assert.equal(dayDiff('2026-01-01', '2025-12-31'), 1)
  assert.equal(dayDiff('2026-11-08', '2026-12-08'), -30)
  // 跨年与闰日
  assert.equal(dayDiff('2028-03-01', '2028-02-28'), 2)
})

test('days: 非法日期被拒绝', () => {
  assert.equal(parseDay('2026-12-08'), '2026-12-08')
  assert.equal(parseDay('2026-13-08'), null)
  assert.equal(parseDay('2026-02-30'), null)
  assert.equal(parseDay('2026-2-8'), null)
  assert.equal(parseDay(''), null)
})

test('days: 批次目录名可往返', () => {
  const date = new Date(2026, 11, 8, 16, 5, 9)
  assert.equal(batchName(date), '2026-12-08T16-05-09')
  assert.equal(batchDay('2026-12-08T16-05-09'), '2026-12-08')
  assert.equal(batchDay('attachments'), null)
  assert.equal(batchDay('2026-12-08'), null)
  assert.equal(batchDay('2026-13-08T16-05-09'), null)
})

test('settings: 缺文件回默认值且不报警', async () => {
  const dir = await scratchDir()
  try {
    const result = readSettings(join(dir, 'nope', 'settings.json'))
    assert.deepEqual(result.settings, DEFAULT_SETTINGS)
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.settings, { version: 1, cleanDays: 30, destroyDays: 30, remindDays: 30, lastCleanupAt: null, lastPromptAt: null })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('settings: 坏 JSON / 坏字段逐项回默认值', () => {
  const broken = parseSettings('{')
  assert.deepEqual(broken.settings, DEFAULT_SETTINGS)
  assert.equal(broken.warnings.length, 1)

  const mixed = parseSettings(JSON.stringify({ cleanDays: -1, destroyDays: 7, remindDays: 0, lastCleanupAt: '2026-12-08', lastPromptAt: '2026-13-01' }))
  assert.equal(mixed.settings.cleanDays, 30)
  assert.equal(mixed.settings.destroyDays, 7)
  assert.equal(mixed.settings.remindDays, 0)
  assert.equal(mixed.settings.lastCleanupAt, '2026-12-08')
  assert.equal(mixed.settings.lastPromptAt, null)
  assert.equal(mixed.warnings.length, 2)
})

test('settings: 序列化往返', () => {
  const text = serializeSettings({ ...DEFAULT_SETTINGS, cleanDays: 7, remindDays: 0 })
  const parsed = parseSettings(text)
  assert.deepEqual(parsed.warnings, [])
  assert.equal(parsed.settings.cleanDays, 7)
  assert.equal(parsed.settings.remindDays, 0)
})

test('settings: 路径尊重 DSH_HOME 与 DSH_CLEANUP_ROOT', () => {
  const paths = resolvePaths({ DSH_HOME: 'D:/h', DSH_CLEANUP_ROOT: 'D:/c' }, '/home/u')
  assert.equal(paths.dshHome, 'D:/h')
  assert.equal(paths.root, 'D:/c')
  assert.equal(paths.settings, join('D:/c', 'settings.json'))
  const fallback = resolvePaths({}, '/home/u')
  assert.equal(fallback.root, join('/home/u', '.dsh-cleanup'))
  // 空白覆盖等于没设
  const blank = resolvePaths({ DSH_CLEANUP_ROOT: '   ' }, '/home/u')
  assert.equal(blank.root, join('/home/u', '.dsh-cleanup'))
})

test('parseInput: 四种输入与坏输入', () => {
  assert.deepEqual(parseInput(''), { op: 'status' })
  assert.deepEqual(parseInput('   '), { op: 'status' })
  assert.deepEqual(parseInput('now'), { op: 'run' })
  assert.deepEqual(parseInput('NOW'), { op: 'run' })
  assert.deepEqual(parseInput('status'), { op: 'status' })
  assert.deepEqual(parseInput('set 7'), { op: 'set', days: [7] })
  assert.deepEqual(parseInput('set 7 30 3'), { op: 'set', days: [7, 30, 3] })
  assert.equal(parseInput('set').op, 'bad')
  assert.equal(parseInput('set 7 30 3 1').op, 'bad')
  assert.equal(parseInput('set 7 x').op, 'bad')
  assert.equal(parseInput('set -1').op, 'bad')
  assert.equal(parseInput('now 7').op, 'bad')
  assert.equal(parseInput('啥').op, 'help')
})

test('reminderOf: 到期、未到期、关闭、从未清理', () => {
  const base = { ...DEFAULT_SETTINGS, cleanDays: 30, destroyDays: 30, remindDays: 30 }
  assert.equal(reminderOf({ ...base, lastCleanupAt: '2026-11-08' }, '2026-12-08').due, true)
  assert.equal(reminderOf({ ...base, lastCleanupAt: '2026-12-01' }, '2026-12-08').due, false)
  // 正好等于阈值也算到期（间隔语义）
  assert.equal(reminderOf({ ...base, lastCleanupAt: '2026-11-08' }, '2026-12-08').days, 30)
  assert.equal(reminderOf({ ...base, remindDays: 0, lastCleanupAt: '2020-01-01' }, '2026-12-08').due, false)
  assert.equal(reminderOf({ ...base, lastCleanupAt: null }, '2026-12-08').due, true)
})

test('statusOf: 底栏只在到期时占位', () => {
  const base = { ...DEFAULT_SETTINGS, remindDays: 30 }
  assert.equal(statusOf({ ...base, lastCleanupAt: null }, '2026-12-08').tone, 'warning')
  assert.equal(statusOf({ ...base, lastCleanupAt: null }, '2026-12-08').text, '附件 未清理')
  assert.equal(statusOf({ ...base, lastCleanupAt: '2026-11-08' }, '2026-12-08').text, '附件 30d')
  assert.equal(statusOf({ ...base, lastCleanupAt: '2026-11-08' }, '2026-12-08').tone, 'warning')
  // 未到期：不占底栏
  assert.equal(statusOf({ ...base, lastCleanupAt: '2026-12-07' }, '2026-12-08').text, null)
  assert.equal(statusOf({ ...base, lastCleanupAt: '2026-12-07' }, '2026-12-08').tone, 'dim')
  // 提醒关闭：同样不占
  assert.equal(statusOf({ ...base, remindDays: 0 }, '2026-12-08').text, null)
})

test('settings: 真实文件读写', async () => {
  const dir = await scratchDir()
  try {
    const file = join(dir, 'settings.json')
    await mkdir(dir, { recursive: true })
    await writeFile(file, 'not json', 'utf8')
    assert.equal(readSettings(file).warnings.length, 1)
    assert.equal(readFileSync(file, 'utf8'), 'not json')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
