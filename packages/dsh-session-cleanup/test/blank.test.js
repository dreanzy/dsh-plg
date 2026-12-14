import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BLANK_MIN_AGE_DAYS,
  BLANK_MIN_AGE_MS,
  formatSize,
  groupKey,
  isBlankCandidate,
  planDeletion,
  scanBlankSessions,
  shortPath,
} from '../lib/session/blank.js'

const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000

/** 一个空会话：`hasPrompt: false` 是它的定义。 */
function blank(id, cwd, ageMs, extra = {}) {
  return { id, cwd, hasPrompt: false, updatedAt: NOW - ageMs, bytes: 700, ...extra }
}

test('阈值是 7 天，天数常量跟着走', () => {
  assert.equal(BLANK_MIN_AGE_MS, 7 * DAY)
  assert.equal(BLANK_MIN_AGE_DAYS, 7)
})

test('isBlankCandidate 卡在 7 天边界上：满 7 天算，差 1 毫秒不算', () => {
  assert.equal(isBlankCandidate(blank('a', '', BLANK_MIN_AGE_MS), NOW), true)
  assert.equal(isBlankCandidate(blank('a', '', BLANK_MIN_AGE_MS - 1), NOW), false)
})

test('isBlankCandidate 只认 hasPrompt 明确为 false', () => {
  assert.equal(isBlankCandidate(blank('a', '', 8 * DAY), NOW), true)
  assert.equal(isBlankCandidate({ ...blank('a', '', 8 * DAY), hasPrompt: true }, NOW), false)
  // undefined 是「宿主没给这个字段」或「日志读不全」，dst 对后者有意判成有 prompt。
  assert.equal(isBlankCandidate({ ...blank('a', '', 8 * DAY), hasPrompt: undefined }, NOW), false)
})

test('isBlankCandidate 排除子代理、当前会话、时间读不到的行', () => {
  assert.equal(isBlankCandidate(blank('a', '', 8 * DAY, { kind: { kind: 'subagent' } }), NOW), false)
  assert.equal(isBlankCandidate(blank('a', '', 8 * DAY, { kind: 'subagent' }), NOW), false)
  assert.equal(isBlankCandidate(blank('a', '', 8 * DAY), NOW, 'a'), false)
  assert.equal(isBlankCandidate({ ...blank('a', '', 8 * DAY), updatedAt: 0 }, NOW), false)
  assert.equal(isBlankCandidate({ ...blank('', '', 8 * DAY) }, NOW), false)
})

test('scanBlankSessions 把同一目录的大小写与尾分隔符写法合并成一组', () => {
  const sessions = [
    blank('s1', 'C:\\work\\alpha', 9 * DAY),
    blank('s2', 'C:\\Work\\Alpha\\', 8 * DAY),
    blank('s3', 'C:\\work\\beta', 10 * DAY),
  ]
  const scan = scanBlankSessions({ sessions, now: NOW })
  const keys = scan.groups.map((group) => group.key)
  const expected = process.platform === 'win32'
    ? ['c:\\work\\alpha', 'c:\\work\\beta']
    : ['C:\\work\\alpha', 'C:\\Work\\Alpha\\', 'C:\\work\\beta']
  assert.deepEqual(keys, expected)
  if (process.platform === 'win32') {
    assert.equal(scan.groups[0].count, 2)
    assert.equal(scan.count, 3)
  }
})

test('scanBlankSessions 按数量降序，同样多时更旧的先', () => {
  const sessions = [
    blank('a1', 'A', 30 * DAY),
    blank('b1', 'B', 8 * DAY),
    blank('b2', 'B', 9 * DAY),
    blank('c1', 'C', 20 * DAY),
    blank('c2', 'C', 8 * DAY),
  ]
  const scan = scanBlankSessions({ sessions, now: NOW })
  // 键在 Windows 上被转成小写（归组要对齐大小写），其余平台保留原样。
  // B 与 C 都是 2 个，C 的最旧那条更早，所以 C 排在前面。
  const expected = process.platform === 'win32' ? ['c', 'b', 'a'] : ['C', 'B', 'A']
  assert.deepEqual(scan.groups.map((group) => group.key), expected)
  // 组内按 updatedAt 升序：最旧的排第一。
  assert.deepEqual(scan.groups[0].items.map((item) => item.id), ['c1', 'c2'])
  assert.equal(scan.groups[0].oldestAt, NOW - 20 * DAY)
})

