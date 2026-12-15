import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installHooks } from '../../../lib/domains/mcp/hooks.js'
import { createScopeSnapshot } from '../../../lib/domains/mcp/snapshot.js'

// hooks 自建的快照会读策略文件；不隔离开就会读到跑测试的人自己的 $DSH_HOME。
process.env['DSH_HOME'] = await mkdtemp(join(tmpdir(), 'dmp-hooks-'))

const MCP = '@deepseek-ai/dsh-mcp-client'

function fakePool() {
  const state = { released: [] }
  return {
    state,
    pool: {
      async acquire(key) {
        return { key, connection: { key, listTools: async () => [], callTool: async () => ({}), close: async () => {} }, tools: [] }
      },
      release(handle) { state.released.push(handle.key) },
      size: () => 0,
      keys: () => [],
      closeAll: async () => {},
    },
  }
}

function fakeEventContext() {
  const listeners = new Map()
  const warns = []
  return {
    listeners,
    warns,
    context: {
      get: () => undefined,
      on(event, listener) {
        listeners.set(event, listener)
        return () => listeners.delete(event)
      },
      logger: { warn: (message) => warns.push(message) },
    },
    emit(event, payload) {
      const listener = listeners.get(event)
      return listener === undefined ? undefined : listener(payload)
    },
  }
}

function fakeAgent(id, cwd, sections) {
  return {
    id,
    session: { header: { cwd } },
    ctx: {
      get: (key) => (key === 'systemPrompt'
        ? {
            getSectionOrder: () => 3100,
            section: (spec) => {
              sections.push(spec)
              return () => { spec.__disposed = true }
            },
          }
        : undefined),
    },
  }
}


/** 带 tools 服务的 agent：`getAll(agent)` 返回当前可见工具定义，`restrict` 记下每轮 deny。 */
function fakeToolAgent(id, cwd, sections, { restrictable, restricts }) {
  return {
    id,
    session: { header: { cwd } },
    ctx: {
      get: (key) => {
        if (key === 'systemPrompt') {
          return {
            getSectionOrder: () => 3100,
            section: (spec) => {
              sections.push(spec)
              return () => { spec.__disposed = true }
            },
          }
        }
        if (key === 'tools') {
          return {
            getAll: () => restrictable.map((name) => ({ name })),
            restrict: ({ deny }) => {
              restricts.push([...deny])
              return () => {}
            },
          }
        }
        return undefined
      },
    },
  }
}

const scan = () => ({ rows: [], complete: true, warnings: [] })

test('agent/created 在该 agent 的 ctx 上注册名册段', async () => {
  const evented = fakeEventContext()
  const { pool } = fakePool()
  const hooks = installHooks({ context: evented.context, pool, scan })
  const sections = []
  const agent = fakeAgent('a1', 'D:/proj', sections)
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'mcp-manager:on-demand')
  assert.equal(typeof sections[0].text, 'function')
  hooks.dispose()
})

test('重复 created 同计划不重装：段仍只有一份，也没有旧段可释放', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => [] })
  const sections = []
  const agent = fakeAgent('a1', 'D:/proj', sections)
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  // 安装指纹相同 ⇒ 这一轮什么都不装。重装会叠加一层新注册，而旧层的 disposer
  // 已经不在手里；段与新掩码共用同一条「先释放再施加」的路径，所以「不装」比「重装」稳。
  assert.equal(sections.length, 1)
  assert.equal(sections[0].__disposed, undefined)
  hooks.dispose()
})

test('工具表晚到：tools/change 之后补上掩码，且同指纹只补一次', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => ['s1'] })
  const sections = []
  const restricts = []
  /** 可见工具是「工具表」本身：先空，再补上，模拟 mcp-client 异步连上。 */
  const restrictable = []
  const agent = fakeToolAgent('a1', 'D:/proj', sections, { restrictable, restricts })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(restricts, [], '工具表为空时没有名字可遮蔽，这轮不该施加空掩码')
  restrictable.push('mcp__s1__search')
  await evented.emit('tools/change', {})
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.deepEqual(restricts, [['mcp__s1__search']], '工具表就绪后应补上掩码')
  await evented.emit('tools/change', {})
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(restricts.length, 1, '结论没变就不该重复施加')
  hooks.dispose()
})

