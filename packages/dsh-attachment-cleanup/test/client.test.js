import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeReact, walk } from '../../../scripts/test-helpers/panel.mjs'

/**
 * 客户端提醒卡片的测试面。
 *
 * 直接 `import` 产物不行：`client.js` 的第一行就是 `window.__ModuleLoader__.load(...)`，
 * 它要的是一个能捕获模块定义的宿主。这里造一个只有加载器的 `window`，再自己从
 * `factory` 里装配——不引 jsdom，也不假装有一个 DOM。
 *
 * 测的是四件会被「看起来合理」的改动静默破坏的事：
 * 1. 槽位契约：挂载点、id、order，以及**组件标识稳定**（内联箭头会让 React 整棵重挂）；
 * 2. `apply` 在服务取不到时只降级、不外抛——它抛错会让整个桌面端起不来；
 * 3. 四条静默路径（网络失败 / `ok: false` / `remind: false` / 卸载）都不显示、不抛错；
 * 4. 请求形状：POST 到那一条路由、体是空对象、一次挂载只发一次。
 */
const captured = []
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      captured.push(definition)
    },
  },
}

await import(new URL('../client/client.js', import.meta.url).href)

/**
 * 装配 factory。React 用共享脚手架里的假实现——它会把 `h(...)` 变成可遍历的普通对象，
 * `runEffects` 打开后 `useEffect` 的回调**真的跑一次**：请求路径不跑就测不到。
 */
function instantiate(options = {}) {
  if (captured.length !== 1) throw new Error('client.js 必须通过 __ModuleLoader__.load 注册一次')
  const entry = captured[0]
  if (typeof entry.factory !== 'function') throw new Error('client.js 缺少 factory')
  const react = makeReact(options.initialStates ?? [], { runEffects: options.runEffects === true })
  return entry.factory((name) => {
    if (name === 'react') return react
    throw new Error('factory 请求了未提供的模块：' + String(name))
  })
}

/** 一次挂载：effect 会真的发请求，所以每次都要给它一个自己的 `fetch`。 */
const mod = instantiate({ runEffects: true })

/** 假宿主：`get` 是**抛错版**——宿主对取不到的已声明服务抛错，不是返回 undefined。 */
function fakeCtx(overrides = {}) {
  const seen = []
  const ctx = {
    get() {
      throw new Error('service unavailable')
    },
    slots: {
      inject(_name, callback) {
        callback()
        return () => undefined
      },
      register(spec, component) {
        seen.push({ spec, component })
        return () => undefined
      },
    },
    ...overrides,
  }
  return { ctx, seen }
}

/** 收集 `console.error`：降级路径必须只留一行日志，不往宿主抛。 */
function captureConsoleError(run) {
  const lines = []
  const original = console.error
  console.error = (...args) => lines.push(args.map((part) => String(part)).join(' '))
  try {
    run()
  } finally {
    console.error = original
  }
  return lines
}

/** 把「服务端怎么回」包成一个 `fetch` 桩，并记下每次调用。 */
function stubFetch(reply) {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = (url, init) => {
    calls.push({ url: String(url), init })
    if (typeof reply === 'function') return reply()
    return Promise.resolve({ status: 200, json: () => Promise.resolve(reply) })
  }
  return {
    calls,
    restore() {
      globalThis.fetch = original
    },
  }
}

/** 让 `post` 里的 `await fetch` + `await response.json()` 走完。 */
function settle() {
  return new Promise((resolve) => setImmediate(resolve))
}

/** 挂载一次卡片，等它的请求落地，返回渲染树与请求记录。 */
async function mount(reply) {
  const stub = stubFetch(reply)
  let tree = null
  try {
    tree = mod.__internals.ReminderToast({})
    await settle()
  } finally {
    stub.restore()
  }
  return { tree, calls: stub.calls }
}

const REMINDER_VALUE = {
  remind: true,
  days: 45,
  cleanDays: 30,
  remindEnabled: true,
  lastCleanupAt: '2026-10-24',
  text: '附件清理：已 45 天未清理（阈值 30 天）',
}

test('client.js 通过宿主的加载器注册一次，factory 交出 apply 与 inject', () => {
  assert.equal(captured.length, 1)
  assert.equal(captured[0].id, '@dreanzy/dsh-attachment-cleanup')
  assert.equal(typeof captured[0].factory, 'function')
  assert.equal(typeof mod.apply, 'function')
  // 只声明真正要用的客户端服务：`slots` 来自 dsh-client-ui-layout。
  assert.deepEqual(mod.inject, ['slots'])
})

test('apply 注册 shell.overlay，两次 apply 拿到同一个组件引用', () => {
  const first = fakeCtx()
  const second = fakeCtx()
  mod.apply(first.ctx)
  mod.apply(second.ctx)

  assert.equal(first.seen.length, 1)
  assert.equal(second.seen.length, 1)
  assert.equal(first.seen[0].spec.name, 'shell.overlay')
  assert.equal(first.seen[0].spec.id, 'attachment-cleanup-reminder')
  assert.equal(first.seen[0].spec.order, 60)
  assert.equal(typeof first.seen[0].component, 'function')
  // 组件必须是稳定标识符：内联箭头每次 apply 都是新类型，React 会整棵卸载重挂。
  assert.equal(first.seen[0].component, second.seen[0].component, '两次 apply 的组件引用必须相同')
  assert.equal(first.seen[0].component, mod.__internals.ReminderToast)
})

