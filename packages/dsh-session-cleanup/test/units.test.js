import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { badOutcome, parseInput, renderStatus, usageText } from '../lib/commands.js'
import { makeT } from '../lib/i18n.js'
import { attachmentFace, blankFace, pickFace, reminderOf } from '../lib/remind.js'
import {
  DEFAULT_SETTINGS,
  readConfig,
  resolvePaths,
  DEFAULT_CANDIDATE_DAYS,
  DEFAULT_BLANK_DAYS,
} from '../lib/settings.js'
import { EMPTY_STATE, migrateLegacy, parseState, readState, writeState } from '../lib/state.js'

const t = makeT('zh')

test('parseInput：无参数落到 status', () => {
  assert.deepEqual(parseInput(''), { op: 'domain', domain: 'status' })
  assert.deepEqual(parseInput('   '), { op: 'domain', domain: 'status' })
})

test('parseInput：四个域都认得，且大小写不敏感', () => {
  for (const domain of ['session', 'blank-session', 'attachment', 'status']) {
    assert.deepEqual(parseInput(domain), { op: 'domain', domain })
  }
  assert.deepEqual(parseInput('Session'), { op: 'domain', domain: 'session' })
  assert.deepEqual(parseInput('BLANK-SESSION'), { op: 'domain', domain: 'blank-session' })
})

test('parseInput：未知域与旧语法都落 bad', () => {
  assert.deepEqual(parseInput('now'), { op: 'bad', message: 'now' })
  assert.deepEqual(parseInput('set clean 7'), { op: 'bad', message: 'set' })
  assert.deepEqual(parseInput('settings'), { op: 'bad', message: 'settings' })
  assert.deepEqual(parseInput('sessions'), { op: 'bad', message: 'unknown:sessions' })
  assert.deepEqual(parseInput('session extra'), { op: 'bad', message: 'args:session' })
  assert.deepEqual(parseInput('attachment now'), { op: 'bad', message: 'args:attachment' })
})

test('badOutcome：三种旧写法都指向新写法，未知域带用法', () => {
  const usage = usageText(t, 'session-cleanup', 'sc', 7)
  for (const [raw, needle] of [['now', 'attachment'], ['set', '/settings'], ['settings', '/settings']]) {
    const outcome = badOutcome(t, raw, usage)
    assert.equal(outcome.kind, 'error')
    assert.match(outcome.text, new RegExp(needle, 'u'))
  }
  const unknown = badOutcome(t, 'unknown:zzz', usage)
  assert.match(unknown.text, /没有这个选项/u)
  assert.match(unknown.text, /用法/u)
  const args = badOutcome(t, 'args:session', usage)
  assert.equal(args.kind, 'error')
  assert.match(args.text, /不用再写东西/u)
})

test('usageText：两条命令名都出现在用法里', () => {
  const text = usageText(t, 'session-cleanup', 'sc', 7)
  assert.match(text, /\/session-cleanup session/u)
  assert.match(text, /\/session-cleanup blank-session/u)
  assert.match(text, /\/sc/u)
  assert.match(text, /7 天/u)
})