test('tools/change 连发按尾随去抖合并：安静之后才重算，最后注册的工具也在名单里', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => ['s1'] })
  const sections = []
  const restricts = []
  const restrictable = []
  const agent = fakeToolAgent('a1', 'D:/proj', sections, { restrictable, restricts })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))

  restrictable.push('mcp__s1__first')
  await evented.emit('tools/change', {})
  await new Promise((resolve) => setTimeout(resolve, 140))
  restrictable.push('mcp__s1__second')
  await evented.emit('tools/change', {})
  // 距首个事件已 260ms：旧的「首个事件后 200ms 跑一次」此时已施加只含 first 的掩码；
  // 尾随去抖要等安静 200ms（首事件被第二个事件重置），此刻还没有施加。
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.deepEqual(restricts, [])
  await new Promise((resolve) => setTimeout(resolve, 180))
  assert.deepEqual(restricts, [['mcp__s1__first', 'mcp__s1__second']])
  hooks.dispose()
})

test('重算在飞期间到达的 tools/change 在结束后补跑，新增工具不丢', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => ['s1'] })
  const restricts = []
  const restrictable = []
  let current = new Set()
  let emitted = false
  const tools = {
    getAll: (scope) => restrictable
      .map((name) => ({ name }))
      .filter((entry) => scope === undefined || !current.has(entry.name)),
    restrict: (filter) => {
      restricts.push([...filter.deny])
      current = new Set(filter.deny)
      if (!emitted) {
        emitted = true
        // 第一轮已算出名单并落地时，宿主又注册了一个同 server 的工具并发出 tools/change。
        restrictable.push('mcp__s1__second')
        evented.emit('tools/change', {})
      }
      return () => {}
    },
  }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => {
        if (key === 'tools') return tools
        if (key === 'systemPrompt') return { getSectionOrder: () => 3100, section: () => () => {} }
        return undefined
      },
    },
  }
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))

  restrictable.push('mcp__s1__first')
  await evented.emit('tools/change', {})
  // 200ms 后第一轮重算落地；restrict 回调内又注册 second 并再发一次 tools/change。
  // 若没有在飞补跑，第二轮不会发生，second 永远不会进名单。
  await new Promise((resolve) => setTimeout(resolve, 650))

  assert.deepEqual(restricts[0], ['mcp__s1__first'])
  assert.ok(restricts.length >= 2, '在飞期间到达的事件应在结束后补跑')
  assert.deepEqual(restricts[restricts.length - 1], ['mcp__s1__first', 'mcp__s1__second'])
  hooks.dispose()
})

test('agent/disposed 释放段与加载', async () => {
  const evented = fakeEventContext()
  const poolState = fakePool()
  const hooks = installHooks({ context: evented.context, pool: poolState.pool, scan, shieldedServers: async () => [] })
  const sections = []
  const agent = fakeAgent('a1', 'D:/proj', sections)
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  evented.emit('agent/disposed', { agent })
  assert.equal(sections[0].__disposed, true)
  hooks.dispose()
})

test('没有 cwd 的会话被跳过且不抛错', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => [] })
  const sections = []
  const agent = fakeAgent('a1', '', sections)
  await assert.doesNotReject(async () => { await evented.emit('agent/created', { agent }) })
  assert.equal(sections.length, 0)
  hooks.dispose()
})

test('dispose 后不再响应事件', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => [] })
  hooks.dispose()
  assert.equal(evented.listeners.size, 0)
})

test('scan 抛错只 warn 不冒泡', async () => {
  const evented = fakeEventContext()
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan: () => { throw new Error('scan boom') },
    shieldedServers: async () => [],
  })
  const sections = []
  const agent = fakeAgent('a1', 'D:/proj', sections)
  await assert.doesNotReject(async () => { await evented.emit('agent/created', { agent }) })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(sections.length, 0)
  assert.ok(evented.warns.length >= 1)
  hooks.dispose()
})
test('shieldedServers 命中时按前缀算出 deny 并调用 restrict', async () => {
  const evented = fakeEventContext()
  const restrictions = []
  const denials = []
  const tools = {
    getAll: (scope) => {
      assert.equal(scope, undefined, '读 unscoped 全局视图：不被该 agent 自己的限制清空')
      return [
        'mcp__joplin__search',
        'mcp__joplin__read',
        'mcp__unity__batch',
        'web_search',
      ].map((name) => ({ name }))
    },
    restrict: (filter) => {
      restrictions.push(filter)
      return () => denials.push('lifted')
    },
  }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => {
        if (key === 'tools') return tools
        if (key === 'systemPrompt') return { getSectionOrder: () => 3100, section: () => () => {} }
        return undefined
      },
    },
  }
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    shieldedServers: async () => ['joplin'],
  })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(restrictions.length, 1)
  assert.deepEqual([...restrictions[0].deny], ['mcp__joplin__read', 'mcp__joplin__search'])
  evented.emit('agent/disposed', { agent })
  assert.deepEqual(denials, ['lifted'])
  hooks.dispose()
})

