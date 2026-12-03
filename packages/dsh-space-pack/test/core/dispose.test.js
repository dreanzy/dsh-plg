import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releaseOnce } from '../../lib/core/dispose.js'

test('同一个 disposer 只真正调用一次', () => {
  let calls = 0
  const dispose = () => { calls += 1 }
  releaseOnce(dispose)
  releaseOnce(dispose)
  releaseOnce(dispose)
  assert.equal(calls, 1)
})

test('不同 disposer 各自计数', () => {
  const trace = []
  const a = () => trace.push('a')
  const b = () => trace.push('b')
  releaseOnce(a)
  releaseOnce(b)
  releaseOnce(a)
  assert.deepEqual(trace, ['a', 'b'])
})

test('返回值原样透传：调用方要能拿到 Promise 自己吞', () => {
  const pending = Promise.resolve('done')
  const dispose = () => pending
  assert.equal(releaseOnce(dispose), pending)
  assert.equal(releaseOnce(dispose), undefined, '被去重的那次不返回值')
})

test('抛错不吞：第二次再进也不会重试', () => {
  let calls = 0
  const dispose = () => {
    calls += 1
    throw new Error('boom')
  }
  assert.throws(() => releaseOnce(dispose), /boom/)
  assert.equal(releaseOnce(dispose), undefined, '已记账 ⇒ 不再调用，也不会再抛')
  assert.equal(calls, 1)
})
