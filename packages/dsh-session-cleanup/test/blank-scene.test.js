import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBlankScene } from '../lib/session/blank-scene.js'

/**
 * 假 React + 假 ui 的冒烟。
 *
 * 它只证明两件事：组件函数在「加载中」与「有数据」两种输入下都能跑完不抛，
 * 以及输出树里出现该出现的文案。**它不证明渲染正确**——真实 reconciler、
 * 布局、焦点行为都测不到，那些靠 TUI 手测。写成这样是因为 scene 里一个
 * 未定义变量就能让整屏白掉，而 `node --check` 抓不到。
 */
const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1000

function makeReact() {
  const slots = []
  let cursor = 0
  let effects = []
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false) }
    },
    useState(initial) {
      const index = cursor
      cursor += 1
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      const set = (next) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }
      return [slots[index], set]
    },
    useEffect(effect) { effects.push(effect) },
  }
  return {
    React,
    begin: () => { cursor = 0; effects = [] },
    runEffects: () => { const pending = effects; effects = []; for (const effect of pending) effect() },
  }
}

const ui = {
  Box: 'Box',
  Text: 'Text',
  useInput: () => { /* 由需要按键的测试自己接管 */ },
  useTerminalSize: () => ({ columns: 100, rows: 40 }),
}

/** 每个测试一份：`useInput` 把 handler 存下来，测试可以直接喂按键。 */
function makeUi() {
  const captured = { handler: undefined }
  return {
    captured,
    ui: {
      Box: 'Box',
      Text: 'Text',
      useInput: (handler) => { captured.handler = handler },
      useTerminalSize: () => ({ columns: 100, rows: 40 }),
    },
  }
}

const flush = () => new Promise((resolve) => { setImmediate(resolve) })

function collectText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string') { out.push(node); return out }
  if (Array.isArray(node)) { for (const child of node) collectText(child, out); return out }
  if (typeof node === 'object') {
    for (const child of node.children ?? []) collectText(child, out)
  }
  return out
}

function blankSession(id, cwd, ageMs) {
  return { id, cwd, hasPrompt: false, updatedAt: NOW - ageMs, bytes: 700, kind: { kind: 'root' } }
}

function makeRuntime(overrides = {}) {
  return {
    langOf: () => 'en',
    deleteSession: () => async () => ({ deleted: true }),
    runningOf: () => false,
    readOccupied: () => new Map(),
    notify: () => {},
    now: () => NOW,
    blankDays: () => 7,
    ...overrides,
  }
}

function render(component, props) {
  return component(props)
}

test('加载中：没有数据时渲染「正在读取」而不是崩', () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime())
  scene.begin()
  const tree = render(component, {
    React: scene.React,
    ui,
    channel: { sessionId: 'me', cachedSessions: () => undefined, listSessions: async () => [] },
    close: () => {},
  })
  assert.equal(tree.type, 'Box')
  assert.match(collectText(tree).join(' '), /Clean blank sessions/u)
})

test('有数据：按工作区汇总，行里带数量与体积', () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime())
  const sessions = [
    blankSession('a1', 'D:\\Projects\\alpha', 9 * DAY),
    blankSession('a2', 'D:\\Projects\\alpha', 8 * DAY),
    blankSession('b1', 'D:\\Work\\beta', 10 * DAY),
    { id: 'real', cwd: 'D:\\Projects\\alpha', hasPrompt: true, updatedAt: NOW - 30 * DAY },
    blankSession('young', 'D:\\Projects\\alpha', DAY),
  ]
  const props = {
    React: scene.React,
    ui,
    channel: { sessionId: 'me', cwd: '', cachedSessions: () => sessions },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  scene.begin()
  const tree = render(component, props)
  const text = collectText(tree).join(' | ')
  assert.match(text, /Projects\\alpha/u)
  assert.match(text, /2 workspaces/u)
  assert.match(text, /Work\\beta/u)
  // 有 prompt 的不出现，未满 7 天的只在底部计数。
  assert.match(text, /1 more blank session/u)
})

test('后端缺失时不崩，顶栏写 backend unavailable', () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime({ deleteSession: () => undefined }))
  const props = {
    React: scene.React,
    ui,
    channel: { sessionId: 'me', cwd: '', cachedSessions: () => [blankSession('a1', 'D:\\x', 8 * DAY)] },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.match(text, /unavailable/u)
})

test('宿主没提供投影扫描时，孤儿那一行整行不出现（不是显示 0 条）', async () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime())
  const { ui: uiStub } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => [blankSession('a1', 'D:\\x', 8 * DAY)] },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.doesNotMatch(text, /Unused cache/u)
})

test('孤儿为 0 条时按 O 不进「已选」状态', async () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime({
    projectionRows: () => [],
    projectionRemove: () => async () => {},
  }))
  const { ui: uiStub, captured } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => [blankSession('a1', 'D:\\x', 8 * DAY)] },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()
  captured.handler('o', {})
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.match(text, /no unused cache/u)
  // 未选中时孤儿行是「  O」，选中会变成「✓ O」。
  assert.doesNotMatch(text, /\u2713 O/u)
})