test('PTC 根下同样按不带 scope 的全局工具视图按前缀遮蔽', async () => {
  const evented = fakeEventContext()
  const restrictions = []
  const globalTools = ['mcp__joplin__search', 'mcp__joplin__read', 'mcp__unity__batch', 'web_search']
    .map((name) => ({ name }))
  const scopesSeen = []
  const tools = {
    getAll: (scope) => {
      scopesSeen.push(scope === undefined ? 'unscoped' : 'agent')
      return scope === undefined ? globalTools : [{ name: 'run_code' }]
    },
    restrict: (filter) => {
      restrictions.push(filter)
      return () => {}
    },
  }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => {
        if (key === 'tools') return tools
        if (key === 'systemPrompt') return { getSectionOrder: () => 3100, section: () => () => {} }
        return undefined
      },
    },
  }
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    shieldedServers: async () => ['joplin'],
  })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(restrictions.length, 1)
  assert.deepEqual([...restrictions[0].deny], ['mcp__joplin__read', 'mcp__joplin__search'])
  assert.deepEqual(scopesSeen, ['unscoped'], '只读 unscoped 全局视图，不依赖 PTC 根的 agent 视图')
  assert.equal(restrictions[0].deny.includes('run_code'), false)
  hooks.dispose()
})

test('限制生效后重算不会因 agent 视图看不到被遮工具而释放掩码', async () => {
  const evented = fakeEventContext()
  const globalTools = ['mcp__joplin__search', 'mcp__joplin__read', 'mcp__unity__batch', 'web_search']
  let active = null
  let applies = 0
  let releases = 0
  const tools = {
    getAll: (scope) => {
      const visible = active === null ? globalTools : globalTools.filter((name) => !active.has(name))
      return (scope === undefined ? globalTools : visible).map((name) => ({ name }))
    },
    restrict: (filter) => {
      applies += 1
      active = new Set(filter.deny)
      return () => {
        releases += 1
        active = null
      }
    },
  }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => {
        if (key === 'tools') return tools
        if (key === 'systemPrompt') return { getSectionOrder: () => 3100, section: () => () => {} }
        return undefined
      },
    },
  }
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    shieldedServers: async () => ['joplin'],
  })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(applies, 1)
  assert.deepEqual([...active], ['mcp__joplin__read', 'mcp__joplin__search'])

  // 限制已生效：agent 视图里这两个名字消失了。再重算两轮不应释放或重装。
  await hooks.reconcileAll()
  await hooks.reconcileAll()
  assert.equal(applies, 1, '名单没变不该重装')
  assert.equal(releases, 0, '不该因为 agent 视图看不到被遮工具而释放掩码')
  assert.deepEqual([...active], ['mcp__joplin__read', 'mcp__joplin__search'])
  hooks.dispose()
})

test('PTC 根下 unscoped 视图也只有 run_code 时降级为不遮蔽', async () => {
  const evented = fakeEventContext()
  let calls = 0
  const tools = {
    getAll: () => [{ name: 'run_code' }],
    restrict: () => {
      calls += 1
      return () => {}
    },
  }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => {
        if (key === 'tools') return tools
        if (key === 'systemPrompt') return { getSectionOrder: () => 3100, section: () => () => {} }
        return undefined
      },
    },
  }
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    shieldedServers: async () => ['joplin'],
  })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(calls, 0)
  hooks.dispose()
})

