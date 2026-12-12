import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerCommandTrees, registerSpaceCommand } from '../../lib/core/bindCommand.js'

/**
 * `/sp` 骨架的测试面。
 *
 * 解析、清单、`default` 解绑、域开关、写后复核与补全树都在这里；各域的
 * `view` / `apply` 由它们的用例覆盖，这里用假实现。
 */

const CHOICES = [
  { id: 'default', name: 'default', builtin: true, summary: '' },
  { id: 'p1', name: '美术', builtin: false, summary: '关闭 a、b 等 3 项' },
  { id: 'p2', name: '开发', builtin: false, summary: '' },
]

const AGENT = { session: { header: { cwd: 'C:/work' } } }

/**
 * 假 ctx。
 *
 * `get` 对未知服务抛错而不是返回 `undefined`——宿主就是这么做的，替身若返回
 * `undefined`，取不到服务的降级路径测不到。
 */
function fakeContext({ commands = true, trees = false, domains = [], byId = new Map() } = {}) {
  const definitions = []
  const providers = []
  const listeners = new Map()
  const service = commands ? { register(definition) { definitions.push(definition); return () => {} } } : undefined
  return {
    ctx: {
      get(name) {
        if (name === 'commands') return service
        if (name === 'tuiCommandTrees') {
          if (!trees) return undefined
          return {
            register(provider) {
              providers.push(provider)
              return () => {
                const at = providers.indexOf(provider)
                if (at >= 0) providers.splice(at, 1)
              }
            },
            children(path) {
              return providers.flatMap((provider) => provider.children(path))
            },
          }
        }
        if (name === 'agents') {
          return {
            list: () => (domains.length === 0 ? [] : [AGENT]),
            get: (id) => byId.get(id),
          }
        }
        throw new Error(`未声明的服务：${name}`)
      },
      on(event, listener) {
        listeners.set(event, [...(listeners.get(event) ?? []), listener])
        return () => {}
      },
      effect() {},
      inject(_names, callback) {
        callback()
      },
      logger: { warn() {} },
    },
    definitions,
    providers,
    emit(event, payload) {
      for (const listener of listeners.get(event) ?? []) listener(payload)
    },
  }
}

/**
 * 假的读侧。
 *
 * `state` 由测试直接改：`apply` 成功时改它，复核才会通过；不改就模拟「写失败了
 * 但没报错」，那正是复核要抓的情形。
 */
function fakeView(initial = { binding: null, packId: 'default' }, choices = CHOICES) {
  const state = { ...initial }
  return {
    state,
    choices,
    view: async () => ({ binding: state.binding, packId: state.packId, choices }),
  }
}

function domainOf(id, fake, applied, extra = {}) {
  return {
    id,
    view: fake.view,
    apply: async (cwd, packId) => {
      applied.push({ cwd, packId })
      fake.state.binding = packId
      fake.state.packId = packId ?? 'default'
      return { warnings: [] }
    },
    ...extra,
  }
}

function specOf(ctx, domains, overrides = {}) {
  return {
    ctx,
    command: 'sp',
    description: 'Space Pack 工作区绑定',
    hint: '<域> <pack 名>',
    domains,
    enabled: () => true,
    trees: { current: null },
    ...overrides,
  }
}

async function runOf(definition, rawInput = '', agent = AGENT) {
  return await definition.handler({ agent, rawInput })
}

const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test('没有 commands 服务时返回 null，不抛', () => {
  const { ctx } = fakeContext({ commands: false })
  assert.equal(registerSpaceCommand(specOf(ctx, [domainOf('mcp', fakeView(), [])])), null)
})

test('注册带命令名、描述与参数提示', () => {
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fakeView(), [])]))
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'sp')
  assert.deepEqual(definitions[0].input, { hint: '<域> <pack 名>' })
})

test('无参：四域现状，默认与关闭各有措辞', async () => {
  const applied = []
  const open = fakeView({ binding: null, packId: 'default' })
  const bound = fakeView({ binding: 'p1', packId: 'p1' })
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(
    specOf(ctx, [
      domainOf('mcp', bound, applied),
      domainOf('skill', open, applied),
      domainOf('model', open, applied),
      domainOf('plugin', open, applied),
    ], { enabled: (id) => id !== 'plugin' }),
  )
  const result = await runOf(definitions[0])
  assert.equal(result.kind, 'success')
  assert.match(result.text, /工作区：C:\/work/)
  assert.match(result.text, /mcp\s+美术\s+关闭 a、b 等 3 项/)
  assert.match(result.text, /skill\s+默认/)
  assert.match(result.text, /plugin\s+域已关闭/)
})

