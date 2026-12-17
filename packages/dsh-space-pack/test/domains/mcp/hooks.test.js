import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installHooks } from '../../../lib/domains/mcp/hooks.js'
import { denyNamesFor, resourceServerArg, hasResourceProvider, isServerTool } from '../../../lib/domains/mcp/shield.js'
import { resourceServersText, RESOURCE_SERVERS_SECTION } from '../../../lib/domains/mcp/resource-section.js'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function eventContext() {
  const listeners = new Map()
  const warns = []
  return {
    warns,
    context: {
      get: () => undefined,
      on(event, listener) { listeners.set(event, listener); return () => listeners.delete(event) },
      logger: { warn: (message) => warns.push(message) },
    },
    emit(event, payload) { return listeners.get(event)?.(payload) },
  }
}

function fakeAgent(id, cwd, inherited) {
  const made = { sections: [], restricts: [], guards: [], disposed: { section: 0, restrict: 0, guard: 0 } }
  const prompt = {
    getSectionOrder: () => 3200,
    section: (spec) => { made.sections.push(spec); return () => { made.disposed.section += 1; spec.__disposed = true } },
  }
  const tools = {
    // 模拟宿主：带 scope 的 getAll 只在所选根里列条目，不带 scope 才列继承层全部。
    getAll: (scope) => (scope === undefined ? inherited.map((name) => ({ name })) : []),
    restrict: (filter) => { made.restricts.push([...filter.deny]); return () => { made.disposed.restrict += 1 } },
    guard: (fn) => { made.guards.push(fn); return () => { made.disposed.guard += 1 } },
  }
  return {
    made,
    agent: { id, session: { header: { cwd } }, ctx: { get: (key) => (key === 'systemPrompt' ? prompt : key === 'tools' ? tools : undefined) } },
  }
}

const MIXED = {
  servers: [
    { serverName: 's1', open: false, resourceVisible: true },
    { serverName: 's2', open: true, resourceVisible: true },
    { serverName: 's3', open: true, resourceVisible: false },
  ],
}

test('shield 纯规则：deny 只取继承工具里真实存在的被禁服务器工具', () => {
  const disabled = new Set(['s1'])
  assert.equal(isServerTool('mcp__s1__load_tools', disabled), true)
  assert.equal(isServerTool('mcp__s10__x', disabled), false)
  assert.deepEqual(
    denyNamesFor(['mcp__s1__load_tools', 'mcp__s1__search', 'mcp__s2__search', 'list_mcp_resources'], disabled, 1),
    ['mcp__s1__load_tools', 'mcp__s1__search'],
  )
  assert.deepEqual(
    denyNamesFor(['mcp__s1__search', 'list_mcp_resources', 'read_mcp_resource'], disabled, 0),
    ['list_mcp_resources', 'mcp__s1__search', 'read_mcp_resource'],
  )
  assert.equal(resourceServerArg({ server: 's1' }), 's1')
  assert.equal(resourceServerArg(null), null)
  assert.equal(hasResourceProvider({ state: 'connected' }), true)
  assert.equal(hasResourceProvider({ state: 'waiting-authorization' }), true)
  assert.equal(hasResourceProvider({ state: 'disabled' }), false)
  assert.equal(hasResourceProvider({ state: 'failed', reason: 'load' }), false)
  assert.equal(hasResourceProvider({ state: 'failed', reason: 'cleanup' }), false)
  assert.equal(hasResourceProvider(null), false, '停用/未启动行没有 status，不算资源 provider')
  assert.equal(hasResourceProvider(undefined), false)
})

test('资源名册段文本与官方格式一致；空集不输出', () => {
  assert.equal(resourceServersText([]), '')
  assert.equal(
    resourceServersText(['b', 'a']),
    '## MCP resource servers\n\nUse list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names as the server argument: ["a","b"].',
  )
  assert.equal(RESOURCE_SERVERS_SECTION, 'mcp-resource-servers')
})