test('并发重算不会丢掉段句柄', async () => {
  const evented = fakeEventContext()
  const registered = new Set()
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: {
      get: (key) => (key === 'systemPrompt'
        ? {
            getSectionOrder: () => 3100,
            // 新宿主同层同名不再抛错（后注册胜出）；这里按新语义只记账。
            section: (spec) => {
              registered.add(spec.name)
              return () => { registered.delete(spec.name) }
            },
          }
        : undefined),
    },
  }
  let shields = 0
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    shieldedServers: async () => {
      shields += 1
      if (shields === 2) await new Promise((resolve) => setTimeout(resolve, 20))
      return []
    },
  })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  await Promise.all([hooks.reconcileAll(), hooks.reconcileAll()])
  assert.equal(hooks.stats().agents[0].hasSection, true)
  assert.equal(hooks.stats().agents[0].sectionError, null)
  assert.deepEqual([...registered], ['mcp-manager:on-demand'])
  hooks.dispose()
})

test('没有要罩的 server 时不调用 restrict', async () => {
  const evented = fakeEventContext()
  let calls = 0
  const tools = { getAll: () => [{ name: 'mcp__x__y' }], restrict: () => { calls += 1; return () => {} } }
  const agent = {
    id: 'a1',
    session: { header: { cwd: 'D:/proj' } },
    ctx: { get: (key) => (key === 'tools' ? tools : key === 'systemPrompt' ? { getSectionOrder: () => 3100, section: () => () => {} } : undefined) },
  }
  const hooks = installHooks({ context: evented.context, pool: fakePool().pool, scan, shieldedServers: async () => [] })
  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(calls, 0)
  hooks.dispose()
})

// 用户症状：派发子代理后，主会话的 `mcp_call` 报 unknown or disabled MCP server。
// 子代理与父会话同 cwd，子会话结束若按 cwd 全清快照，父会话的 `target()` 就读不到缓存。
test('子 agent 销毁后，同 cwd 的父会话仍能解析 MCP 目标', async () => {
  const row = {
    rowKey: 'own:unityMCP',
    serverName: 'unityMCP',
    transport: 'streamable-http',
    definition: 'http://127.0.0.1:8080/mcp',
    source: 'managed',
    sourcePath: null,
    owned: true,
    declaredDisabled: false,
    entryId: 'managed:unityMCP',
    config: { transport: 'streamable-http', serverName: 'unityMCP', url: 'http://127.0.0.1:8080/mcp' },
  }
  const defaultPack = { name: 'default', groups: {}, rows: { 'own:unityMCP': { enabled: false, mode: 'lazy' } } }
  const workPack = { name: 'p2', groups: {}, rows: { 'own:unityMCP': { enabled: true } } }
  const policy = {
    packs: { packs: { default: defaultPack, p2: workPack } },
    ui: { showChip: true, defaultTab: 'groups' },
    binding: 'p2',
    packId: 'p2',
    pack: workPack,
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    warnings: [],
  }
  const snapshot = createScopeSnapshot({
    scan: () => ({ rows: [row], complete: true, warnings: [] }),
    load: async () => ({ policy, owned: { version: 1, servers: {} }, warnings: [] }),
    fingerprint: async () => '0',
  })

  const evented = fakeEventContext()
  const hooks = installHooks({
    context: evented.context,
    pool: fakePool().pool,
    scan,
    snapshot,
    shieldedServers: async () => [],
  })
  const parent = { id: 'parent-1', session: { header: { cwd: 'D:/proj' } } }
  const child = { id: 'child-1', session: { header: { cwd: 'D:/proj' } } }
  await evented.emit('agent/created', { agent: parent })
  await evented.emit('agent/created', { agent: child })
  assert.notEqual(hooks.scopeOf(parent).inventory.target('unityMCP'), null)

  evented.emit('agent/disposed', { agent: child })

  assert.notEqual(hooks.scopeOf(parent).inventory.target('unityMCP'), null)
  assert.equal(hooks.scopeOf(child), null)
  hooks.dispose()
})

test('域关掉时不注册名册段，重开 reconcileAll 后恢复', async () => {
  const evented = fakeEventContext()
  const { pool } = fakePool()
  let on = false
  const hooks = installHooks({
    context: evented.context,
    pool,
    scan,
    shieldedServers: async () => [],
    enabled: () => on,
  })
  const sections = []
  const agent = fakeAgent('a1', 'D:/proj', sections)

  await evented.emit('agent/created', { agent })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(sections.length, 0)
  assert.equal(hooks.stats().agents[0].hasSection, false)

  on = true
  await hooks.reconcileAll()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(sections.length, 1)
  assert.equal(hooks.stats().agents[0].hasSection, true)
  hooks.dispose()
})
