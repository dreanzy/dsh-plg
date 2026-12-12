import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createResolver, normalizeCwd, rankOf, resolveBound, RANK_ORDER } from '../../lib/core/index.js'

/**
 * 求值链与 cwd 归一。
 *
 * 这两样原先在三个包里各有一份，注释里写着「必须逐字节一致」。第二份开始就会分叉：
 * 一份加了名册上限、一份没加。这里钉住的是链序与 `false` 的语义——它们一旦走样，
 * 表现是「面板显示关了、模型那边还开着」。
 */

const win = process.platform === 'win32'

test('normalizeCwd：斜杠统一，盘符根保留尾斜杠', () => {
  assert.equal(normalizeCwd(null), null)
  assert.equal(normalizeCwd('   '), null)
  assert.equal(normalizeCwd('C:\\a\\b\\'), win ? 'c:/a/b' : 'C:/a/b')
  assert.equal(normalizeCwd('C:\\'), win ? 'c:/' : 'C:/')
  assert.equal(normalizeCwd('/a/b/'), '/a/b')
})

test('求值链：项级 > 组级 > default 项级 > default 组级 > 缺省开', () => {
  const groups = { groups: [{ id: 'g1', name: 'G' }], assignments: { a: 'g1', b: 'g1', c: 'g1' } }
  const defaultPack = { items: { c: false }, groups: { g1: false } }
  const pack = { items: { a: false }, groups: { g1: true } }
  const resolver = createResolver({ pack, packId: 'p1', defaultPack, groups })

  assert.deepEqual(resolver.decide('a'), { value: false, packId: 'p1', via: 'item' })
  assert.deepEqual(resolver.decide('b'), { value: true, packId: 'p1', via: 'group' })
  // 组级压过 default 的项级：这是链序里最容易写反的一格。
  assert.deepEqual(resolver.decide('c'), { value: true, packId: 'p1', via: 'group' })
  assert.deepEqual(resolver.decide('d'), { value: true, packId: 'default', via: 'builtin' })
})

test('未绑定工作区时直接问 default 层', () => {
  const groups = { groups: [], assignments: {} }
  const defaultPack = { items: { x: false }, groups: {} }
  const resolver = createResolver({ pack: null, defaultPack, groups })
  assert.deepEqual(resolver.decide('x'), { value: false, packId: 'default', via: 'item' })
  assert.deepEqual(resolver.decide('y'), { value: true, packId: 'default', via: 'builtin' })
  assert.equal(resolver.isOpen('x'), false)
})

test('指向已删分组的残留归属不参与求值', () => {
  const groups = { groups: [], assignments: { a: 'gone' } }
  const pack = { items: {}, groups: { gone: false } }
  const resolver = createResolver({ pack, packId: 'p1', defaultPack: { items: {}, groups: {} }, groups })
  assert.equal(resolver.decide('a').via, 'builtin')
  assert.equal(resolver.groupOf('a'), undefined)
})
test('原型链上的同名键不算用户的记录', () => {
  const resolver = createResolver({
    pack: { items: {}, groups: {} },
    packId: 'p1',
    defaultPack: { items: {}, groups: {} },
    groups: { groups: [], assignments: {} },
  })
  // 直接索引会拿到 Object.prototype.toString，把它当成「用户设过这一项」。
  assert.deepEqual(resolver.decide('toString'), { value: true, packId: 'default', via: 'builtin' })
  assert.equal(resolver.isOpen('constructor'), true)
})

test('rankOf：四档与落点未知', () => {
  // 显式记录优先，与落点无关。
  assert.equal(rankOf(true, false, false), 'explicit-on')
  assert.equal(rankOf(false, false, true), 'explicit-off')
  // default 自己没有上一层，未记录就等于开。
  assert.equal(rankOf(null, true, true), 'explicit-on')
  // 跟随：按落点分两档。
  assert.equal(rankOf(null, false, true), 'follow-on')
  assert.equal(rankOf(null, false, false), 'follow-off')
  // 落点未知按跟随档排：档位只是视觉分段，不拿它表达不确定性。
  assert.equal(rankOf(null, false, null), 'follow-on')
})

test('RANK_ORDER：显式在前，跟随在后', () => {
  assert.deepEqual(RANK_ORDER, {
    'explicit-on': 0,
    'explicit-off': 1,
    'follow-on': 2,
    'follow-off': 3,
  })
})

/**
 * 绑定 → 生效 pack 的四个分支。
 *
 * 这条判定原先在三个域的 store 里各写一遍，model 域那份漏了 `hasOwn`：绑到
 * `toString` 时 `packs['toString']` 拿到 `Object.prototype.toString`，悬空绑定被当成
 * 有效 pack，`pack` 变成函数。方向是 fail-open——该关的能力项全部重新生效，用户
 * 看不见任何提示。收进 core 后这一份实现是四个域唯一的答案。
 */
test('resolveBound：未绑定、绑 default、悬空、原型链上的名字都回落 default', () => {
  const packs = { default: { name: '默认' }, p1: { name: '工作' } }

  assert.deepEqual(resolveBound(packs, null, 'default'), { id: 'default', pack: null })
  assert.deepEqual(resolveBound(packs, 'default', 'default'), { id: 'default', pack: null })

  // 绑到一张真实存在的 pack：原样交出去。
  assert.deepEqual(resolveBound(packs, 'p1', 'default'), { id: 'p1', pack: packs.p1 })

  // 指向已删的 pack。
  assert.deepEqual(resolveBound(packs, 'gone', 'default'), { id: 'default', pack: null })

  // 原型链上的名字：直接索引会拿到一个函数，hasOwn 才挡得住。
  for (const name of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    assert.deepEqual(resolveBound(packs, name, 'default'), { id: 'default', pack: null }, name)
  }
})
