import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOnDemandTools, releaseAgent } from '../../../lib/domains/mcp/tools.js'
import { parseToolFilter } from '../../../lib/domains/mcp/filter.js'

const defineTool = (options) => options

function fakePool() {
  const state = { acquired: [], released: [], handle: null }
  const pool = {
    async acquire(key, spec) {
      state.acquired.push({ key, spec })
      const handle = {
        key,
        connection: { key, alive: () => true, generation: () => 1, listTools: async () => [], callTool: async () => ({}), close: async () => {} },
        tools: [
          { name: 'read_file', description: '', inputSchema: {} },
          { name: 'delete_file', description: '', inputSchema: {} },
        ],
      }
      state.handle = handle
      return handle
    },
    release(handle) { state.released.push(handle.key) },
    size: () => 0,
    keys: () => [],
    closeAll: async () => {},
  }
  return { pool, state }
}

function fakeTools(failOn = null) {
  const registered = []
  const disposed = []
  return {
    registered,
    disposed,
    register(definition) {
      if (failOn !== null && definition.__spec?.rawName === failOn) throw new Error('register rejected')
      registered.push(definition)
      return () => { disposed.push(definition.name) }
    },
  }
}

function fakeAgent(tools) {
  return { id: 'agent-1', ctx: { get: (key) => (key === 'tools' ? tools : undefined) } }
}

const factory = (_ctx, spec) => ({ name: spec.name, rawName: spec.rawName, call: spec.call, __spec: spec })

const target = (overrides = {}) => ({
  rowKey: 'global:srv',
  serverName: 'srv',
  spec: { transport: 'stdio', serverName: 'srv', command: 'node' },
  filter: parseToolFilter([]),
  mode: 'dynamic',
  ...overrides,
})

function build({ tools = fakeTools(), poolState = fakePool(), resolveTarget = () => target(), resolveFactory = async () => factory } = {}) {
  const { load, unload } = createOnDemandTools({
    defineTool,
    pool: poolState.pool,
    resolveTarget,
    resolveFactory,
    logger: { warn() {} },
  })
  return { load, unload, tools, poolState }
}

