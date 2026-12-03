import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerBindCommand } from '../../lib/core/bindCommand.js'

/**
 * 绑定命令骨架的测试面。
 *
 * 四个包各注册一条命令，解析、面板、`default` 解绑、写后复核、结果文本都在这里。
 * 各包的 `view` / `apply` 由它们的用例覆盖，这里用假实现。
 */

const CHOICES = [
  { id: 'default', name: 'default', builtin: true, note: '当前 · 默认' },
  { id: 'p1', name: '美术', builtin: false, note: '关闭 3 项' },
  { id: 'p2', name: '开发', builtin: false, note: '' },
]

const AGENT = { session: { header: { cwd: 'C:/work' } } }

/**
 * 假 ctx。
 *
 * `get` 对未知服务抛错而不是返回 `undefined`——宿主就是这么做的，替身若返回
 * `undefined`，取不到服务的降级路径测不到。
 */
function fakeContext({ commands = true, ask } = {}) {
  const definitions = []
  const asks = []
  const service = commands ? { register(definition) { definitions.push(definition); return () => {} } } : undefined
  const listeners = new Map()
  const questions =
    ask === undefined
      ? undefined
      : {
          async ask(request) {
            asks.push(request)
            return ask(request)
          },
        }
  return {
    ctx: {
      get(name) {
      if (name === 'commands') return service
      if (name === 'userQuestions') return questions
      throw new Error(`未声明的服务：${name}`)
    },
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
      return () => {}
    },
  },
  definitions,
  asks,
  emit(event) {
    for (const listener of listeners.get(event) ?? []) listener()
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

function specOf(ctx, fake, applied, overrides = {}) {
  return {
    ctx,
    domain: 'skill',
    command: 'pack-skill',
    title: 'skill',
    description: 'Bind this workspace to a skill pack',
    hint: '[pack 名]',
    view: fake.view,
    apply: async (cwd, packId) => {
      applied.push({ cwd, packId })
      fake.state.binding = packId
      fake.state.packId = packId ?? 'default'
      return { warnings: [] }
    },
    ...overrides,
  }
}

async function runOf(definition, rawInput = '', agent = AGENT) {
  return await definition.handler({ agent, rawInput })
}

test('没有 commands 服务时返回 null，不抛', () => {
  const { ctx } = fakeContext({ commands: false })
  assert.equal(registerBindCommand(specOf(ctx, fakeView(), [])), null)
})

test('注册只带命令名与描述：菜单里不提示参数', () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), []))
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'pack-skill')
  assert.equal(definitions[0].input, undefined)
})

test('无参：候选按「当前、default、其余」交给面板，选中即绑定', async () => {
  const { ctx, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['美术'] }] }),
  })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])

  assert.equal(asks.length, 1)
  assert.deepEqual(
    asks[0].questions[0].options.map((option) => option.label),
    ['default', '开发', '美术'],
  )
  // default 固定第二；其余按名字序（开发 < 美术），所以带覆盖条数的那张在最后。
  assert.equal(asks[0].questions[0].options[0].description, '当前 · 默认')
  assert.equal(asks[0].questions[0].options[1].description, undefined)
  assert.equal(asks[0].questions[0].options[2].description, '关闭 3 项')
  assert.equal(applied.length, 1)
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: 'p1' })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /C:\/work/)
  assert.match(result.text, /美术/)
})

test('已绑定某 pack 时它排在第一', async () => {
  const { ctx, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['开发'] }] }),
  })
  registerBindCommand(specOf(ctx, fakeView({ binding: 'p2', packId: 'p2' }), []))
  await runOf(definitions[0])
  assert.deepEqual(
    asks[0].questions[0].options.map((option) => option.label),
    ['开发', 'default', '美术'],
  )
})

test('带参：直接绑定，不弹面板', async () => {
  const { ctx, definitions, asks } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0], '美术')
  assert.equal(asks.length, 0)
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: 'p1' })
  assert.equal(result.kind, 'success')
})

