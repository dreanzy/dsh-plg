import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disposeQuietly } from '../../../lib/domains/mcp/dispose.js'

test('同一个 disposer 只处置一次：三条出口碰同一个句柄时不重复调', () => {
  let calls = 0
  const dispose = () => { calls += 1 }
  // 模拟 releaseAgent → agent/disposed → 插件卸载依次到达。
  disposeQuietly(dispose)
  disposeQuietly(dispose)
  disposeQuietly(dispose)
  assert.equal(calls, 1)
})

test('异步 reject 被吞掉，不逃逸成 unhandledRejection', async () => {
  const rejections = []
  const onUnhandled = (reason) => rejections.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    disposeQuietly(() => Promise.reject(new Error('stdio write failed')))
    // 给微任务两轮机会：真逃逸的话这里就会记到。
    await new Promise((resolve) => setTimeout(resolve, 20))
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
  assert.deepEqual(rejections, [])
})

test('同步抛错被吞：处置失败没有可回滚的状态，只能记一次', () => {
  assert.doesNotThrow(() => disposeQuietly(() => { throw new Error('boom') }))
})

test('非函数入参直接返回：宿主没给撤销函数是常见情况', () => {
  assert.doesNotThrow(() => disposeQuietly(undefined))
  assert.doesNotThrow(() => disposeQuietly(null))
  assert.doesNotThrow(() => disposeQuietly({}))
})
