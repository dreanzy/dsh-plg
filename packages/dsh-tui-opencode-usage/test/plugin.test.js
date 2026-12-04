import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  const previousTuiHome = process.env.DSH_TUI_HOME
  let homeDir
  const setMounted = (...ids) => {
    if (homeDir === undefined) return
    writeFileSync(join(homeDir, 'session-mounts.json'), JSON.stringify({ version: 1, owners: [{ pid: process.pid, startedAt: 0, sessionIds: ids }] }))
    if (options.recentless === true) return
    const map = {}
    ids.forEach((id, index) => { map[id] = 1000 + index })
    writeFileSync(join(homeDir, 'last-used.json'), JSON.stringify(map))
  }
  homeDir = mkdtempSync(join(tmpdir(), 'opencode-usage-'))
  process.env.DSH_TUI_HOME = homeDir
  setMounted(...(options.mounted === undefined ? [] : [options.mounted]))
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
              model: {
                current: () => {
                  if (entry.id === 'root-1') return state.agentSelection ?? state.selection
                  if (entry.id === 'root-2') return state.otherSelection
                  return undefined
                },
              },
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
        if (sessionArg?.id === 'root-9') return { values: {} }
        const value = sessionArg?.id === 'root-2' ? state.otherSelection : (state.projectionSelection ?? state.selection)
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
      if (previousTuiHome === undefined) delete process.env.DSH_TUI_HOME
      else process.env.DSH_TUI_HOME = previousTuiHome
      if (homeDir !== undefined) { try { rmSync(homeDir, { recursive: true, force: true }) } catch {} }
      if (previousKey === undefined) delete process.env.OPENCODE_API_KEY
      else process.env.OPENCODE_API_KEY = previousKey
    },
    reset: () => { writes.length = 0 },
    speak: () => handlers.get('session/event')?.(state.session),
    switchTo: (id) => {
      handlers.get('tui/session-switched')?.({ kind: 'resume', sessionId: id, previousSessionId: 'root-1' })
    },
    setMounted,
    live: () => writes.filter((write) => write.text !== undefined),
  }
}

test('启动即显示，不必等第一条消息', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  assert.deepEqual(harness.live().map((write) => [write.key, write.text]), [['opencode-usage', '42%|13%|3%']])
  harness.release()
})

test('还没有会话时不猜模型，一步都不显示', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ sessions: [] })
  await flush()
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('有峰谷倍率的模型把峰谷档拼在同一段前面', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' } })
  await flush()
  assert.deepEqual(harness.live().map((write) => [write.text, write.tone]), [['on|42%|13%|3%', 'error']])
  harness.release()
})

test('切到非 opencode-go 的模型时字段消失', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  harness.change({ provider: 'deepseek', model: 'deepseek-v4.1-flash' })
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('resume 到另一个会话时跟着挂载账本换', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const other = { id: 'root-2', header: {} }
  const harness = setup({ mounted: 'root-1', sessions: [{ id: 'root-1', header: {} }] })
  await flush()
  harness.reset()
  harness.state.sessions = [harness.state.session, other]
  harness.setMounted('root-2')
  t.mock.timers.tick(3000)
  await flush()
  assert.deepEqual(harness.live().map((write) => write.text).slice(-1), ['on|42%|13%|3%'])
  harness.release()
})

test('会话有 Agent 却读不到模型时隐藏，不拿默认模型冒充', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  harness.change(undefined)
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('后台会话出现在名单里也不抢底栏', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
  await flush()
  harness.reset()
  harness.state.sessions = [harness.state.session, { id: 'root-2', header: {} }]
  t.mock.timers.tick(3000)
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(harness.writes.length, 0)
  harness.release()
})

test('挂载切换到不在册的会话时先清空，不继续显示上一个', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  harness.setMounted('root-9')
  t.mock.timers.tick(3000)
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('同时挂着多个会话时不猜屏幕上是哪个', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ recentless: true, selection: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
  harness.setMounted('root-1', 'root-2')
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('Agent 的 live 路由压过投影里的旧值', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  // 投影还停在 opencode-go（没记录新选择），Agent 已经切到别家。
  harness.state.agentSelection = { provider: 'local-gpt-2', model: 'gemini-4-hydrogen' }
  t.mock.timers.tick(3000)
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('同一会话里切了模型，说话时就刷新', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  // 切到别家：Agent 的 live 路由变了，投影还停在旧的 opencode-go。
  harness.state.agentSelection = { provider: 'antigravity', model: 'gemini-4-hydrogen' }
  harness.speak()
  await flush()
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('新会话还没有模型时不显示，不拿默认模型顶替', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  // 切到一个刚建、还没有 Agent 也没有投影的会话
  harness.state.sessions = [harness.state.session, { id: 'root-9', header: {} }]
  harness.state.agentSelection = undefined
  harness.state.projectionSelection = undefined
  harness.switchTo('root-9')
  await flush()
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('状态没变就不重复写', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush()
  harness.reset()
  harness.change({ provider: 'dsh-opencode-go', model: 'glm-5.4' })
  await flush()
  assert.equal(harness.writes.length, 0)
  harness.release()
})