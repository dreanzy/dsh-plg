import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAgentLifecycle } from '../../lib/core/index.js'

/**
 * per-agent 生命周期骨架。
 *
 * 这套用例替代的是原先散在四个域 `hooks.test.js` 里的重复断言：事件监听器不抛、
 * 单个 agent 失败不影响其余、重复 `created` 按域的选择重建或跳过、`disposed` 释放
 * 并忘掉。落地内容（注册遮蔽、限制工具、选路由）不在骨架里，所以这里只用一个记账
 * 用的 state。
 */

function harness(overrides = {}) {
  const warnings = []
  const applied = []
  const disposed = []
  const lifecycle = createAgentLifecycle({
    name: 'test-pack',
    logger: { warn: (message) => warnings.push(message) },
    agents: () => ({ list: () => [] }),
    agentOf: (payload) => (payload !== null && typeof payload === 'object' && 'agent' in payload ? payload.agent : null),
    prepare: (agent) => ({ id: agent.id, rounds: 0 }),
    apply: async (state) => {
      state.rounds += 1
      applied.push(state.id)
    },
    dispose: (state) => {
      disposed.push(state.id)
    },
    ...overrides,
  })
  return { lifecycle, warnings, applied, disposed }
}

const agent = (id) => ({ id })

test('created：建状态并施加一次', async () => {
  const { lifecycle, applied } = harness()
  await lifecycle.created({ agent: agent('a') })
  assert.deepEqual(applied, ['a'])
  assert.equal(lifecycle.stateOf('a')?.rounds, 1)
  assert.deepEqual(lifecycle.agentOfId('a'), { id: 'a' })
})

test('created：负载形状不符只 warn，不抛', async () => {
  const { lifecycle, warnings, applied } = harness()
  await assert.doesNotReject(() => lifecycle.created({ nope: true }))
  assert.deepEqual(applied, [])
  assert.ok(warnings.some((message) => message.includes('负载形状不符')))
})

test('created：apply 抛错只 warn，绝不冒泡（宿主红线）', async () => {
  const { lifecycle, warnings } = harness({
    apply: async () => {
      throw new Error('boom')
    },
  })
  await assert.doesNotReject(() => lifecycle.created({ agent: agent('a') }))
  assert.ok(warnings.some((message) => message.includes('落地失败')), JSON.stringify(warnings))
  // 状态留在表里：下一轮事件会重试。
  assert.ok(lifecycle.stateOf('a') !== undefined)
})

/**
 * 「重复 created 怎么办」是域的选择，不是骨架的。
 *
 * 三域里 skill / plugin 要重建（宿主可能对同一 id 再发一次），model 要跳过（再施加
 * 会撞工具重名）。骨架只负责：`prepare` 返回非 null 就先释放旧的、再登记新的。
 */
test('prepare 决定重建：已有状态时先 dispose 再登记新的', async () => {
  const { lifecycle, disposed, applied } = harness()
  await lifecycle.created({ agent: agent('a') })
  await lifecycle.created({ agent: agent('a') })
  assert.deepEqual(disposed, ['a'], '重建前必须释放上一轮')
  assert.deepEqual(applied, ['a', 'a'])
})

test('prepare 决定跳过：返回 null 时什么都不做', async () => {
  const { lifecycle, disposed, applied } = harness({
    prepare: (target, has) => (has(target.id) ? null : { id: target.id, rounds: 0 }),
  })
  await lifecycle.created({ agent: agent('a') })
  await lifecycle.created({ agent: agent('a') })
  assert.deepEqual(applied, ['a'])
  assert.deepEqual(disposed, [], '跳过路径不该释放')
})

test('disposed：删表并释放', async () => {
  const { lifecycle, disposed } = harness()
  await lifecycle.created({ agent: agent('a') })
  lifecycle.disposed({ agent: agent('a') })
  assert.deepEqual(disposed, ['a'])
  assert.equal(lifecycle.stateOf('a'), undefined)
  // 表已经空了，释放一次不该再调 dispose。
  lifecycle.disposed({ agent: agent('a') })
  assert.deepEqual(disposed, ['a'])
})

test('release：单条释放并忘掉（域关掉时的路径）', async () => {
  const { lifecycle, disposed } = harness()
  await lifecycle.created({ agent: agent('a') })
  await lifecycle.created({ agent: agent('b') })
  lifecycle.release('a')
  assert.deepEqual(disposed, ['a'])
  assert.equal(lifecycle.stateOf('a'), undefined)
  assert.ok(lifecycle.stateOf('b') !== undefined, '别的 agent 不受影响')
})

test('releaseAll：全清', async () => {
  const { lifecycle, disposed } = harness()
  for (const id of ['a', 'b', 'c']) await lifecycle.created({ agent: agent(id) })
  lifecycle.releaseAll()
  assert.deepEqual(disposed.sort(), ['a', 'b', 'c'])
  assert.deepEqual([...lifecycle.values()], [])
})

test('bootstrap：枚举 live Agent 补施加，已有状态按 prepare 处理', async () => {
  const seen = []
  const { lifecycle, disposed } = harness({
    agents: () => ({ list: () => [agent('a'), agent('b')] }),
    prepare: (target, has) => {
      seen.push([target.id, has(target.id)])
      return has(target.id) ? null : { id: target.id, rounds: 0 }
    },
  })
  await lifecycle.bootstrap()
  assert.deepEqual(seen, [
    ['a', false],
    ['b', false],
  ])
  await lifecycle.bootstrap()
  // 第二轮两个都已登记，prepare 看到 has 为 true。
  assert.deepEqual(seen.slice(2), [
    ['a', true],
    ['b', true],
  ])
  assert.deepEqual(disposed, [])
})

test('bootstrap：agents 没有 list() 时只 warn', async () => {
  const { lifecycle, warnings } = harness({ agents: () => undefined })
  await assert.doesNotReject(() => lifecycle.bootstrap())
  assert.ok(warnings.some((message) => message.includes('没有 list()')), JSON.stringify(warnings))
})

test('applyAll：单个 agent 失败不影响其余', async () => {
  const { lifecycle, warnings, applied } = harness({
    apply: async (state) => {
      if (state.id === 'b') throw new Error('boom')
      state.rounds += 1
      applied.push(state.id)
    },
  })
  for (const id of ['a', 'b', 'c']) await lifecycle.created({ agent: agent(id) })
  applied.length = 0
  await lifecycle.applyAll()
  assert.deepEqual(applied.sort(), ['a', 'c'])
  assert.ok(warnings.some((message) => message.includes('重算失败')), JSON.stringify(warnings))
})

test('apply 拿到 origin：created / bootstrap / reapply 三档', async () => {
  const origins = []
  const { lifecycle } = harness({
    agents: () => ({ list: () => [agent('live')] }),
    apply: async (state, _agent, origin) => {
      origins.push([state.id, origin])
    },
  })
  await lifecycle.created({ agent: agent('a') })
  await lifecycle.bootstrap()
  await lifecycle.applyAll()
  assert.deepEqual(origins[0], ['a', 'created'])
  assert.deepEqual(origins[1], ['live', 'bootstrap'])
  // applyAll 遍历两个已登记的 agent，都在 reapply 档。
  assert.deepEqual(
    origins.slice(2).map(([, origin]) => origin),
    ['reapply', 'reapply'],
  )
})