test('带域名不带走 pack：列清单，顺序是当前、default、其余', async () => {
  const applied = []
  const fake = fakeView({ binding: 'p1', packId: 'p1' })
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /1\. 美术（当前 · 关闭 a、b 等 3 项）/)
  assert.match(result.text, /2\. default（默认）/)
  assert.match(result.text, /3\. 开发/)
  assert.match(result.text, /\/sp mcp <名字>/)
})

test('带 pack 名：绑定并回读复核', async () => {
  const applied = []
  const fake = fakeView()
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp 美术')
  assert.equal(result.kind, 'success')
  assert.deepEqual(applied, [{ cwd: 'C:/work', packId: 'p1' }])
  assert.match(result.text, /已把 C:\/work 绑定到 美术（mcp）/)
})

test('default：解绑，落盘为 null', async () => {
  const applied = []
  const fake = fakeView({ binding: 'p1', packId: 'p1' })
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp default')
  assert.equal(result.kind, 'success')
  assert.deepEqual(applied, [{ cwd: 'C:/work', packId: null }])
  assert.match(result.text, /已解除 C:\/work 的 mcp 绑定/)
})

test('pack 名含空格：整串匹配', async () => {
  const applied = []
  const fake = fakeView(
    { binding: null, packId: 'default' },
    [...CHOICES, { id: 'p3', name: '我的 包', builtin: false, summary: '' }],
  )
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp 我的 包')
  assert.equal(result.kind, 'success')
  assert.deepEqual(applied, [{ cwd: 'C:/work', packId: 'p3' }])
})

