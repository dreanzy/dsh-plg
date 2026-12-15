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

/** 等插件把标脏的变更落到宿主 store：多轮「推过落笔定时器 + 排空微任务」。 */
const flush = async (t) => {
  for (let round = 0; round < 4; round += 1) {
    t.mock.timers.tick(130)
    for (let index = 0; index < 4; index += 1) await new Promise((resolve) => setImmediate(resolve))
  }
}

function setup(options = {}) {
  const writes = []
  const handlers = new Map()
  const session = { id: 'root-1', header: {} }
  const state = {
    session,
    selection: options.selection ?? { provider: 'dsh-opencode-go', model: 'glm-5.4' },
    noProjection: options.noProjection === true,
    fetchFails: false,
    /** 模拟宿主拒绝写入：setField 不落 store、不 emit。 */
    rejectField: options.rejectField === true,
    otherSelection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' },
    defaultSelection: { provider: 'dsh-opencode-go', model: 'glm-5.4' },
    sessions: options.sessions ?? [session],
  }
  let onChange
  let statusListener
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
  const fetches = []
  globalThis.fetch = async (url) => {
    fetches.push(String(url))
    if (state.fetchFails === true) return { ok: false, status: 500, json: async () => ({}) }
    return {
      ok: true,
      status: 200,
      json: async () => (String(url).includes('/models') ? modelsBody : usageBody),
    }
  }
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
        // 宿主的拒绝路径：不抛错，只是不落 store、不 emit。插件用 store 是否 emit
        // 判定写入有没有生效，所以这个假实现必须同样只在成功时通知订阅者。
        if (state.rejectField === true) return () => {}
        writes.push({ key, text, tone: opts?.tone, detail: opts?.detail })
        statusListener?.()
        return () => {}
      },
      subscribe(listener) {
        statusListener = listener
        return () => { statusListener = undefined }
      },
    },
    sessionProjections: {
      getProjections(sessionArg) {
        if (sessionArg?.id === 'root-9' || state.noProjection === true) return { values: {} }
        const value = sessionArg?.id === 'root-2' ? state.otherSelection : (state.projectionSelection ?? state.selection)
        return { values: { modelSelection: { next: value, lastUsed: value } } }
      },
      // 0.3.0-rc.2 起 snapshot 已弃用并转调 getProjections；调用它说明代码没迁完。
      snapshot() {
        throw new Error('sessionProjections.snapshot 已弃用，应改用 getProjections')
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
      // 新版 onChanged 回调多传 value 与 seq；插件只取前两项，多传应仍兼容。
      onChange?.(session, 'modelSelection', { next: value, lastUsed: value }, 7)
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
    fetchCount: (needle) => fetches.filter((url) => url.includes(needle)).length,
    live: () => writes.filter((write) => write.text !== undefined),
  }
}

test('启动即显示，不必等第一条消息', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  assert.deepEqual(harness.live().map((write) => [write.key, write.text]), [['opencode-usage', '42%|13%|3%']])
  harness.release()
})

test('还没有会话时不猜模型，一步都不显示', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ sessions: [] })
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('有峰谷倍率的模型把峰谷档拼在同一段前面', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' } })
  await flush(t)
  assert.deepEqual(harness.live().map((write) => [write.text, write.tone]), [['on|42%|13%|3%', 'error']])
  harness.release()
})

test('切到非 opencode-go 的模型时字段消失', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  harness.change({ provider: 'deepseek', model: 'deepseek-v4.1-flash' })
  await flush(t)
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('resume 到另一个会话时跟着挂载账本换', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const other = { id: 'root-2', header: {} }
  const harness = setup({ mounted: 'root-1', sessions: [{ id: 'root-1', header: {} }] })
  await flush(t)
  harness.reset()
  harness.state.sessions = [harness.state.session, other]
  harness.setMounted('root-2')
  t.mock.timers.tick(3000)
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text).slice(-1), ['on|42%|13%|3%'])
  harness.release()
})

test('会话有 Agent 却读不到模型时隐藏，不拿默认模型冒充', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  harness.change(undefined)
  await flush(t)
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('后台会话出现在名单里也不抢底栏', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
  await flush(t)
  harness.reset()
  harness.state.sessions = [harness.state.session, { id: 'root-2', header: {} }]
  t.mock.timers.tick(3000)
  t.mock.timers.tick(3000)
  await flush(t)
  assert.equal(harness.writes.length, 0)
  harness.release()
})