test('agent/created：按工作区策略遮继承工具、装执行守卫、回写资源名册段', async () => {
  const evented = eventContext()
  const inherited = ['mcp__s1__load_tools', 'mcp__s1__search', 'mcp__s2__search', 'list_mcp_resources', 'read_mcp_resource', 'unrelated']
  const hooks = installHooks({ context: evented.context, resolve: async () => MIXED })
  const { agent, made } = fakeAgent('a1', 'D:/proj', inherited)
  await evented.emit('agent/created', { agent })
  assert.deepEqual(made.restricts, [['mcp__s1__load_tools', 'mcp__s1__search']])
  // 资源名册一段 + 每个被禁服务器一段空说明（顶掉官方 mcp:<server> 的 server instructions）
  assert.deepEqual(made.sections.map((item) => item.name).sort(), ['mcp-resource-servers', 'mcp:s1'])
  const section = made.sections.find((item) => item.name === 'mcp-resource-servers')
  assert.equal(section.name, 'mcp-resource-servers')
  assert.equal(section.order, 3200)
  assert.match(section.text(), /\["s2"\]/)
  assert.ok(!section.text().includes('s1'))
  assert.ok(!section.text().includes('s3'), '没有资源 provider 的服务器不进名册')
  const shadow = made.sections.find((item) => item.name === 'mcp:s1')
  assert.equal(shadow.order, 3200)
  assert.equal(shadow.interpolate, false)
  assert.equal(shadow.text(), '', '被禁服务器的官方说明段被同名空段顶掉')
  assert.equal(made.sections.some((item) => item.name === 'mcp:s2'), false, '启用的服务器不覆盖官方说明')
  assert.equal(made.guards.length, 1)
  const guard = made.guards[0]
  assert.match(guard({ name: 'mcp__s1__search', arguments: {} }), /s1/)
  assert.equal(guard({ name: 'mcp__s2__search', arguments: {} }), undefined)
  assert.match(guard({ name: 'read_mcp_resource', arguments: { server: 's1', uri: 'file:///x' } }), /s1/)
  assert.equal(guard({ name: 'read_mcp_resource', arguments: { server: 's2', uri: 'file:///x' } }), undefined)
  assert.equal(guard({ name: 'list_mcp_resources', arguments: { server: 's2' } }), undefined)
  assert.equal(guard({ name: 'unrelated', arguments: {} }), undefined)
  const stats = hooks.stats().agents
  assert.deepEqual(stats[0].disabled, ['s1'])
  assert.deepEqual(stats[0].visibleResources, ['s2'])
  assert.equal(stats[0].guardInstalled, true)
  assert.equal(stats[0].deny, 2)
  assert.deepEqual(stats[0].shadowedInstructions, ['s1'])
  hooks.dispose()
  assert.deepEqual(made.disposed, { section: 2, restrict: 1, guard: 1 })
})

test('重复 created 同计划不重装', async () => {
  const evented = eventContext()
  const hooks = installHooks({ context: evented.context, resolve: async () => MIXED })
  const { agent, made } = fakeAgent('a1', 'D:/proj', ['mcp__s1__search'])
  await evented.emit('agent/created', { agent })
  await evented.emit('agent/created', { agent })
  assert.equal(made.sections.length, 2)
  assert.equal(made.restricts.length, 1)
  assert.equal(made.guards.length, 1)
  hooks.dispose()
})

test('工作区策略改为启用后重算：释放空说明段与掩码，让官方说明重新可见', async () => {
  const evented = eventContext()
  let resolved = MIXED
  const hooks = installHooks({ context: evented.context, resolve: async () => resolved })
  const { agent, made } = fakeAgent('a1', 'D:/proj', ['mcp__s1__search'])
  await evented.emit('agent/created', { agent })
  assert.equal(made.sections.some((item) => item.name === 'mcp:s1'), true)
  const shadow = made.sections.find((item) => item.name === 'mcp:s1')
  resolved = { servers: [{ serverName: 's1', open: true, resourceVisible: true }] }
  await evented.emit('agent/created', { agent })
  assert.equal(shadow.__disposed, true)
  assert.equal(made.sections.some((item) => item.name === 'mcp:s1' && item.__disposed === undefined), false)
  assert.equal(made.sections.at(-1).name, 'mcp-resource-servers')
  assert.match(made.sections.at(-1).text(), /\["s1"\]/)
  assert.deepEqual(hooks.stats().agents[0].disabled, [])
  assert.deepEqual(hooks.stats().agents[0].shadowedInstructions, [])
  hooks.dispose()
})

test('工具表晚到：tools/change 后补上 restrict deny；结论不变不重装', async () => {
  const evented = eventContext()
  const inherited = []
  const hooks = installHooks({ context: evented.context, resolve: async () => MIXED })
  const { agent, made } = fakeAgent('a1', 'D:/proj', inherited)
  await evented.emit('agent/created', { agent })
  assert.deepEqual(made.restricts, [], '工具表为空时不施加空掩码')
  inherited.push('mcp__s1__load_tools')
  evented.emit('tools/change', {})
  await delay(220)
  assert.deepEqual(made.restricts, [['mcp__s1__load_tools']])
  evented.emit('tools/change', {})
  await delay(220)
  assert.equal(made.restricts.length, 1)
  hooks.dispose()
})