test('带 id 也能绑定', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  await runOf(definitions[0], 'p2')
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: 'p2' })
})

test('default：传给 apply 的是 null，解绑后返回成功文本', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView({ binding: 'p1', packId: 'p1' }), applied))
  const result = await runOf(definitions[0], 'default')
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: null })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /已解除/)
  assert.match(result.text, /default/)
})

test('未知名字：报错且不写盘', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0], '不存在')
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /没有名为/)
})

test('没有回答方：退回文本列表，不写盘', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'success')
  assert.match(result.text, /1\. default/)
  assert.match(result.text, /\/pack-skill <名字>/)
})

test('跳过（selected 为空、无 custom）按取消处理，不写盘', async () => {
  const { ctx, definitions } = fakeContext({ ask: async () => ({ answers: [{ id: 'pack', selected: [] }] }) })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /已取消/)
})

test('ASK_CANCELLED 按取消处理，不抛', async () => {
  const { ctx, definitions } = fakeContext({
    ask: async () => {
      const error = new Error('cancelled')
      error.code = 'ASK_CANCELLED'
      throw error
    },
  })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /已取消/)
})

test('NO_PROVIDER 退回文本列表', async () => {
  const { ctx, definitions } = fakeContext({
    ask: async () => {
      const error = new Error('no provider')
      error.code = 'NO_PROVIDER'
      throw error
    },
  })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'success')
  assert.match(result.text, /1\. default/)
})

test('写后复核不符：报未写入，不把失败报成成功', async () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(
    specOf(ctx, fakeView(), [], {
      apply: async () => ({ warnings: ['workspaces.json 写入失败：磁盘满'] }),
    }),
  )
  const result = await runOf(definitions[0], '美术')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /磁盘满/)
})

test('写后复核不符但没有 warning：也要报未写入', async () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), [], { apply: async () => ({ warnings: [] }) }))
  const result = await runOf(definitions[0], '美术')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /未写入/)
})

test('成功文本带上实际工作区路径', async () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), []))
  const result = await runOf(definitions[0], '美术')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /已把 C:\/work 绑定到 美术/)
})

test('工作区取 header.cwd，不读 workingDirectory 投影', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  await definitions[0].handler({
    agent: {
      session: { header: { cwd: 'C:/workspace' } },
      projections: { values: { workingDirectory: { cwd: 'C:/somewhere-else' } } },
    },
    rawInput: '美术',
  })
  assert.deepEqual(applied[0], { cwd: 'C:/workspace', packId: 'p1' })
})

test('读不到工作区：报错且不写盘', async () => {
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await definitions[0].handler({ agent: {}, rawInput: '美术' })
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /读不到会话所属工作区/)
})

test('两个 pack 同名：面板标签带 id 消歧', async () => {
  const duplicated = [
    { id: 'default', name: 'default', builtin: true, note: '' },
    { id: 'p1', name: '美术', builtin: false, note: '' },
    { id: 'p2', name: '美术', builtin: false, note: '' },
  ]
  const { ctx, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['美术 (p2)'] }] }),
  })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView({ binding: null, packId: 'default' }, duplicated), applied))
  const result = await runOf(definitions[0])
  assert.deepEqual(
    asks[0].questions[0].options.map((option) => option.label),
    ['default', '美术 (p1)', '美术 (p2)'],
  )
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: 'p2' })
  assert.equal(result.kind, 'success')
})

test('同名包用名字带参时拒绝，要求用 id', async () => {
  const duplicated = [
    { id: 'default', name: 'default', builtin: true, note: '' },
    { id: 'p1', name: '美术', builtin: false, note: '' },
    { id: 'p2', name: '美术', builtin: false, note: '' },
  ]
  const { ctx, definitions } = fakeContext()
  const applied = []
  registerBindCommand(specOf(ctx, fakeView({ binding: null, packId: 'default' }, duplicated), applied))
  const result = await runOf(definitions[0], '美术')
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /p1, p2/)
})