test('挂载切换到不在册的会话时先清空，不继续显示上一个', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  harness.setMounted('root-9')
  t.mock.timers.tick(3000)
  await flush(t)
  assert.deepEqual(harness.writes.map((write) => [write.key, write.text]), [['opencode-usage', undefined]])
  harness.release()
})

test('同时挂着多个会话时不猜屏幕上是哪个', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ recentless: true, selection: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
  harness.setMounted('root-1', 'root-2')
  t.mock.timers.tick(3000)
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('投影压过 Agent 的旧路由：切到 opencode-go 后不必等重启', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'local-gpt-2', model: 'gpt-6.2-sol' } })
  await flush(t)
  assert.equal(harness.live().length, 0)
  // 会话切到了 opencode-go：投影已记录，Agent 的 live 路由还报旧 provider。
  harness.state.projectionSelection = { provider: 'dsh-opencode-go', model: 'glm-5.4' }
  harness.state.agentSelection = { provider: 'local-gpt-2', model: 'gpt-6.2-sol' }
  t.mock.timers.tick(3000)
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text).slice(-1), ['42%|13%|3%'])
  harness.release()
})

test('切到别的 provider 再切回来，用量重新出现', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  harness.change({ provider: 'deepseek', model: 'deepseek-v4.1-flash' })
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.change({ provider: 'dsh-opencode-go', model: 'glm-5.4' })
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('投影还没有记录时用 Agent 的路由兜底', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', noProjection: true })
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('挂载账本里同一会话出现两次仍当作一个挂载', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ recentless: true })
  // model switch 会让 registry 里同一个 SessionId 出现两个 agent，账本就记两遍。
  harness.setMounted('root-1', 'root-1')
  t.mock.timers.tick(3000)
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('新会话还没有模型时不显示，不拿默认模型顶替', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  // 切到一个刚建、还没有 Agent 也没有投影的会话
  harness.state.sessions = [harness.state.session, { id: 'root-9', header: {} }]
  harness.state.agentSelection = undefined
  harness.state.projectionSelection = undefined
  harness.switchTo('root-9')
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.release()
})

test('状态没变就不重复写', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.reset()
  harness.change({ provider: 'dsh-opencode-go', model: 'glm-5.4' })
  await flush(t)
  assert.equal(harness.writes.length, 0)
  harness.release()
})

test('事件回调里不直接写底栏，由插件上下文里的落笔定时器写', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  // 事件派发跑在事件源的 activation 作用域里，那里调用宿主的 tuiStatus.setField 会被
  // 拒掉（不抛错、只留一行宿主 warn），表现就是底栏要等下一次轮询才更新。
  const harness = setup({ mounted: 'root-1', selection: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.reset()
  harness.change({ provider: 'dsh-opencode-go', model: 'glm-5.4' })
  await new Promise((resolve) => setImmediate(resolve))
  // 事件已经处理完，但还没轮到落笔：这一步必须是 0 次写入。
  assert.equal(harness.writes.length, 0)
  t.mock.timers.tick(120)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('落笔被宿主拒时不算成功，下一轮重试而不是等 60 秒轮询', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  // 事件路径之外的写入也可能被拒（例如同一进程里旧 activation 还占着这个 key）。
  // 那时不能把结果记成"屏幕上已经是它"，否则要等下一次 60 秒轮询才自愈。
  const harness = setup({ mounted: 'root-1', rejectField: true })
  await flush(t)
  assert.equal(harness.live().length, 0)
  harness.state.rejectField = false
  await flush(t)
  assert.deepEqual(harness.live().map((write) => write.text), ['42%|13%|3%'])
  harness.release()
})

test('切到 opencode-go 时立刻取一次数，不等轮询', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1', selection: { provider: 'local-gpt-2', model: 'gpt-6.2-sol' } })
  await flush(t)
  const before = harness.fetchCount('/usage')
  harness.state.projectionSelection = { provider: 'dsh-opencode-go', model: 'glm-5.4' }
  harness.state.agentSelection = { provider: 'local-gpt-2', model: 'gpt-6.2-sol' }
  t.mock.timers.tick(3000)
  await flush(t)
  assert.equal(harness.fetchCount('/usage'), before + 1)
  harness.release()
})

test('连续取数失败时每轮仍重写一次，缓存不与屏幕脱钩', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T02:00:00Z') })
  const harness = setup({ mounted: 'root-1' })
  await flush(t)
  harness.state.fetchFails = true
  t.mock.timers.tick(60000)
  await flush(t)
  harness.reset()
  // 第二次失败：快照与失败标记都没变，详情与上一次逐字相同。
  t.mock.timers.tick(60000)
  await flush(t)
  assert.equal(harness.live().length, 1)
  harness.release()
})