test('全部服务器被禁：资源工具也被 restrict；域关闭后守卫实时拒绝', async () => {
  const evented = eventContext()
  let enabled = true
  let resolved = { servers: [{ serverName: 's1', open: false, resourceVisible: true }] }
  const inherited = ['mcp__s1__load_tools', 'mcp__s1__search', 'mcp__s2__search', 'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']
  const hooks = installHooks({ context: evented.context, enabled: () => enabled, resolve: async () => resolved })
  const { agent, made } = fakeAgent('a1', 'D:/proj', inherited)
  await evented.emit('agent/created', { agent })
  assert.deepEqual(made.restricts.at(-1), [
    'list_mcp_resource_templates', 'list_mcp_resources', 'mcp__s1__load_tools', 'mcp__s1__search', 'read_mcp_resource',
  ].sort())
  assert.equal(made.sections.find((item) => item.name === 'mcp-resource-servers').text(), '')
  assert.equal(made.sections.find((item) => item.name === 'mcp:s1').text(), '')
  const guard = made.guards.at(-1)
  enabled = false
  assert.match(guard({ name: 'mcp__s2__search', arguments: {} }), /关闭/)
  assert.match(guard({ name: 'read_mcp_resource', arguments: { server: 's2' } }), /关闭/)
  assert.equal(guard({ name: 'other', arguments: {} }), undefined)
  hooks.dispose()
})

test('resolve 抛错时按已知服务器全禁兜底（fail closed）', async () => {
  const evented = eventContext()
  const hooks = installHooks({
    context: evented.context,
    resolve: async () => { throw new Error('disk failed') },
    knownServers: async () => ['s1'],
  })
  const { agent, made } = fakeAgent('a1', 'D:/proj', ['mcp__s1__search'])
  await evented.emit('agent/created', { agent })
  assert.deepEqual(made.restricts, [['mcp__s1__search']])
  assert.ok(evented.warns.some((w) => w.includes('disk failed')))
  hooks.dispose()
})

test('bootstrap 补已有 live agents，dispose 清理遮蔽', async () => {
  const evented = eventContext()
  const live = []
  const hooks = installHooks({
    context: { ...evented.context, get: (name) => (name === 'agents' ? { list: () => live } : undefined), on: evented.context.on, logger: evented.context.logger },
    resolve: async () => MIXED,
  })
  const { agent, made } = fakeAgent('a9', 'D:/proj', ['mcp__s1__search'])
  live.push(agent)
  await hooks.bootstrap()
  assert.equal(made.restricts.length, 1)
  assert.equal(hooks.scopeOf(agent).key.length > 0, true)
  await evented.emit('agent/disposed', { agent })
  assert.equal(made.disposed.restrict, 1)
  assert.equal(hooks.scopeOf(agent), null)
  hooks.dispose()
})

test('停用/未启动的服务器行进入名册，但不冒认可用资源服务器', async () => {
  const previousHome = process.env['DSH_HOME']
  const home = mkdtempSync(join(tmpdir(), 'dmp-hooks-'))
  process.env['DSH_HOME'] = home
  try {
    const { apply } = await import('../../../lib/domains/mcp/index.js')
    const evented = eventContext()
    const { agent, made } = fakeAgent('a1', 'D:/proj', ['mcp__alpha__search', 'list_mcp_resources', 'read_mcp_resource'])
    const views = []
    const services = {
      agents: { list: () => [agent] },
      mcpManager: { list: () => views },
      settings: { describe: () => [{ ns: 'mcp-manager', value: { servers: {} }, schema: { servers: true, toolLoading: true } }] },
      configEditor: {
        configuration: () => [
          { entry: { options: { id: 'mcp-server-alpha', name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'alpha', transport: 'stdio', command: 'x', args: [] } }, disabled: true } },
          { entry: { options: { id: 'mcp-server-beta', name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'beta', transport: 'streamable-http', url: 'https://beta.test/mcp' } }, disabled: false } },
        ],
      },
    }
    const listeners = new Map()
    const ctx = {
      get: (key) => (key === 'connection' ? undefined : services[key]),
      inject: (_names, callback) => { callback(); return () => {} },
      effect: (callback) => { callback(); return () => {} },
      on: (event, listener) => { listeners.set(event, listener); return () => listeners.delete(event) },
      logger: { info() {}, warn: () => {} },
    }
    const app = apply(ctx)
    for (let tries = 0; tries < 100 && made.sections.length === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(views.length, 0, '两台都不在 mcpManager.list() 里')
    assert.deepEqual(made.sections.map((item) => item.name), ['mcp-resource-servers'])
    const section = made.sections[0]
    assert.equal(section.text(), '', '停用/未启动行不算可见资源服务器')
    assert.equal(made.sections.some((item) => item.name.startsWith('mcp:')), false, '未挂载的行无需遮蔽说明段')
    assert.deepEqual(made.restricts.at(-1), ['list_mcp_resources', 'read_mcp_resource'].sort())
    assert.equal(made.guards.length, 1)
    assert.equal(made.guards[0]({ name: 'mcp__alpha__search', arguments: {} }), undefined, '未挂载的停用行策略上仍开着，不触发遮蔽')
    assert.equal(made.guards[0]({ name: 'list_mcp_resources', arguments: {} }), undefined)
    app.dispose()
  } finally {
    if (previousHome === undefined) delete process.env['DSH_HOME']
    else process.env['DSH_HOME'] = previousHome
  }
})
