import { test } from 'node:test'
import assert from 'node:assert/strict'
import { effective } from '../../lib/core/index.js'

/**
 * 能力项族的生效视图。
 *
 * 这一份原先在技能域与插件域各写一遍，连注释都逐字相同。这里钉住的是两件事：
 * 求值链的四个落点各自给什么答案，以及链起点与覆盖列可以不同源——全局面板的开关值
 * 按 default 回答，而档位与原始记录仍按工作区绑定的 pack 回答。
 */

const packOf = (items = {}, groupTable = {}) => ({ items, groups: groupTable })
const groupsOf = (assignments = {}, defs = []) => ({
  groups: defs.map((id) => ({ id, name: id.toUpperCase() })),
  assignments,
})

/** 最小输入：没绑工作区、按 default 求值、名册完整。 */
function base(over = {}) {
  return {
    keys: [],
    default: packOf(),
    groups: groupsOf(),
    chain: null,
    bound: null,
    complete: true,
    ...over,
  }
}

test('链的四个落点各给一份答案', () => {
  const own = packOf({ a: false }, { g1: true })
  const out = effective(
    base({
      keys: ['a', 'b', 'c', 'd'],
      default: packOf({ c: false }),
      groups: groupsOf({ b: 'g1', c: 'g1' }, ['g1']),
      chain: { id: 'p1', pack: own },
      bound: own,
    }),
  )
  assert.deepEqual(
    out.rows.map((row) => [row.name, row.open, row.decidedBy, row.decidedVia]),
    [
      ['a', false, 'p1', 'item'],
      ['b', true, 'p1', 'group'],
      // 组级压过 default 的项级：链序里最容易写反的一格。
      ['c', true, 'p1', 'group'],
      ['d', true, 'default', 'builtin'],
    ],
  )
  assert.equal(out.rows[0].itemWorkspace, false)
  assert.equal(out.rows[0].itemGlobal, null)
  assert.equal(out.rows[1].groupId, 'g1')
})

test('全局面板：链只走 default，覆盖列仍读工作区 pack', () => {
  const out = effective(
    base({
      keys: ['a'],
      chain: null,
      bound: packOf({ a: false }),
    }),
  )
  assert.equal(out.rows[0].open, true)
  assert.equal(out.rows[0].decidedBy, 'default')
  assert.equal(out.rows[0].openGlobal, true)
  // 覆盖列是另一份来源：这一行在全局面板里仍显示「这个工作区设了显式关」。
  assert.equal(out.rows[0].itemWorkspace, false)
  assert.equal(out.rows[0].rank, 'explicit-off')
})

test('名册不完整时行不带生效值，但链仍回答', () => {
  const out = effective(
    base({ keys: ['a', 'b'], complete: false, chain: { id: 'p1', pack: packOf({ a: false }) } }),
  )
  assert.deepEqual(out.rows.map((row) => row.open), [null, null])
  assert.equal(out.complete, false)
  // 装配路径要的是链的答案，不随名册完整度变。
  assert.equal(out.isOpen('a'), false)
  assert.equal(out.isOpen('不在名单里'), true)
})

test('原型链上的键不算用户的记录', () => {
  const out = effective(base({ keys: ['toString'], bound: packOf(), default: packOf() }))
  assert.equal(out.rows[0].itemGlobal, null)
  assert.equal(out.rows[0].itemWorkspace, null)
  assert.equal(out.rows[0].open, true)
  assert.equal(out.rows[0].decidedVia, 'builtin')
})

test('指向已删分组的归属按未分组处理', () => {
  const out = effective(
    base({
      keys: ['a'],
      groups: groupsOf({ a: 'gone' }),
      default: packOf({}, { gone: false }),
      chain: { id: 'p1', pack: packOf({}, { gone: false }) },
      bound: packOf({}, { gone: false }),
    }),
  )
  assert.equal(out.rows[0].groupId, null)
  assert.equal(out.rows[0].groupGlobal, null)
  assert.equal(out.rows[0].groupWorkspace, null)
  // 一个早已不存在的组不能决定项可不可见。
  assert.equal(out.rows[0].open, true)
  assert.equal(out.rows[0].decidedVia, 'builtin')
})

