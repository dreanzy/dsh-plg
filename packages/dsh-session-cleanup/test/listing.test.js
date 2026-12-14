import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  displayTitle,
  formatAgo,
  isSubagent,
  matchesQuery,
  normalizePath,
  samePath,
  visibleRows,
} from '../lib/session/listing.js'

const WORKSPACE = 'C:\\work\\alpha'

function row(id, title, cwd, updatedAt) {
  return { id, title: { text: title }, cwd, updatedAt }
}

test('normalizePath 只去掉尾部分隔符', () => {
  assert.equal(normalizePath('C:\\work\\alpha\\'), 'C:\\work\\alpha')
  assert.equal(normalizePath('C:\\work\\alpha\\\\'), 'C:\\work\\alpha')
  assert.equal(normalizePath('/'), '/')
  assert.equal(normalizePath(''), '')
})

test('samePath 在 Windows 上忽略大小写', () => {
  assert.equal(samePath('C:\\Work\\Alpha', WORKSPACE), process.platform === 'win32')
  assert.equal(samePath(WORKSPACE, WORKSPACE), true)
})

test('isSubagent 只认 kind === "subagent"', () => {
  assert.equal(isSubagent({ id: 'a', kind: 'subagent' }), true)
  assert.equal(isSubagent({ id: 'a', kind: 'main' }), false)
  assert.equal(isSubagent({ id: 'a' }), false)
})

test('visibleRows 只留同工作区、非子代理，并按最近活动倒序', () => {
  const sessions = [
    row('s1', 'older', WORKSPACE, 100),
    row('s2', 'newer', WORKSPACE, 300),
    row('s3', 'middle', WORKSPACE, 200),
    row('other', 'elsewhere', 'C:\\work\\beta', 999),
    { ...row('child', 'sub', WORKSPACE, 400), kind: 'subagent' },
  ]
  const rows = visibleRows({ sessions, workspaceCwd: WORKSPACE, query: '' })
  assert.deepEqual(rows.map((entry) => entry.id), ['s2', 's3', 's1'])
})

test('visibleRows 丢掉没有 id 的行', () => {
  const rows = visibleRows({ sessions: [{ title: { text: 'no id' } }], workspaceCwd: '', query: '' })
  assert.equal(rows.length, 0)
})

test('visibleRows 的查询同时匹配标题与 id', () => {
  const sessions = [row('aaaa1111', '修登录页', '', 10), row('bbbb2222', '别的', '', 20)]
  assert.deepEqual(
    visibleRows({ sessions, workspaceCwd: '', query: '登录' }).map((entry) => entry.id),
    ['aaaa1111'],
  )
  assert.deepEqual(
    visibleRows({ sessions, workspaceCwd: '', query: 'bbbb' }).map((entry) => entry.id),
    ['bbbb2222'],
  )
  assert.equal(visibleRows({ sessions, workspaceCwd: '', query: 'zzz' }).length, 0)
})

test('空标题用 id 前 8 位兜底，查询也认它', () => {
  const rows = visibleRows({ sessions: [row('1234567890', '', '', 1)], workspaceCwd: '', query: '' })
  assert.equal(displayTitle(rows[0]), '12345678')
  assert.equal(matchesQuery({ ...rows[0], title: '' }, '1234'), true)
})

test('formatAgo 给出粗粒度相对时间', () => {
  const now = 10_000_000_000
  assert.equal(formatAgo(0, now), '—')
  assert.equal(formatAgo(now - 5_000, now), '刚刚')
  assert.equal(formatAgo(now - 3 * 60_000, now), '3m')
  assert.equal(formatAgo(now - 5 * 3_600_000, now), '5h')
  assert.equal(formatAgo(now - 2 * 86_400_000, now), '2d')
})

test('visibleRows 排除 archived / 空会话 / 对象形子代理（对齐 /resume）', () => {
  const sessions = [
    row('ok', 'fine', '', 10),
    { ...row('archived', 'gone', '', 20), archived: true },
    { ...row('empty', 'blank', '', 30), hasPrompt: false },
    { ...row('child', 'sub', '', 40), kind: { kind: 'subagent' } },
  ]
  assert.deepEqual(visibleRows({ sessions, workspaceCwd: '', query: '' }).map((entry) => entry.id), ['ok'])
})

test('isSubagent 认对象形状，也兼容字符串', () => {
  assert.equal(isSubagent({ kind: { kind: 'subagent' } }), true)
  assert.equal(isSubagent({ kind: 'subagent' }), true)
  assert.equal(isSubagent({ kind: { kind: 'fork', parent: 'p' } }), false)
  assert.equal(isSubagent({ kind: { kind: 'root' } }), false)
})

test('visibleRows 藏掉当前会话的 fork 祖先', () => {
  const sessions = [
    { ...row('p1', 'parent', '', 10), kind: { kind: 'root' } },
    { ...row('f1', 'fork', '', 20), kind: { kind: 'fork', parent: 'p1' } },
  ]
  assert.deepEqual(
    visibleRows({ sessions, workspaceCwd: '', query: '', currentSessionId: 'f1' }).map((entry) => entry.id),
    ['f1'],
  )
  assert.deepEqual(
    visibleRows({ sessions, workspaceCwd: '', query: '' }).map((entry) => entry.id).sort(),
    ['f1', 'p1'],
  )
})

test('visibleRows 与 /resume 的过滤一致：子代理不计入列表', () => {
  const sessions = [
    { ...row('child', 'sub', '', 40), kind: { kind: 'subagent' } },
    row('ok', 'fine', '', 10),
  ]
  assert.deepEqual(
    visibleRows({ sessions, workspaceCwd: '', query: '' }).map((entry) => entry.id),
    ['ok'],
  )
})