test('孤儿删除失败时记进失败清单，不谎报成功', async () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime({
    projectionRows: () => [{ key: 'gone-1', bytes: 100 }],
    projectionRemove: () => async () => { throw new Error('disk is angry') },
  }))
  const { ui: uiStub, captured } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => [] },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()
  // 数据到位后再渲染一次：`useInput` 捕获的 handler 是渲染时的闭包，
  // 拿旧的 handler 按键会读不到刚算出来的孤儿行。
  scene.begin()
  render(component, props)
  captured.handler('o', {})
  scene.begin()
  render(component, props)
  captured.handler('d', { ctrl: true })
  scene.begin()
  render(component, props)
  captured.handler('d', { ctrl: true })
  await flush()
  await flush()
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.match(text, /could not be deleted/u)
  assert.match(text, /disk is angry/u)
  assert.doesNotMatch(text, /cleaned 1 orphan/u)
})

test('一个空会话都没有时给出空态文案', () => {
  const scene = makeReact()
  const component = createBlankScene(makeRuntime())
  const props = {
    React: scene.React,
    ui,
    channel: { sessionId: 'me', cwd: '', cachedSessions: () => [{ id: 'real', cwd: 'D:\\x', hasPrompt: true, updatedAt: NOW }] },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.match(text, /No blank session untouched for more than 7 days/u)
})

test('两段 Ctrl+D 之后真的调用删除，删完留屏写结果', async () => {
  const scene = makeReact()
  const deleted = []
  const component = createBlankScene(makeRuntime({
    deleteSession: () => async (id) => { deleted.push(id); return { deleted: true } },
  }))
  const sessions = [blankSession('a1', 'D:\\x', 8 * DAY), blankSession('a2', 'D:\\x', 9 * DAY)]
  const { ui: uiStub, captured } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => sessions },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()
  scene.begin()
  render(component, props)

  captured.handler('d', { ctrl: true })
  scene.begin()
  const armedText = collectText(render(component, props)).join(' | ')
  assert.match(armedText, /Delete 2 blank sessions/u)

  captured.handler('d', { ctrl: true })
  await flush()
  await flush()
  assert.deepEqual(deleted.sort(), ['a1', 'a2'])

  scene.begin()
  const doneText = collectText(render(component, props)).join(' | ')
  assert.match(doneText, /Deleted 2 blank sessions/u)
})

test('执行前复查：期间刚有人发言的会话被跳过，不删', async () => {  const scene = makeReact()
  const deleted = []
  let listed = [blankSession('a1', 'D:\\x', 8 * DAY)]
  const component = createBlankScene(makeRuntime({
    deleteSession: () => async (id) => { deleted.push(id); return { deleted: true } },
  }))
  const { ui: uiStub, captured } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => listed },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()
  scene.begin()
  render(component, props)

  // 待删态挂着的时候，用户往那个会话里发了消息。
  listed = [{ ...blankSession('a1', 'D:\\x', 8 * DAY), hasPrompt: true }]
  captured.handler('d', { ctrl: true })
  scene.begin()
  render(component, props)
  captured.handler('d', { ctrl: true })
  await flush()
  await flush()

  assert.deepEqual(deleted, [], '已经不算空会话的不能被删')
  scene.begin()
  const text = collectText(render(component, props)).join(' | ')
  assert.match(text, /now has a conversation, skipped/u)
})

test('孤儿投影：默认不选，按 O 才纳入，删的是没有会话对应的那一行', async () => {
  const scene = makeReact()
  const removedProjections = []
  const deleted = []
  const component = createBlankScene(makeRuntime({
    deleteSession: () => async (id) => { deleted.push(id); return { deleted: true } },
    projectionRows: () => [
      { key: 'gone-1', bytes: 2048 },
      { key: 'live-1', bytes: 10 },
    ],
    projectionRemove: () => async (key) => { removedProjections.push(key) },
  }))
  // live-1 是有 prompt 的会话，所以它的投影行不是孤儿。
  const sessions = [{ id: 'live-1', cwd: 'D:\\x', hasPrompt: true, updatedAt: NOW - DAY }]
  const { ui: uiStub, captured } = makeUi()
  const props = {
    React: scene.React,
    ui: uiStub,
    channel: { sessionId: 'me', cwd: '', listSessions: async () => sessions },
    close: () => {},
  }
  scene.begin()
  render(component, props)
  scene.runEffects()
  await flush()

  scene.begin()
  const before = collectText(render(component, props)).join(' | ')
  assert.match(before, /Unused cache/u)
  assert.match(before, /1 rows/u)
  assert.doesNotMatch(before, /selected/u)

  // 默认不选：直接 Ctrl+D 不会有待删态（没有空会话也没有孤儿）。
  captured.handler('d', { ctrl: true })
  scene.begin()
  assert.doesNotMatch(collectText(render(component, props)).join(' | '), /Ctrl\+D again/u)

  captured.handler('o', {})
  scene.begin()
  assert.match(collectText(render(component, props)).join(' | '), /selected/u)

  captured.handler('d', { ctrl: true })
  scene.begin()
  assert.match(collectText(render(component, props)).join(' | '), /plus 1 unused cache rows/u)

  captured.handler('d', { ctrl: true })
  await flush()
  await flush()
  assert.deepEqual(removedProjections, ['gone-1'])
  assert.deepEqual(deleted, [], '孤儿清理不碰会话')
  scene.begin()
  assert.match(collectText(render(component, props)).join(' | '), /cleaned 1 unused cache rows/u)
})