test('landing 与 rank：覆盖列的组级记录优先，否则落到 openGlobal', () => {
  const groups = groupsOf({ a: 'g1' }, ['g1'])
  const byGroup = effective(
    base({ keys: ['a'], groups, bound: packOf({}, { g1: false }), chain: { id: 'p1', pack: packOf({}, { g1: false }) } }),
  )
  assert.equal(byGroup.rows[0].landing, false)
  assert.equal(byGroup.rows[0].rank, 'follow-off')
  assert.equal(byGroup.rows[0].open, false)

  const byDefault = effective(base({ keys: ['a'], groups, bound: packOf() }))
  assert.equal(byDefault.rows[0].landing, true)
  assert.equal(byDefault.rows[0].rank, 'follow-on')
})

test('diff 只列「记录过且与 default 不同」的键', () => {
  // 同值不算差：记录存在，但不改变任何结果。
  const same = effective(
    base({ keys: ['a'], bound: packOf({ a: false }), default: packOf({ a: false }) }),
  )
  assert.deepEqual(same.diff, [])

  const itemDiff = effective(base({ keys: ['a'], bound: packOf({ a: false }) }))
  assert.deepEqual(itemDiff.diff, [{ key: 'item:a', isGroup: false, name: 'a', on: false }])

  const groupDiff = effective(
    base({ bound: packOf({}, { g1: false }), groups: groupsOf({}, ['g1']), default: packOf({}, { g1: true }) }),
  )
  assert.deepEqual(groupDiff.diff, [{ key: 'group:g1', isGroup: true, name: 'G1', on: false }])

  // 项级的比较基数是 default 的项级，否则它所属组的组级，否则内置缺省。
  const viaGroupBase = effective(
    base({ keys: ['a'], groups: groupsOf({ a: 'g1' }, ['g1']), bound: packOf({ a: false }), default: packOf({}, { g1: true }) }),
  )
  assert.deepEqual(viaGroupBase.diff.map((entry) => entry.key), ['item:a'])

  assert.deepEqual(effective(base({ keys: ['a'] })).diff, [])
})

test('diff 的组归属按注册表过滤，悬空归属不制造假差异', () => {
  const out = effective(
    base({
      keys: ['a'],
      groups: groupsOf({ a: 'gone' }),
      bound: packOf({ a: true }),
      default: packOf({}, { gone: false }),
    }),
  )
  // 若不过滤，基数会取到已删分组的 false，于是 true 被误判成一条差异。
  assert.deepEqual(out.diff, [])
})

test('groupRanks 反映覆盖列，不随链起点变', () => {
  const groups = groupsOf({}, ['g1'])
  const bound = effective(
    base({ groups, bound: packOf({}, { g1: false }), default: packOf({}, { g1: true }) }),
  )
  assert.deepEqual(bound.groupRanks, { g1: 'explicit-off' })

  const unbound = effective(base({ groups }))
  // default 自己没有上一层，未记录就等于开。
  assert.deepEqual(unbound.groupRanks, { g1: 'explicit-on' })
})

test('isOpen 对清单外的名字也有答案', () => {
  const out = effective(base({ keys: [], chain: { id: 'p1', pack: packOf({ x: false }) } }))
  assert.equal(out.isOpen('x'), false)
  assert.equal(out.isOpen('y'), true)
})

test('同名项按输入次序各出一行', () => {
  const out = effective(base({ keys: ['a', 'a'], chain: { id: 'p1', pack: packOf({ a: false }) } }))
  assert.equal(out.rows.length, 2)
  assert.deepEqual(out.rows.map((row) => row.name), ['a', 'a'])
})