test('未满阈值的空会话不进候选，但计入 tooYoung', () => {
  const sessions = [
    blank('old', 'A', 8 * DAY),
    blank('new', 'A', 2 * DAY),
    blank('today', 'A', 0),
  ]
  const scan = scanBlankSessions({ sessions, now: NOW })
  assert.equal(scan.count, 1)
  assert.equal(scan.tooYoung, 2)
  assert.deepEqual(scan.groups[0].items.map((item) => item.id), ['old'])
})

test('子代理与当前会话既不算候选也不算 tooYoung', () => {
  const sessions = [
    blank('old', 'A', 8 * DAY),
    blank('child', 'A', 30 * DAY, { kind: { kind: 'subagent' } }),
    blank('me', 'A', 30 * DAY),
  ]
  const scan = scanBlankSessions({ sessions, now: NOW, currentSessionId: 'me' })
  assert.equal(scan.count, 1)
  assert.equal(scan.tooYoung, 0)
})

test('有 prompt 的会话完全不出现在结果里', () => {
  const sessions = [
    blank('old', 'A', 8 * DAY),
    { id: 'real', cwd: 'A', hasPrompt: true, updatedAt: NOW - 30 * DAY },
  ]
  const scan = scanBlankSessions({ sessions, now: NOW })
  assert.equal(scan.count, 1)
  assert.equal(scan.tooYoung, 0)
})

test('空列表给出空账，不是错误', () => {
  const scan = scanBlankSessions({ sessions: [], now: NOW })
  assert.deepEqual(scan.groups, [])
  assert.equal(scan.count, 0)
  assert.equal(scan.bytes, 0)
  assert.equal(scan.tooYoung, 0)
})

test('体积求和：缺失的 bytes 当 0', () => {
  const sessions = [
    blank('a', 'A', 8 * DAY, { bytes: 1000 }),
    blank('b', 'A', 8 * DAY, { bytes: undefined }),
    blank('c', 'A', 8 * DAY, { bytes: 500 }),
  ]
  assert.equal(scanBlankSessions({ sessions, now: NOW }).bytes, 1500)
})

test('groupKey 规范化尾部与大小写（仅 Windows）', () => {
  assert.equal(groupKey(''), '')
  const expected = process.platform === 'win32' ? 'c:\\x' : 'C:\\x'
  assert.equal(groupKey('C:\\x\\'), expected)
})

test('shortPath 只留最后两段', () => {
  assert.equal(shortPath('D:\\Projects\\TsProjects\\dsh-plg'), 'TsProjects\\dsh-plg')
  assert.equal(shortPath('C:\\work'), 'C:\\work')
  assert.equal(shortPath(''), '')
  assert.equal(shortPath('/'), '')
})

test('formatSize 按 B / KB / MB 换单位', () => {
  assert.equal(formatSize(0), '\u2014')
  assert.equal(formatSize(700), '700 B')
  assert.equal(formatSize(2048), '2 KB')
  assert.equal(formatSize(3 * 1024 * 1024), '3.0 MB')
})

test('planDeletion 展开选中组、剔掉受保护成员、累加体积', () => {
  const sessions = [
    blank('a1', 'A', 8 * DAY, { bytes: 100 }),
    blank('a2', 'A', 9 * DAY, { bytes: 200 }),
    blank('b1', 'B', 8 * DAY, { bytes: 400 }),
  ]
  const scan = scanBlankSessions({ sessions, now: NOW })
  const plan = planDeletion(scan.groups, new Set([groupKey('A'), groupKey('B')]), (id) => id === 'a2')
  assert.deepEqual([...plan.ids].sort(), ['a1', 'b1'])
  assert.equal(plan.bytes, 500)
  assert.equal(plan.groups, 2)
})

test('planDeletion 只算选中的组，全被守卫挡下时给出空计划', () => {
  const sessions = [blank('a1', 'A', 8 * DAY), blank('b1', 'B', 8 * DAY)]
  const scan = scanBlankSessions({ sessions, now: NOW })
  assert.deepEqual(planDeletion(scan.groups, new Set([groupKey('A')]), () => false).ids, ['a1'])
  assert.equal(planDeletion(scan.groups, new Set(), () => false).ids.length, 0)
  const allBlocked = planDeletion(scan.groups, new Set([groupKey('A'), groupKey('B')]), () => true)
  assert.deepEqual(allBlocked.ids, [])
  assert.equal(allBlocked.groups, 0)
  assert.equal(allBlocked.bytes, 0)
})
