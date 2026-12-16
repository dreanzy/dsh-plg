import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parsePacks,
  parseGroups,
  parseBindings,
  serializePacks,
  serializeGroups,
  resolveRow,
  defaultPackOf,
} from '../../../lib/domains/mcp/policy.js'
import { effective } from '../../../lib/domains/mcp/effective.js'
import { rowKeyOf } from '../../../lib/domains/mcp/types.js'

const KEY = rowKeyOf('github')

test('packs.json 只保留 enabled：旧 mode/tools/description 被忽略', () => {
  const text = JSON.stringify({
    version: 1,
    ui: { showChip: true, defaultTab: 'packs' },
    packs: {
      default: {
        name: '默认',
        rows: {
          [KEY]: { enabled: false, mode: 'lazy', tools: ['read_*'], description: '旧描述' },
        },
      },
      work: { name: '工作', rows: { [KEY]: { mode: 'eager', enabled: true } } },
    },
  })
  const parsed = parsePacks(text)
  assert.equal(parsed.warnings.length, 0)
  const def = defaultPackOf(parsed.value.book)
  assert.deepEqual(def.rows[KEY], { enabled: false })
  assert.deepEqual(parsed.value.book.packs.work.rows[KEY], { enabled: true })
  const out = serializePacks(parsed.value.book.packs, parsed.value.ui)
  assert.ok(!out.includes('mode'))
  assert.ok(!out.includes('tools'))
  assert.ok(!out.includes('description'))
})

test('坏 enabled 记 warning，行按跟随处理', () => {
  const parsed = parsePacks(JSON.stringify({ packs: { default: { rows: { [KEY]: { enabled: 'yes' } } } } }))
  assert.ok(parsed.warnings.some((w) => w.includes('enabled')))
  assert.equal(defaultPackOf(parsed.value.book).rows[KEY], undefined)
})

test('求值链：行级 → 组级 → default 行级 → default 组级 → 开', () => {
  const defaultPack = { name: '默认', groups: { g1: false }, rows: { [KEY]: { enabled: true } } }
  const pack = { name: '工作', groups: {}, rows: {} }
  const groups = { groups: [{ id: 'g1', name: '组' }], assignments: { [KEY]: 'g1' } }
  // pack 未表态，default 行级显式为开：压过 default 组级？
  // 链顺序是 pack.rows → pack.groups → default.rows → default.groups，故 default 行级先命中。
  assert.equal(resolveRow(KEY, pack, 'work', defaultPack, groups).open, true)
  // pack 组级关压过 default 行级开
  assert.equal(
    resolveRow(KEY, { ...pack, groups: { g1: false } }, 'work', defaultPack, groups).open,
    false,
  )
  // pack 行级开压过 pack 组级关
  assert.equal(
    resolveRow(KEY, { ...pack, rows: { [KEY]: { enabled: true } }, groups: { g1: false } }, 'work', defaultPack, groups).open,
    true,
  )
  // 两层都没有记录：内置开
  assert.equal(resolveRow(KEY, pack, 'work', { name: '默认', groups: {}, rows: {} }, groups).open, true)
})

test('effective 逐行给出生效值与差异', () => {
  const policy = {
    packs: {
      packs: {
        default: { name: '默认', groups: {}, rows: { [KEY]: { enabled: true } } },
        work: { name: '工作', groups: {}, rows: { [KEY]: { enabled: false } } },
      },
    },
    ui: { showChip: true, defaultTab: 'groups' },
    binding: 'work',
    packId: 'work',
    pack: { name: '工作', groups: {}, rows: { [KEY]: { enabled: false } } },
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    warnings: [],
  }
  const rows = [{ rowKey: KEY }]
  const out = effective({ policy, rows, complete: true })
  assert.equal(out.rows[0].open, false)
  assert.equal(out.rows[0].openGlobal, true)
  assert.equal(out.rows[0].decidedVia, 'item')
  assert.deepEqual(out.diff.map((d) => d.key), ['row:' + KEY])
})

test('分组、绑定解析与序列化稳定', () => {
  const groups = parseGroups(JSON.stringify({ groups: [{ id: 'g1', name: '组一' }], assignments: { [KEY]: 'g1' } }))
  assert.equal(groups.value.groups.length, 1)
  assert.equal(groups.value.assignments[KEY], 'g1')
  const text = serializeGroups(groups.value)
  assert.deepEqual(JSON.parse(text).assignments, { [KEY]: 'g1' })
  const bindings = parseBindings(JSON.stringify({ bindings: { 'D:/Proj/': 'work' } }))
  assert.ok(Object.values(bindings.value.bindings).includes('work'))
})