test('连接失败时补上 server 名与下一步', async () => {
  const pool = {
    async acquire() {
      const error = new TypeError('fetch failed')
      error.cause = { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:8080' }
      throw error
    },
    release() {},
    size: () => 0,
    keys: () => [],
    closeAll: async () => {},
  }
  const { load } = createOnDemandTools({
    defineTool,
    pool,
    resolveTarget: () => target(),
    resolveFactory: async () => factory,
    logger: { warn() {} },
  })
  // 原始错误是 `fetch failed`，模型看不出该做什么。必须带上 server 名、
  // 真正的原因（cause 里的 ECONNREFUSED）与下一步。
  await assert.rejects(
    () => load.execute({ server: 'srv' }, { agent: fakeAgent(fakeTools()) }),
    (error) =>
      /MCP server "srv" is unreachable/u.test(error.message) &&
      /ECONNREFUSED/u.test(error.message) &&
      /mcp_load again/u.test(error.message),
  )
})

test('未知 server 报可读错误', async () => {
  const { load } = build({ resolveTarget: () => null })
  await assert.rejects(() => load.execute({ server: 'nope' }, { agent: fakeAgent(fakeTools()) }), /unknown or disabled/u)
})

test('eager 行拒绝 mcp_load', async () => {
  const { load } = build({ resolveTarget: () => target({ mode: 'eager' }) })
  await assert.rejects(() => load.execute({ server: 'srv' }, { agent: fakeAgent(fakeTools()) }), /already available/u)
})

test('没有 agent 时报错', async () => {
  const { load } = build()
  await assert.rejects(() => load.execute({ server: 'srv' }, {}), /inside an agent session/u)
})

test('加载后按公开名注册全部可见工具', async () => {
  const ctx = build()
  const agent = fakeAgent(ctx.tools)
  const value = await ctx.load.execute({ server: 'srv' }, { agent })
  assert.deepEqual(value.loaded, ['mcp__srv__read_file', 'mcp__srv__delete_file'])
  assert.equal(value.hidden, 0)
  assert.equal(ctx.tools.registered.length, 2)
  assert.equal(ctx.poolState.state.acquired[0].key, 'global:srv')
})

test('过滤规则生效并报出隐藏数量', async () => {
  const ctx = build({ resolveTarget: () => target({ filter: parseToolFilter(['!delete_*']) }) })
  const value = await ctx.load.execute({ server: 'srv' }, { agent: fakeAgent(ctx.tools) })
  assert.deepEqual(value.loaded, ['mcp__srv__read_file'])
  assert.equal(value.hidden, 1)
})

test('注册失败整代回滚并释放连接', async () => {
  const tools = fakeTools('delete_file')
  const ctx = build({ tools })
  await assert.rejects(() => ctx.load.execute({ server: 'srv' }, { agent: fakeAgent(tools) }), /failed to register/u)
  assert.equal(tools.registered.length, 1)
  assert.deepEqual(tools.disposed, ['mcp__srv__read_file'])
  assert.deepEqual(ctx.poolState.state.released, ['global:srv'])
})

test('重复加载：不重复注册，但释放上一代连接引用', async () => {
  const ctx = build()
  const agent = fakeAgent(ctx.tools)
  await ctx.load.execute({ server: 'srv' }, { agent })
  await ctx.load.execute({ server: 'srv' }, { agent })
  assert.equal(ctx.tools.registered.length, 2)
  assert.deepEqual(ctx.tools.disposed, [])
  assert.deepEqual(ctx.poolState.state.released, ['global:srv'])
})

test('重复加载只增不减，不丢已注册工具', async () => {
  const { load, tools, poolState } = build()
  const agent = fakeAgent(tools)
  const first = await load.execute({ server: 'srv' }, { agent })
  assert.deepEqual(first.loaded, ['mcp__srv__read_file', 'mcp__srv__delete_file'])
  const second = await load.execute({ server: 'srv', query: 'read' }, { agent })
  assert.deepEqual(second.loaded, [], '已加载的工具不应重复注册')
  assert.deepEqual(tools.registered.map((item) => item.name), ['mcp__srv__read_file', 'mcp__srv__delete_file'])
  assert.deepEqual(tools.disposed, [], '重载不该撤销已注册的工具')
  const third = await load.execute({ server: 'srv', query: 'nothing-matches-this' }, { agent })
  assert.deepEqual(third.loaded, [])
  assert.deepEqual(tools.disposed, [], '无命中的查询也不该清空工具')
  assert.equal(poolState.state.released.length, 2, '每次 load 各自释放上一代的连接引用')
})

test('unload 释放并幂等', async () => {
  const ctx = build()
  const agent = fakeAgent(ctx.tools)
  await ctx.load.execute({ server: 'srv' }, { agent })
  const first = await ctx.unload.execute({ server: 'srv' }, { agent })
  assert.equal(first.released, true)
  const second = await ctx.unload.execute({ server: 'srv' }, { agent })
  assert.equal(second.released, false)
  assert.deepEqual(ctx.poolState.state.released, ['global:srv'])
})

test('releaseAgent 清空该 agent 的全部加载', async () => {
  const ctx = build()
  const agent = fakeAgent(ctx.tools)
  await ctx.load.execute({ server: 'srv' }, { agent })
  releaseAgent(agent, ctx.poolState.pool)
  assert.deepEqual(ctx.tools.disposed, ['mcp__srv__read_file', 'mcp__srv__delete_file'])
  assert.deepEqual(ctx.poolState.state.released, ['global:srv'])
})

test('适配器取不到时报错，不静默降级', async () => {
  const ctx = build({ resolveFactory: async () => { throw new Error('no adapter') } })
  await assert.rejects(() => ctx.load.execute({ server: 'srv' }, { agent: fakeAgent(ctx.tools) }), /no adapter/u)
})
test('resolveFactory 抛错时释放连接引用，不泄漏', async () => {
  const { load, poolState } = build({ resolveFactory: async () => { throw new Error('adapter gone') } })
  await assert.rejects(() => load.execute({ server: 'srv' }, { agent: fakeAgent(fakeTools()) }), /adapter gone/u)
  assert.deepEqual(poolState.state.released, ['global:srv'], '失败路径必须释放连接引用')
})

test('取不到 tools 服务时释放连接引用', async () => {
  const { load, poolState } = build()
  const agent = { id: 'agent-1', ctx: { get: () => undefined } }
  await assert.rejects(() => load.execute({ server: 'srv' }, { agent }), /no tools service/u)
  assert.deepEqual(poolState.state.released, ['global:srv'], '失败路径必须释放连接引用')
})
