import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isProcessAlive, occupiedSessionIds, parseOwners, verdictOf } from '../lib/session/guards.js'
import { detectLang, makeT } from '../lib/i18n.js'

test('parseOwners 读 version/owners 形状', () => {
  const owners = parseOwners(JSON.stringify({
    version: 1,
    owners: [
      { pid: 41, startedAt: 1, sessionIds: ['a', 'b'] },
      { pid: 42, sessionIds: ['c'] },
    ],
  }))
  assert.deepEqual(owners, [
    { pid: 41, sessionIds: ['a', 'b'] },
    { pid: 42, sessionIds: ['c'] },
  ])
})

test('parseOwners 对坏数据返回 undefined', () => {
  assert.equal(parseOwners('not json'), undefined)
  assert.equal(parseOwners('null'), undefined)
  assert.equal(parseOwners('{"version":1}'), undefined)
  assert.equal(parseOwners('[]'), undefined)
})

test('parseOwners 跳过形状不对的 owner，保留其余', () => {
  const owners = parseOwners(JSON.stringify({
    owners: [
      { pid: 0, sessionIds: ['x'] },
      { pid: 'nope', sessionIds: ['y'] },
      { pid: 7, sessionIds: ['z', 3] },
    ],
  }))
  assert.deepEqual(owners, [{ pid: 7, sessionIds: ['z'] }])
})

test('occupiedSessionIds 跳过自己与死进程，并带出占用者的 pid', () => {
  const owners = [
    { pid: 100, sessionIds: ['mine'] },
    { pid: 200, sessionIds: ['theirs'] },
    { pid: 300, sessionIds: ['dead'] },
  ]
  const alive = (pid) => pid !== 300
  const occupied = occupiedSessionIds(owners, 100, alive)
  assert.deepEqual([...occupied], [['theirs', 200]])
})

test('isProcessAlive 对自己与非法 pid 一律 false', () => {
  assert.equal(isProcessAlive(process.pid), false)
  assert.equal(isProcessAlive(0), false)
  assert.equal(isProcessAlive(-1), false)
  assert.equal(isProcessAlive(1.5), false)
})

test('verdictOf 的优先级：当前 > 运行中 > 占用', () => {
  const occupied = new Map([['x', 200]])
  assert.equal(verdictOf({ id: 'x', currentSessionId: 'x', running: true, occupied }).state, 'current')
  assert.equal(verdictOf({ id: 'x', currentSessionId: 'y', running: true, occupied }).state, 'running')
  const held = verdictOf({ id: 'x', currentSessionId: 'y', running: false, occupied })
  assert.equal(held.state, 'occupied')
  assert.equal(held.pid, 200)
  assert.equal(verdictOf({ id: 'z', currentSessionId: 'y', running: false, occupied }).state, 'ok')
  // 账本读不到（undefined）不阻断
  assert.equal(verdictOf({ id: 'x', currentSessionId: 'y', running: false, occupied: undefined }).state, 'ok')
})

test('makeT 替换占位符，缺该语言时回退英文', () => {
  const zh = makeT('zh')
  const en = makeT('en')
  assert.equal(zh('deleting', { done: 2, total: 5 }), '正在删 2/5')
  assert.equal(en('deleting', { done: 2, total: 5 }), 'Deleting 2/5')
  assert.match(en('session-count', { count: 3 }), /3 total/u)
  assert.match(zh('session-count', { count: 3 }), /3/u)
  // 未给 params 时不碰 {{}}
  assert.match(zh('hint-list'), /Ctrl\+D/u)
})

test('detectLang 环境变量优先于设置文件', () => {
  assert.equal(detectLang({ DSH_TUI_LANG: 'en' }, () => 'zh'), 'en')
  assert.equal(detectLang({}, () => 'zh'), 'zh')
  assert.equal(detectLang({ LC_ALL: 'zh_CN.UTF-8' }, () => undefined), 'zh')
  assert.equal(detectLang({}, () => undefined), 'en')
})
