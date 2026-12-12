import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSnapshotCache, filesFingerprint } from '../../lib/core/index.js'

/**
 * 快照记账。
 *
 * 这套用例替代的是原先散在技能与 MCP 两份 `snapshot.test.js` 里的重复断言：指纹命中
 * 不再求值、同键并发只算一次、失效之后不许回填旧值、按 cwd / 按 scope 两种失效。
 * 求值本身各域不同，所以这里用一个自增计数器当值。
 */

const tick = async () => await new Promise((resolve) => setTimeout(resolve, 0))

test('指纹命中时不重新求值，变了才重算', async () => {
  let stamp = 'a'
  let calls = 0
  const cache = createSnapshotCache({
    fingerprint: async () => stamp,
    compute: async () => {
      calls += 1
      return calls
    },
  })
  assert.equal(await cache.refresh(null), 1)
  assert.equal(await cache.refresh(null), 1)
  assert.equal(calls, 1, '指纹没变就不该再算一次')
  stamp = 'b'
  assert.equal(await cache.refresh(null), 2)
  assert.equal(calls, 2)
})

test('force 跳过指纹命中', async () => {
  let calls = 0
  const cache = createSnapshotCache({
    fingerprint: async () => 'same',
    compute: async () => {
      calls += 1
      return calls
    },
  })
  assert.equal(await cache.refresh(null), 1)
  assert.equal(await cache.refresh(null, undefined, { force: true }), 2)
})

test('单飞：同键并发只算一次，两个调用拿到同一个值', async () => {
  let calls = 0
  let release = null
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => {
      calls += 1
      const mine = calls
      await new Promise((resolve) => {
        release = resolve
      })
      return mine
    },
  })
  const first = cache.refresh(null)
  const second = cache.refresh(null)
  await tick()
  assert.equal(calls, 1, '并发的第二次不该再读一遍')
  release()
  assert.deepEqual(await Promise.all([first, second]), [1, 1])
})

test('read 零 IO：没有这一格时返回 null，不触发求值', async () => {
  let calls = 0
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => {
      calls += 1
      return 1
    },
  })
  assert.equal(cache.read(null), null)
  assert.equal(cache.read('C:/a', {}), null)
  assert.equal(calls, 0)
})

/**
 * 世代号：求值在 await 之后才写回，而指纹是失效之前取的。
 *
 * 不作废在飞的那一轮，它会把旧值连同旧指纹写回缓存，之后所有刷新因为指纹没变而一直
 * 命中它——保存策略后永久不生效。`ed48f81` 修的就是这个（当时只修了 MCP 那份）。
 */
test('在飞期间失效：算出来的值仍然返回，但不写回缓存', async () => {
  let calls = 0
  let release = null
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => {
      calls += 1
      const mine = calls
      if (mine === 1) {
        await new Promise((resolve) => {
          release = resolve
        })
      }
      return mine
    },
  })
  const inflight = cache.refresh(null)
  await tick()
  cache.invalidate()
  release()
  assert.equal(await inflight, 1, '调用方拿到的仍是这一轮算出来的值')
  assert.equal(cache.read(null), null, '但不能写回缓存')
  assert.equal(await cache.refresh(null), 2)
})

test('按 cwd 失效：连带作废该目录下还没 remember 的在飞那一格', async () => {
  let calls = 0
  let release = null
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => {
      calls += 1
      if (calls === 1) {
        await new Promise((resolve) => {
          release = resolve
        })
      }
      return calls
    },
  })
  const inflight = cache.refresh('C:/a')
  await tick()
  // 首次刷新还没写进 keysByCwd：只靠它失效不到这一格，必须按前缀扫在飞表。
  cache.invalidate('C:/a')
  release()
  await inflight
  assert.equal(cache.read('C:/a'), null)
})

test('按 cwd + scope 只清那一格，同目录其他 scope 不动', async () => {
  const scopeA = {}
  const scopeB = {}
  let calls = 0
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => {
      calls += 1
      return calls
    },
  })
  const a = await cache.refresh('C:/a', scopeA)
  const b = await cache.refresh('C:/a', scopeB)
  cache.invalidate('C:/a', scopeA)
  assert.equal(cache.read('C:/a', scopeA), null)
  assert.equal(cache.read('C:/a', scopeB), b)
  assert.notEqual(a, b)
})

test('scope 按对象身份区分，形状相同的两个对象是两格', async () => {
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => Math.random(),
  })
  const first = await cache.refresh(null, { session: { id: 's' } })
  const second = await cache.refresh(null, { session: { id: 's' } })
  assert.notEqual(first, second, '形状相同、身份不同 → 两格')
})

test('stats 计数', async () => {
  const cache = createSnapshotCache({
    fingerprint: async () => 'x',
    compute: async () => 7,
  })
  await cache.refresh(null)
  await cache.refresh(null)
  assert.equal(cache.read(null), 7)
  assert.equal(cache.read('C:/missing'), null)
  const stats = cache.stats()
  assert.deepEqual(stats, { hits: 1, misses: 1, reads: 1, refreshes: 2, size: 1 })
})

test('filesFingerprint：缺文件记 absent，不抛', async () => {
  const stamp = await filesFingerprint([join(tmpdir(), 'dsh-pack-missing-definitely-absent.json')])
  assert.equal(stamp, 'absent')
})