test('宿主取不到 slots 时静默跳过，不抛错', () => {
  // `get` 抛错版：宿主对取不到的已声明服务会抛，不是返回 undefined。
  assert.doesNotThrow(() => mod.apply({ get: () => { throw new Error('service unavailable') } }))
  assert.doesNotThrow(() => mod.apply({ slots: {}, get: () => undefined }))
  assert.doesNotThrow(() => mod.apply({ slots: null, get: () => undefined }))
})

test('槽位注册失败只 console.error，绝不外抛', () => {
  const lines = captureConsoleError(() => {
    assert.doesNotThrow(() =>
      mod.apply({
        get: () => undefined,
        slots: {
          inject() {
            throw new Error('slot "shell.overlay" is not declared')
          },
          register() {
            return () => undefined
          },
        },
      }),
    )
    // register 抛错发生在 inject 的回调里，apply 的 try 已经不在栈上。
    assert.doesNotThrow(() =>
      mod.apply({
        get: () => undefined,
        slots: {
          inject(_name, callback) {
            callback()
            return () => undefined
          },
          register() {
            throw new Error('id already taken')
          },
        },
      }),
    )
  })
  assert.equal(lines.length, 2, lines.join(' | '))
  for (const line of lines) assert.match(line, /^\[attachment-cleanup\] /)
})

test('请求形状：POST 那一条路由，体是空对象，一次挂载只发一次', async () => {
  const { calls } = await mount({ ok: true, value: REMINDER_VALUE })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/attachment-cleanup/reminder')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.body, '{}')
})

test('remind 为 true 时卡片显示主文案与 /attachment-cleanup 副文案，两个关闭入口都能关', () => {
  const reminder = mod.__internals.reminderOf(REMINDER_VALUE)
  assert.deepEqual(reminder, { text: REMINDER_VALUE.text })

  let dismissed = 0
  const tree = mod.__internals.ReminderCard({ text: reminder.text, onDismiss: () => { dismissed += 1 } })
  assert.notEqual(tree, null)

  const texts = []
  const buttons = []
  let sheets = ''
  walk(tree, (node) => {
    if (typeof node.props.children === 'string') texts.push(node.props.children)
    if (node.type === 'button') buttons.push(node)
    if (node.type === 'style') sheets = String(node.props.children)
  })
  assert.ok(texts.includes(REMINDER_VALUE.text), '主文案必须是服务端给的那一句：' + texts.join(' | '))
  assert.ok(texts.includes('输入 /attachment-cleanup 查看'), '副文案要提示 /attachment-cleanup')
  assert.ok(texts.includes('知道了'))

  const close = buttons.find((node) => node.props['aria-label'] === '关闭提醒')
  assert.ok(close, '角上的关闭按钮不见了')
  const know = buttons.find((node) => node.props.children === '知道了')
  assert.ok(know, '「知道了」不是按钮')
  close.props.onClick()
  know.props.onClick()
  assert.equal(dismissed, 2)

  // 样式键解析不到时 React 什么都不报，卡片只是「没样子」——ui-baseline 红线 15 那个坑。
  assert.equal(tree.props.style.position, 'fixed')
  assert.equal(tree.props.style.maxWidth, '360px')
  assert.equal(tree.props.style.zIndex, 9999)
  // 红线 13：样式表要在本挂载点自己注入一次，否则按钮落回浏览器默认样式。
  // 类名也得与共享层的前缀对得上，否则类选择器一条都不命中。
  assert.equal(close.props.className, 'dsh-attachment-cleanup-chip')
  assert.match(sheets, /\.dsh-attachment-cleanup-chip\b/u)
  assert.match(sheets, /\.dsh-attachment-cleanup-btn\b/u)
})

test('remind 不为 true、文案为空、值不是对象时都不提醒', () => {
  const reminderOf = mod.__internals.reminderOf
  assert.equal(reminderOf({ ...REMINDER_VALUE, remind: false }), null, 'remind 必须严格为 true')
  assert.equal(reminderOf({ remind: true }), null, '没有文案就不画空卡片')
  assert.equal(reminderOf({ remind: true, text: '   ' }), null)
  assert.equal(reminderOf(null), null)
  assert.equal(reminderOf(undefined), null)
})

test('fetch 失败：不显示、不抛错', async () => {
  const { tree, calls } = await mount(() => Promise.reject(new Error('offline')))
  assert.equal(calls.length, 1)
  assert.equal(tree, null)
})

test('ok: false 信封：不显示、不抛错', async () => {
  const { tree } = await mount({ ok: false, error: { code: 'internal', message: '提醒状态读取失败' } })
  assert.equal(tree, null)
})

test('remind 为 false：不显示、不抛错', async () => {
  const { tree } = await mount({ ok: true, value: { ...REMINDER_VALUE, remind: false } })
  assert.equal(tree, null)
})

test('响应不是合法 JSON：不显示、不抛错', async () => {
  const stub = stubFetch(() =>
    Promise.resolve({
      status: 200,
      json: () => Promise.reject(new Error('Unexpected token < in JSON')),
    }),
  )
  try {
    assert.doesNotThrow(() => mod.__internals.ReminderToast({}))
    await settle()
  } finally {
    stub.restore()
  }
})