test('未知域：报错并列出四个域名', async () => {
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fakeView(), []), domainOf('skill', fakeView(), [])]))
  const result = await runOf(definitions[0], 'nope')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /没有名为 \`nope\` 的域/)
  assert.match(result.text, /mcp、skill/)
})

test('域已关闭：拒绝且不写盘', async () => {
  const applied = []
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(
    specOf(ctx, [domainOf('mcp', fakeView(), applied)], { enabled: () => false }),
  )
  const result = await runOf(definitions[0], 'mcp 美术')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /mcp 域已关闭/)
  assert.equal(applied.length, 0)
})

test('未知 pack：报错且不写盘', async () => {
  const applied = []
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fakeView(), applied)]))
  const result = await runOf(definitions[0], 'mcp 不存在')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /没有名为 \`不存在\` 的 mcp pack/)
  assert.equal(applied.length, 0)
})

test('同名多 pack：提 id 消歧', async () => {
  const applied = []
  const fake = fakeView(
    { binding: null, packId: 'default' },
    [
      ...CHOICES,
      { id: 'p9', name: '美术', builtin: false, summary: '' },
    ],
  )
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp 美术')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /有多个 mcp pack 匹配/)
  assert.equal(applied.length, 0)
})

test('写后回读不一致：报错而不是假成功', async () => {
  const applied = []
  const fake = fakeView()
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(
    specOf(ctx, [domainOf('mcp', fake, applied, {
      apply: async () => ({ warnings: ['磁盘只读'] }),
    })]),
  )
  const result = await runOf(definitions[0], 'mcp 美术')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /mcp 绑定未写入：磁盘只读/)
})

test('读不到工作区：报错且不调 view', async () => {
  const { ctx, definitions } = fakeContext()
  let viewed = 0
  const fake = {
    view: async () => {
      viewed += 1
      return { binding: null, packId: 'default', choices: [] }
    },
  }
  registerSpaceCommand(specOf(ctx, [{ id: 'mcp', view: fake.view, apply: async () => ({ warnings: [] }) }]))
  const result = await runOf(definitions[0], 'mcp', {})
  assert.equal(result.kind, 'error')
  assert.match(result.text, /读不到会话所属工作区/)
  assert.equal(viewed, 0)
})

test('域成功后带 note（model 的「新会话生效」）', async () => {
  const applied = []
  const fake = fakeView()
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(
    specOf(ctx, [domainOf('model', fake, applied, { note: '当前会话的模型不变，新会话生效。' })]),
  )
  const result = await runOf(definitions[0], 'model 美术')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /新会话生效/)
})

test('补全树：没有服务时返回 null，不抛', () => {
  const { ctx } = fakeContext()
  assert.equal(registerCommandTrees(specOf(ctx, [domainOf('mcp', fakeView(), [])])), null)
})

test('补全树：第一层四个域，第二层 pack 名，第三层按前缀过滤', async () => {
  const applied = []
  const ascii = [
    { id: 'default', name: 'default', builtin: true, summary: '' },
    { id: 'p1', name: 'alpha', builtin: false, summary: '关闭 a' },
    { id: 'p2', name: 'beta', builtin: false, summary: '' },
  ]
  const fake = fakeView({ binding: 'p1', packId: 'p1' }, ascii)
  const { ctx, providers } = fakeContext({ trees: true, domains: ['mcp'] })
  const stop = registerCommandTrees(specOf(ctx, [domainOf('mcp', fake, applied)]))
  assert.notEqual(stop, null)
  await tick()

  assert.equal(providers.length, 1)
  assert.equal(providers[0].root, 'sp')
  const domains = providers[0].children(['sp'])
  assert.equal(domains.length, 1)
  assert.equal(domains[0].name, 'mcp')
  assert.match(domains[0].description, /当前：alpha/)

  const packs = providers[0].children(['sp', 'mcp'])
  assert.deepEqual(packs.map((node) => node.name), ['alpha', 'default', 'beta'])
  // 第三层必须是空：pack 名是叶子，DST 在尾随空格时会拿已选好的名字再问一次。
  assert.deepEqual(providers[0].children(['sp', 'mcp', 'beta']), [])

  stop.dispose()
  assert.equal(providers.length, 0)
})

test('补全树：域关闭时描述为「域已关闭」', async () => {
  const { ctx, providers } = fakeContext({ trees: true, domains: ['mcp'] })
  const stop = registerCommandTrees(
    specOf(ctx, [domainOf('mcp', fakeView(), [])], { enabled: () => false }),
  )
  await tick()
  const domains = providers[0].children(['sp'])
  assert.equal(domains[0].description, '域已关闭')
  stop.dispose()
})
const ALIAS_CHOICES = [
  { id: 'default', name: 'default', builtin: true, summary: '' },
  { id: 'p1', name: 'ut0|wc', builtin: false, summary: '覆盖 web' },
  { id: 'p2', name: 'agy+ds', builtin: false, summary: '' },
]

test('补全：DST 词法不接受的字符显示成 _', async () => {
  const { ctx, providers } = fakeContext({ trees: true, domains: ['mcp'] })
  const fake = fakeView({ binding: null, packId: 'default' }, ALIAS_CHOICES)
  const stop = registerCommandTrees(specOf(ctx, [domainOf('mcp', fake, [])]))
  await tick()
  const names = providers[0].children(['sp', 'mcp']).map((node) => node.name)
  assert.deepEqual(names, ['default', 'agy_ds', 'ut0_wc'])
  stop.dispose()
})

test('别名能绑定：点选插入的名字解析回原名', async () => {
  const applied = []
  const fake = fakeView({ binding: null, packId: 'default' }, ALIAS_CHOICES)
  const { ctx, definitions } = fakeContext()
  registerSpaceCommand(specOf(ctx, [domainOf('mcp', fake, applied)]))
  const result = await runOf(definitions[0], 'mcp ut0_wc')
  assert.equal(result.kind, 'success')
  assert.deepEqual(applied, [{ cwd: 'C:/work', packId: 'p1' }])
})

test('别名撞车：两条都规范化成同一名字时都不列举', async () => {
  const choices = [
    { id: 'default', name: 'default', builtin: true, summary: '' },
    { id: 'p1', name: 'a|b', builtin: false, summary: '' },
    { id: 'p2', name: 'a+b', builtin: false, summary: '' },
  ]
  const fake = fakeView({ binding: null, packId: 'default' }, choices)
  const { ctx, providers } = fakeContext({ trees: true, domains: ['mcp'] })
  const stop = registerCommandTrees(specOf(ctx, [domainOf('mcp', fake, [])]))
  await tick()
  assert.deepEqual(providers[0].children(['sp', 'mcp']).map((node) => node.name), ['default'])
  stop.dispose()
})

test('别名被别的原名占着：只列举原名，原名仍可精确绑定', async () => {
  const choices = [
    { id: 'default', name: 'default', builtin: true, summary: '' },
    { id: 'p1', name: 'a|b', builtin: false, summary: '' },
    { id: 'p2', name: 'a_b', builtin: false, summary: '' },
  ]
  const fake = fakeView({ binding: null, packId: 'default' }, choices)
  const { ctx, providers } = fakeContext({ trees: true, domains: ['mcp'] })
  const stop = registerCommandTrees(specOf(ctx, [domainOf('mcp', fake, [])]))
  await tick()
  assert.deepEqual(providers[0].children(['sp', 'mcp']).map((node) => node.name), ['default', 'a_b'])
  stop.dispose()

  const applied = []
  const box = fakeContext()
  registerSpaceCommand(specOf(box.ctx, [domainOf('mcp', fake, applied)]))
  const hit = await runOf(box.definitions[0], 'mcp a_b')
  assert.equal(hit.kind, 'success')
  assert.deepEqual(applied, [{ cwd: 'C:/work', packId: 'p2' }])
})

/**
 * 按 cwd 给出不同「当前 pack」的替身。
 *
 * 「当前值」是这次修复的主战场：读错工作区时它显示的是别人的当前值，比旧值更糟，
 * 所以断言必须落在能区分 cwd 的名字上。
 */
function cwdView() {
  return async (cwd) => ({
    binding: 'p1',
    packId: 'p1',
    choices: [
      { id: 'default', name: 'default', builtin: true, summary: '' },
      { id: 'p1', name: cwd, builtin: false, summary: '' },
    ],
  })
}

function cwdDomain(view = cwdView()) {
  return { id: 'mcp', view, apply: async () => ({ warnings: [] }) }
}

test('补全：绑定成功后立刻返回新值，不等 TTL', async () => {
  const ascii = [
    { id: 'default', name: 'default', builtin: true, summary: '' },
    { id: 'p1', name: 'alpha', builtin: false, summary: '' },
  ]
  const fake = fakeView({ binding: null, packId: 'default' }, ascii)
  const { ctx, providers, definitions } = fakeContext({ trees: true, domains: ['mcp'] })
  const trees = { current: null }
  const spec = specOf(ctx, [domainOf('mcp', fake, [])], { trees })
  trees.current = registerCommandTrees(spec)
  registerSpaceCommand(spec)
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：默认/)

  const result = await runOf(definitions[0], 'mcp alpha')
  assert.equal(result.kind, 'success')
  // 不推进时钟：只有「绑定成功即写缓存」才能在这一帧看到新值（ADR-0031）。
  assert.match(providers[0].children(['sp'])[0].description, /当前：alpha/)
})

test('补全：换工作区后未重读完的那一帧不显示旧工作区的当前值', async () => {
  const { ctx, providers, definitions } = fakeContext({ trees: true, domains: ['mcp'] })
  const trees = { current: null }
  const spec = specOf(ctx, [cwdDomain()], { trees })
  trees.current = registerCommandTrees(spec)
  registerSpaceCommand(spec)
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/work/)

  const other = { session: { header: { cwd: 'C:/other' } } }
  const pending = runOf(definitions[0], 'mcp p1', other)
  // 校准已把缓存作废、重读还没回来：宁可空，也不能把 work 的当前值顶上去。
  assert.deepEqual(providers[0].children(['sp']), [])
  await pending
})

test('补全：切会话后读新工作区（tui/session-switched）', async () => {
  const byId = new Map([['sess-b', { session: { header: { cwd: 'C:/b' } } }]])
  const { ctx, providers, emit } = fakeContext({ trees: true, domains: ['mcp'], byId })
  const trees = { current: null }
  trees.current = registerCommandTrees(specOf(ctx, [cwdDomain()], { trees }))
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/work/)

  emit('tui/session-switched', { kind: 'resume', sessionId: 'sess-b' })
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/b/)
})

/**
 * 在飞的那一轮被换工作区作废。
 *
 * `refresh` 要逐个 `await domain.view(cwd)`，期间可能又换一次工作区。没有世代号时，
 * 那一轮回来仍然执行 `cache = next`——缓存里装的是**上一个工作区**的 pack 名，而
 * `cacheCwd` 已经指向新的，补全因此显示别人的当前值，直到下一次 TTL 重读。
 * 两份快照都有这条比对（`epochs.get(key) === epoch`），补全缓存原先没有。
 */
test('补全：在飞的重读被换工作区作废，不写回旧工作区的数据', async () => {
  const byId = new Map([
    ['sess-b', { session: { header: { cwd: 'C:/b' } } }],
    ['sess-c', { session: { header: { cwd: 'C:/c' } } }],
  ])
  const { ctx, providers, emit } = fakeContext({ trees: true, domains: ['mcp'], byId })

  // b 与 c 的读取都挂起：b 用来制造「在飞」，c 用来保证后续那一轮不会把断言窗口覆盖掉。
  const gates = new Map()
  const open = (cwd) => {
    const resolve = gates.get(cwd)
    if (resolve !== undefined) resolve()
  }
  const gated = async (cwd) => {
    if (cwd === 'C:/b' || cwd === 'C:/c') await new Promise((resolve) => { gates.set(cwd, resolve) })
    return { binding: 'p1', packId: 'p1', choices: [{ id: 'p1', name: cwd, builtin: false, summary: '' }] }
  }

  const trees = { current: null }
  trees.current = registerCommandTrees(specOf(ctx, [cwdDomain(gated)], { trees }))
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /C:\/work/)

  // 切到 b：缓存作废，重读在飞（挂起）。
  emit('tui/session-switched', { kind: 'resume', sessionId: 'sess-b' })
  await tick()
  assert.equal(gates.has('C:/b'), true, 'b 那一轮应当已经开始且挂起')

  // 在飞期间再切到 c：b 那一轮回来时不许写回，否则缓存装着 b 的数据而 cacheCwd 是 c。
  emit('tui/session-switched', { kind: 'resume', sessionId: 'sess-c' })
  open('C:/b')
  for (let i = 0; i < 6; i += 1) await tick()

  // c 那一轮还挂着，所以此刻唯一的可能答案是「空」；写出 b 的数据就是回填了旧值。
  const nodes = providers[0].children(['sp'])
  const shown = nodes.length === 0 ? '' : nodes[0].description
  assert.doesNotMatch(shown, /C:\/b/, 'b 那一轮读在作废之前，不许写回：' + shown)
})

test('补全：冷启动首个会话出现后就有候选，不等第一次检索', async () => {
  // 重启顺序是「装配插件 → 恢复会话」：apply 期 list() 是空的，缓存没有主。
  const { ctx, providers, emit } = fakeContext({ trees: true, domains: [] })
  const trees = { current: null }
  trees.current = registerCommandTrees(specOf(ctx, [cwdDomain()], { trees }))
  await tick()
  assert.deepEqual(providers[0].children(['sp']), [])

  emit('agent/created', { agent: { session: { header: { cwd: 'C:/work' } } }, source: 'startup' })
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/work/)
})

test('补全：缓存已有主后，子代理创建不改工作区', async () => {
  const { ctx, providers, emit } = fakeContext({ trees: true, domains: [] })
  const trees = { current: null }
  trees.current = registerCommandTrees(specOf(ctx, [cwdDomain()], { trees }))
  await tick()

  emit('agent/created', { agent: { session: { header: { cwd: 'C:/work' } } }, source: 'startup' })
  await tick()
  emit('agent/created', { agent: { session: { header: { cwd: 'C:/sub' } } }, source: 'startup' })
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/work/)
})

test('补全：冷启动猜出来的工作区能被会话事件推翻', async () => {
  // list() 只给得出工作区 a（AGENT = C:/work），而前台其实是 C:/b。
  // 重启恢复多个会话时 `list()[0]` 不是前台，猜错的必须让位给事件。
  const { ctx, providers, emit } = fakeContext({ trees: true, domains: ['mcp'] })
  const trees = { current: null }
  trees.current = registerCommandTrees(specOf(ctx, [cwdDomain()], { trees }))
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/work/)

  emit('agent/created', { agent: { session: { header: { cwd: 'C:/b' } } }, source: 'resume' })
  await tick()
  assert.match(providers[0].children(['sp'])[0].description, /当前：C:\/b/)
})

test('没有 tuiCommandTrees 时：命令注册与执行照旧，句柄为 null', async () => {
  const fake = fakeView({ binding: null, packId: 'default' })
  const { ctx, definitions } = fakeContext({ trees: false })
  const trees = { current: null }
  const spec = specOf(ctx, [domainOf('mcp', fake, [])], { trees })
  trees.current = registerCommandTrees(spec)
  assert.equal(trees.current, null)
  registerSpaceCommand(spec)
  const result = await runOf(definitions[0])
  assert.equal(result.kind, 'success')
  assert.match(result.text, /工作区：C:\/work/)
})

test('补全：children 不在渲染热路径上写日志', () => {
  const source = readFileSync(new URL('../../src/core/bindCommand.ts', import.meta.url), 'utf8')
  const start = source.indexOf('const children = (path')
  const end = source.indexOf('try {\n    const disposeTree')
  assert.ok(start > 0 && end > start, '锚点没找到，测试要跟着实现更新')
  // `children` 每个渲染帧都会被调，同步 appendFileSync 会拖慢画面并撑大日志。
  assert.doesNotMatch(source.slice(start, end), /diagnose\(/)
})
