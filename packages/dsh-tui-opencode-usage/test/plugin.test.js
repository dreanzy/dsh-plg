import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'

const usageBody = {
  usage: {
    rolling: { status: 'ok', percent: 42, resetsAt: '2026-12-04T06:20:00.000Z' },
    weekly: { status: 'ok', percent: 13, resetsAt: '2026-12-07T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 3, resetsAt: '2027-01-01T00:00:00.000Z' },
  },
}

const modelsBody = {
  data: [
    { id: 'deepseek-v4.1-flash', cost: { multipliers: [{ when: { utc_days: { in: ['mon'] }, utc_hours: { gte: '01:00', lt: '04:00' } }, factor: 2 }] } },
    { id: 'glm-5.4' },
  ],
}

const flush = async () => {
  for (let index = 0; index < 6; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

function setup(options = {}) {
  const writes = []
  const handlers = new Map()
  const session = { id: 'root-1', header: {} }
  const state = {
    session,
    selection: options.selection ?? { provider: 'dsh-opencode-go', model: 'glm-5.4' },
    otherSelection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' },
    defaultSelection: { provider: 'dsh-opencode-go', model: 'glm-5.4' },
    sessions: options.sessions ?? [session],
  }
  let onChange
  let dispose = () => {}
  const previousFetch = globalThis.fetch
  const previousKey = process.env.OPENCODE_API_KEY
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => (String(url).includes('/models') ? modelsBody : usageBody),
  })
  process.env.OPENCODE_API_KEY = 'oc_sk_test'

  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name === 'sessions') return { list: () => state.sessions }
      if (name === 'agentDefaultModel') return { currentSelection: () => state.defaultSelection }
      if (name === 'agents') {
        return {
          list: () =>
            state.sessions.map((entry) => ({
              session: entry,
              model: { current: () => (entry.id === 'root-1' ? state.selection : state.otherSelection) },
            })),
        }
      }
      return undefined
    },
    tuiStatus: {
      setField(key, text, opts) {
        writes.push({ key, text, tone: opts?.tone, detail: opts?.detail })
        return () => {}
      },
    },
    sessionProjections: {
      snapshot(sessionArg) {
        const value = sessionArg?.id === 'root-2' ? state.otherSelection : state.selection
        return { values: { modelSelection: { next: value, lastUsed: value } } }
      },
      onChanged(listener) {
        onChange = listener
        return () => {}
      },
    },
    on(name, listener) {
      handlers.set(name, listener)
      return () => {}
    },
    effect(fn) {
      dispose = fn()
      return dispose
    },
  }

  apply(ctx)

  return {
    writes,
    state,
    change: (value) => {
      state.selection = value
      onChange?.(session, 'modelSelection')
    },
    release: () => {
      try { dispose() } catch {}
      globalThis.fetch = previousFetch
      if (previousKey === undefined) delete process.env.OPENCODE_API_KEY
      else process.env.OPENCODE_API_KEY = previousKey
    },
    reset: () => { writes.length = 0 },
    live: () => writes.filter((write) => write.text !== undefined),
  }
}

test('启动即显示，不必等第一条消息', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup()
  await flush()
  assert.deepEqual(harness.live().map((write) => [write.key, write.text]), [['opencode-usage', '42%|13%|3%']])
  harness.release()
})

test('还没有会话时用默认模型显示', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ sessions: [] })
  await flush()
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('有峰谷倍率的模型把峰谷档拼在同一段前面', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' } })
  await flush()
  assert.deepEqual(harness.live().map((write) => [write.text, write.tone]), [['on|42%|13%|3%', 'error']])
  harness.release()
})

test('切到非 opencode-go 的模型时字段消失', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup()
  await flush()
  harness.reset()
  harness.change({ provider: 'deepseek', model: 'deepseek-v4.1-flash' })
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('resume 到另一个会话时跟着换', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const other = { id: 'root-2', header: {} }
  const harness = setup({ sessions: [{ id: 'root-1', header: {} }] })
  await flush()
  harness.reset()
  harness.state.sessions = [harness.state.session, other]
  t.mock.timers.tick(3000)
  await flush()
  assert.deepEqual(harness.live().map((write) => write.text).slice(-1), ['on|42%|13%|3%'])
  harness.release()
})

test('状态没变就不重复写', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup()
  await flush()
  harness.reset()
  harness.change({ provider: 'dsh-opencode-go', model: 'glm-5.4' })
  await flush()
  assert.equal(harness.writes.length, 0)
  harness.release()
})