test('readConfig：缺字段、坏形状都回默认值', () => {
  assert.deepEqual(readConfig(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(readConfig(null), DEFAULT_SETTINGS)
  assert.deepEqual(readConfig({}), DEFAULT_SETTINGS)
  assert.equal(DEFAULT_SETTINGS.candidateDays, DEFAULT_CANDIDATE_DAYS)
  assert.equal(DEFAULT_SETTINGS.blankDays, DEFAULT_BLANK_DAYS)
})

test('readConfig：volatile 字段用 get() 读活值，天数越界夹紧', () => {
  const config = {
    candidateDays: { get: () => -5 },
    blankDays: { get: () => 99999 },
    attachmentRemind: { get: () => false },
    blankRemind: { get: () => undefined },
  }
  const settings = readConfig(config)
  assert.equal(settings.candidateDays, 0)
  assert.equal(settings.blankDays, 3650)
  assert.equal(settings.attachmentRemind, false)
  assert.equal(settings.blankRemind, true)
})

test('readConfig：普通值（非 volatile 包装）也能读', () => {
  assert.deepEqual(readConfig({ candidateDays: 14, blankDays: 3, attachmentRemind: false, blankRemind: true }), {
    candidateDays: 14,
    blankDays: 3,
    attachmentRemind: false,
    blankRemind: true,
  })
})
test('resolvePaths：DSH_HOME 与 DSH_TUI_HOME 都参与计算', () => {
  const paths = resolvePaths({ DSH_HOME: 'D:/h', DSH_TUI_HOME: 'D:/tui' }, 'D:/home')
  assert.equal(paths.dshHome, 'D:/h')
  assert.equal(paths.dataRoot, join('D:/h', 'dsh-cleanup'))
  assert.equal(paths.state, join('D:/h', 'dsh-cleanup', 'state.json'))
  assert.equal(paths.tuiHome, 'D:/tui')
})

test('parseState：坏字段逐项回默认，记账字段保留', () => {
  const state = parseState(JSON.stringify({
    lastCleanupAt: '2026-12-01',
    lastBlankCleanupAt: 'nope',
    lastAttachmentPromptAt: null,
    lastRun: { day: '2026-12-01', deleted: 3, bytes: 1024, failed: 1, seconds: 1.5 },
  }))
  assert.equal(state.lastCleanupAt, '2026-12-01')
  assert.equal(state.lastBlankCleanupAt, null)
  assert.equal(state.lastRun?.deleted, 3)
  assert.equal(parseState('not json'), EMPTY_STATE.version === state.version ? parseState('not json') : EMPTY_STATE)
  assert.equal(parseState('[]').lastCleanupAt, null)
})

test('migrateLegacy：搬四条记账、幂等、旧目录不动', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sc-migrate-'))
  try {
    const paths = resolvePaths({ DSH_HOME: join(dir, '.dsh'), DSH_TUI_HOME: join(dir, 'tui') }, dir)
    const legacyDir = join(dir, '.dsh-cleanup')
    await writeFile(join(dir, 'keep.txt'), 'x', 'utf8')
    await rm(legacyDir, { recursive: true, force: true })
    await (await import('node:fs/promises')).mkdir(legacyDir, { recursive: true })
    await writeFile(join(legacyDir, 'settings.json'), JSON.stringify({
      cleanDays: 45,
      remind: false,
      lastCleanupAt: '2026-12-02',
      lastPromptAt: '2026-12-03',
      destroyDays: 30,
    }), 'utf8')

    const first = await migrateLegacy(paths)
    assert.equal(first.migrated, true)
    assert.equal(first.legacyDays, 45)
    const state = readState(paths)
    assert.equal(state.lastCleanupAt, '2026-12-02')
    assert.equal(state.lastAttachmentPromptAt, '2026-12-03')
    // 旧目录不动：只搬记账，不删批次副本。
    assert.ok(await readFile(join(legacyDir, 'settings.json'), 'utf8'))

    // 已经有 state，就不再迁一次。
    const second = await migrateLegacy(paths)
    assert.equal(second.migrated, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeState：目录不在时自己建，读回来一致', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sc-state-'))
  try {
    const paths = resolvePaths({ DSH_HOME: join(dir, 'home'), DSH_TUI_HOME: join(dir, 'tui') }, dir)
    await writeState(paths, { ...EMPTY_STATE, lastCleanupAt: '2026-12-10' })
    assert.equal(readState(paths).lastCleanupAt, '2026-12-10')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('attachmentFace：开关、阈值 0、从未清理、到期四种口径', () => {
  const base = { ...DEFAULT_SETTINGS }
  const state = { ...EMPTY_STATE, lastCleanupAt: '2026-12-01' }

  assert.equal(attachmentFace(t, { ...base, attachmentRemind: false }, state, '2026-12-14').due, false)
  assert.equal(attachmentFace(t, { ...base, candidateDays: 0 }, state, '2026-12-14').due, false)
  const never = attachmentFace(t, base, EMPTY_STATE, '2026-12-14')
  assert.equal(never.due, true)
  assert.match(never.chip, /还没清理/u)
  // 13 天未清 < 30 天阈值：不提醒。
  assert.equal(attachmentFace(t, base, state, '2026-12-14').due, false)
  // 31 天未清 >= 30 天阈值：提醒，chip 带天数。
  const due = attachmentFace(t, base, state, '2027-01-01')
  assert.equal(due.due, true)
  assert.match(due.chip, /图片 31d/u)
})

test('blankFace：有候选才出声，天数只用于展示', () => {
  const base = { ...DEFAULT_SETTINGS }
  const state = { ...EMPTY_STATE, lastBlankCleanupAt: '2026-12-10' }
  const none = blankFace(t, base, state, '2026-12-14', { count: 0, oldestAgeDays: null })
  assert.equal(none.due, false)
  const off = blankFace(t, { ...base, blankRemind: false }, state, '2026-12-14', { count: 3, oldestAgeDays: 9 })
  assert.equal(off.due, false)
  const due = blankFace(t, base, state, '2026-12-14', { count: 3, oldestAgeDays: 9 })
  assert.equal(due.due, true)
  assert.match(due.chip, /空会话 4d/u)
  assert.match(due.text, /3 个可删/u)
})

test('pickFace：都到期取天数更大者，相等附件优先，只有一面到期时取那面', () => {
  const mk = (face, due, days) => ({ face, due, days, chip: '', text: '', detail: '' })
  assert.equal(pickFace(mk('attachment', true, 45), mk('blank', true, 20)), 'attachment')
  assert.equal(pickFace(mk('attachment', true, 20), mk('blank', true, 45)), 'blank')
  assert.equal(pickFace(mk('attachment', true, 30), mk('blank', true, 30)), 'attachment')
  assert.equal(pickFace(mk('attachment', true, 30), mk('blank', false, 1)), 'attachment')
  assert.equal(pickFace(mk('attachment', false, 1), mk('blank', true, 8)), 'blank')
  assert.equal(pickFace(mk('attachment', false, 1), mk('blank', false, 8)), null)
})

test('reminderOf：两面同时到期时 show 指向天数更大的那条', () => {
  const settings = DEFAULT_SETTINGS
  const state = { ...EMPTY_STATE, lastCleanupAt: '2026-11-01', lastBlankCleanupAt: '2026-10-01' }
  const reminder = reminderOf(t, settings, state, '2026-12-14', { count: 2, oldestAgeDays: 9 })
  assert.equal(reminder.attachment.due, true)
  assert.equal(reminder.blank.due, true)
  assert.equal(reminder.show, 'blank')
})

test('renderStatus：按会话 / 空会话 / 图片分块，提示单独一块', () => {
  const settings = DEFAULT_SETTINGS
  const state = { ...EMPTY_STATE, lastCleanupAt: '2026-12-01' }
  const reminder = reminderOf(t, settings, state, '2026-12-14', { count: 3, oldestAgeDays: 20 })
  const outcome = renderStatus(t, {
    settings,
    state,
    reminder,
    objects: { count: 12, bytes: 2048 },
    sessions: { total: 1360 },
    blank: { count: 3, oldestAgeDays: 20 },
    today: '2026-12-14',
    warnings: ['保留天数不是非负整数'],
    notes: ['', '补全树：取不到 tuiCommandTrees'],
  })
  assert.equal(outcome.kind, 'success')
  const lines = outcome.text.split('\n')
  assert.equal(lines[0], '会话')
  assert.equal(lines[1].trim(), '共 1360 个')
  assert.equal(lines[2], '空会话')
  assert.match(lines[3], /可删 3 个 · 最久 20 天/u)
  assert.match(lines[4], /还没清理过 · 保留 7 天 · 提醒 开 · 该清理了/u)
  assert.equal(lines[5], '图片')
  assert.match(lines[6], /12 个 \/ 2 KB/u)
  assert.match(lines[7], /13 天没清理 · 保留 30 天 · 提醒 开/u)
  assert.equal(lines[8], '提示')
  assert.match(outcome.text, /保留天数不是非负整数/u)
  assert.match(outcome.text, /补全树：取不到/u)
  // 空串诊断行不占位。
  assert.equal(outcome.text.includes('\n\n'), false)
})