test('先不带 agent 提问：TUI 的回答者只认领 agentless 与自己的 agent', async () => {
  const { ctx, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['美术'] }] }),
  })
  registerBindCommand(specOf(ctx, fakeView(), []))
  await runOf(definitions[0])
  assert.equal(asks.length, 1)
  assert.equal(asks[0].agent, undefined)
})

test('agentless 无人接（NO_PROVIDER）时带上 agent 再试一次', async () => {
  let call = 0
  const { ctx, definitions, asks } = fakeContext({
    ask: async () => {
      call += 1
      if (call === 1) {
        const error = new Error('no provider')
        error.code = 'NO_PROVIDER'
        throw error
      }
      return { answers: [{ id: 'pack', selected: ['美术'] }] }
    },
  })
  const applied = []
  registerBindCommand(specOf(ctx, fakeView(), applied))
  const result = await runOf(definitions[0])
  assert.equal(asks.length, 2)
  assert.equal(asks[0].agent, undefined)
  assert.notEqual(asks[1].agent, undefined)
  assert.equal(result.kind, 'success')
  assert.deepEqual(applied[0], { cwd: 'C:/work', packId: 'p1' })
})

test('两次都无人答：超时后退回文本列表，不永远挂着', async () => {
  const { ctx, definitions } = fakeContext({
    ask: () => new Promise(() => {}),
  })
  const applied = []
  registerBindCommand(
    specOf(ctx, fakeView(), applied, { askTimeoutMs: 10 }),
  )
  const result = await runOf(definitions[0])
  assert.equal(applied.length, 0)
  assert.equal(result.kind, 'success')
  assert.match(result.text, /1\. default/)
})

test('超时会 abort 自己合成的 signal，面板随之中止', async () => {
  let seen
  const { ctx, definitions } = fakeContext({
    ask: (request) => {
      seen = request
      return new Promise(() => {})
    },
  })
  registerBindCommand(specOf(ctx, fakeView(), [], { askTimeoutMs: 10 }))
  await runOf(definitions[0])
  assert.equal(seen.signal.aborted, true)
})

test('命令描述带上当前 pack 名：换会话时重注册一次', async () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), [], { current: async () => '美术' }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(definitions.length, 2)
  assert.match(definitions[1].description, /当前：美术/)
})

test('当前 pack 名取不到时保持原描述，不重注册', async () => {
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), [], { current: async () => null }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].description, "Bind this workspace to a skill pack")
})

test('绑定成功后重新读当前 pack，描述跟着变', async () => {
  let name = '美术'
  const { ctx, definitions } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), [], { current: async () => name }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  const before = definitions.length
  name = '开发'
  await runOf(definitions.at(-1), '美术')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(definitions.length > before)
  assert.match(definitions.at(-1).description, /当前：开发/)
})

test('agent/created 之后也刷新描述', async () => {
  let name = '美术'
  const { ctx, definitions, emit } = fakeContext()
  registerBindCommand(specOf(ctx, fakeView(), [], { current: async () => name }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  name = '开发'
  emit('agent/created')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.match(definitions.at(-1).description, /当前：开发/)
})

test('外部改动（面板保存）也刷新描述', async () => {
  let name = '美术'
  let notify = () => {}
  const { ctx, definitions } = fakeContext()
  registerBindCommand(
    specOf(ctx, fakeView(), [], {
      current: async () => name,
      watch: (n) => {
        notify = n
        return () => {}
      },
    }),
  )
  await new Promise((resolve) => setTimeout(resolve, 20))
  name = '开发'
  notify()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.match(definitions.at(-1).description, /当前：开发/)
})

test('释放命令时退订文件监听', async () => {
  let stopped = false
  const { ctx } = fakeContext()
  const dispose = registerBindCommand(specOf(ctx, fakeView(), [], { watch: () => () => { stopped = true } }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  dispose()
  assert.equal(stopped, true)
})
