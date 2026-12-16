import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installHooks } from '../../../lib/domains/plugin/hooks.js'
import { applyCommands, packsPath, workspacesPath } from '../../../lib/domains/plugin/store.js'
import { normalizeCwd } from '../../../lib/domains/plugin/policy.js'

const NEWLINE = String.fromCharCode(10)

/** 造一个宿主 ctx 的最小替身，能手动 emit，也能拿到某个事件的监听器。 */
function fakeCtx(options = {}) {
  const listeners = new Map()
  const warnings = []
  const ctx = {
    warnings,
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name === 'tools') return options.rootTools
      if (name === 'agents') return options.agents
      return undefined
    },
    logger: { info() {}, warn: (message) => warnings.push(message) },
    async emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) await listener(...args)
    },
    listener(event) {
      return (listeners.get(event) ?? [])[0]
    },
  }
  return ctx
}

const rows = [
  { name: 'alpha', description: 'a', parameters: { type: 'object' } },
  { name: 'beta', description: 'b', parameters: { type: 'object' } },
]

/**
 * 假 tools 服务。
 *
 * getAll() 会真的扣掉已 deny 的名字：宿主就是这样表现限制的，复验那一步
 * 只有在这种「限制立即反映到视图」的假对象上才测得出来。
 */
function fakeTools(list = rows, options = {}) {
  const calls = []
  const denied = new Set()
  const ownScope = new Set(options.ownScope ?? [])
  const guardState = { installed: [], removed: 0 }
  const tools = {
    calls,
    denied,
    guardState,
    getAll() {
      if (options.ptcRoot === true) {
        return [{ name: 'run_code', description: 'run a program', parameters: { type: 'object' } }]
      }
      return list.filter((row) => ownScope.has(row.name) || !denied.has(row.name))
    },
    get(name) {
      return list.find((row) => row.name === name)
    },
  }
  if (options.noRestrict !== true) {
    tools.restrict = (filter) => {
      if (options.restrictError !== undefined) throw options.restrictError
      calls.push([...filter.deny])
      for (const name of filter.deny) denied.add(name)
      return () => {
        for (const name of filter.deny) denied.delete(name)
      }
    }
  }
  if (options.guard === true) {
    tools.guard = (guard) => {
      if (options.guardError !== undefined) throw options.guardError
      guardState.installed.push(guard)
      return () => {
        const index = guardState.installed.indexOf(guard)
        if (index >= 0) guardState.installed.splice(index, 1)
        guardState.removed += 1
      }
    }
  }
  return tools
}

/** 一份固定的归属表：两个插件各有一个工具与一个段。 */
function catalogFor(plugins) {
  return {
    key: 'test-key',
    plugins,
    orphanTools: [],
    orphanSections: [],
  }
}

const defaultPlugins = [
  {
    pkg: 'plug-a',
    tools: ['alpha'],
    sections: ['alpha-section'],
    toolVolume: 12,
    sectionChars: 120,
    toolsKnown: true,
    sectionsKnown: true,
  },
  {
    pkg: 'plug-b',
    tools: ['beta'],
    sections: ['beta-section'],
    toolVolume: 8,
    sectionChars: 80,
    toolsKnown: true,
    sectionsKnown: true,
  },
]

function feedFor(catalog) {
  return { read: () => catalog, load: async () => catalog }
}

/**
 * 造一份全新的 home 与工作区目录。
 *
 * 只设 `$DSH_HOME`，**不写任何策略文件**：策略由用例用 `applyCommands` 写，
 * 这样断言的就是新语义（pack 求值），而不是旧的两层文件。
 */
async function makeWorkspace() {
  const home = await mkdtemp(join(tmpdir(), 'dpp-home-'))
  const cwd = await mkdtemp(join(tmpdir(), 'dpp-ws-'))
  process.env['DSH_HOME'] = home
  return { home, cwd }
}

async function writeJson(path, value) {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, JSON.stringify(value, null, 2) + NEWLINE)
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function agentFor(cwd, tools) {
  return {
    id: 'agent-1',
    ctx: { get: (name) => (name === 'tools' ? tools : undefined) },
    session: { id: 'session-1', header: { cwd } },
  }
}

test('没有被停用的插件时绝不调用 restrict', async () => {
  const { cwd } = await makeWorkspace()
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  // 宿主把空 deny 当成「配置物化错了」并抛错，所以这条分支必须一次都不进。
  assert.deepEqual(tools.calls, [])
})

test('停用插件后它的工具进 deny 掩码，别的插件不受影响', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [['alpha']])
  assert.deepEqual([...tools.denied], ['alpha'])
  assert.equal(tools.denied.has('beta'), false)
})

test('候选名也进 deny 掩码：结构认不出的注册形态照样能关掉', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-w', value: false }])
  const tools = fakeTools([{ name: 'wrapped_tool', description: 'w', parameters: { type: 'object' } }])
  const plugin = {
    pkg: 'plug-w',
    tools: [],
    names: ['wrapped_tool'],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  }
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([plugin])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  // 停在 tools 空、只靠 names 的包上，掩码必须来自候选名。
  assert.deepEqual(tools.calls, [['wrapped_tool']])
})

test('两个包都写过的候选名不归属任何人：不会被误关', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-x', value: false }])
  const tools = fakeTools([{ name: 'dup_tool', description: 'd', parameters: { type: 'object' } }])
  const make = (pkg) => ({
    pkg,
    tools: [],
    names: ['dup_tool'],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  })
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([make('plug-x'), make('plug-y')])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [])
  assert.equal(tools.denied.size, 0)
})

test('候选名不在当前清单里就不进掩码（旧缓存不会误关已卸载的工具）', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-z', value: false }])
  // 候选里只有一个已经不存在的名字：可见清单为空，掩码也必须为空。
  const tools = fakeTools([])
  const plugin = {
    pkg: 'plug-z',
    tools: [],
    names: ['gone_tool'],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  }
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([plugin])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [])
})

test('绑定 pack 的停用只影响该工作区', async () => {
  const { cwd, home } = await makeWorkspace()
  const other = await mkdtemp(join(tmpdir(), 'dpp-ws2-'))
  await applyCommands(null, [{ op: 'createPack', name: '工作' }])
  await applyCommands(cwd, [
    { op: 'packItem', packId: 'p1', name: 'plug-b', value: false },
    { op: 'bind', cwd, packId: 'p1' },
  ])
  assert.ok(home.length > 0)

  const bound = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })
  await ctx.emit('agent/created', { agent: agentFor(cwd, bound) })
  assert.deepEqual(bound.calls, [['beta']])

  // default 里没有这条决定，别的工作区照常全开。
  const idle = fakeTools()
  const ctx2 = fakeCtx()
  installHooks(ctx2, { catalog: feedFor(catalogFor(defaultPlugins)) })
  await ctx2.emit('agent/created', {
    agent: {
      id: 'agent-2',
      ctx: { get: (name) => (name === 'tools' ? idle : undefined) },
      session: { id: 'session-2', header: { cwd: other } },
    },
  })
  assert.deepEqual(idle.calls, [])
})

test('绑定悬空（指向已删除的 pack）时按 default 求值', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  // 手工制造悬空绑定：p1 不存在。
  await writeJson(workspacesPath(), {
    version: 1,
    bindings: { [normalizeCwd(cwd)]: 'p1-gone' },
  })

  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })
  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [['alpha']])
})

test('停用插件里只有 run_code 时不施加限制：宿主对它是整批拒绝', async () => {
  const withRunCode = [
    { name: 'alpha', description: 'a', parameters: { type: 'object' } },
    { name: 'run_code', description: 'r', parameters: { type: 'object' } },
  ]
  const plugins = [
    {
      pkg: 'plug-a',
      tools: ['run_code'],
      sections: [],
      toolVolume: 1,
      sectionChars: 0,
      toolsKnown: true,
      sectionsKnown: true,
    },
  ]
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(withRunCode)
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(plugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [])
})

test('waterfall 剔除被停用插件的段，保留其他段', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  const agent = agentFor(cwd, tools)
  await ctx.emit('agent/created', { agent })

  const assemble = ctx.listener('system-prompt/assemble')
  assert.equal(typeof assemble, 'function')

  const payload = {
    sections: [
      { name: 'alpha-section', text: 'A' },
      { name: 'beta-section', text: 'B' },
      { name: 'other', text: 'C' },
    ],
    contexts: [],
    variables: {},
  }
  let nextCalls = 0
  const result = await assemble(payload, { scope: agent }, async () => {
    nextCalls += 1
    return payload
  })

  // next 必须被调用：吞掉它等于把后续监听器与 fallback 一起短路。
  assert.equal(nextCalls, 1)
  assert.deepEqual(
    result.sections.map((section) => section.name),
    ['beta-section', 'other'],
  )
})

test('waterfall 只按段名精确匹配，不做前缀猜测', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  const agent = agentFor(cwd, tools)
  await ctx.emit('agent/created', { agent })

  const assemble = ctx.listener('system-prompt/assemble')
  const payload = {
    sections: [{ name: 'alpha-section-extra', text: 'X' }, { name: 'other', text: 'C' }],
    contexts: [],
    variables: {},
  }
  const result = await assemble(payload, { scope: agent }, async () => payload)

  assert.deepEqual(
    result.sections.map((section) => section.name),
    ['alpha-section-extra', 'other'],
  )
})

test('scope 身份未命中且 id 也查不到时不动段', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  const assemble = ctx.listener('system-prompt/assemble')
  const payload = {
    sections: [{ name: 'alpha-section', text: 'A' }, { name: 'other', text: 'C' }],
    contexts: [],
    variables: {},
  }
  const result = await assemble(payload, { scope: { id: 'nobody', session: { id: 'nobody' } } }, async () => payload)

  // 两条都没命中就不动：宁可放开，也不要误删。
  assert.deepEqual(
    result.sections.map((section) => section.name),
    ['alpha-section', 'other'],
  )
})

test('scope 身份未命中时按 session id 回退命中', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  const assemble = ctx.listener('system-prompt/assemble')
  const payload = {
    sections: [{ name: 'alpha-section', text: 'A' }, { name: 'other', text: 'C' }],
    contexts: [],
    variables: {},
  }
  const result = await assemble(payload, { scope: { session: { id: 'session-1' } } }, async () => payload)

  assert.deepEqual(
    result.sections.map((section) => section.name),
    ['other'],
  )
})

test('waterfall 下游返回新数组时，剔除仍然生效', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  const agent = agentFor(cwd, tools)
  await ctx.emit('agent/created', { agent })

  const assemble = ctx.listener('system-prompt/assemble')
  const payload = {
    sections: [{ name: 'alpha-section', text: 'A' }, { name: 'beta-section', text: 'B' }],
    contexts: [],
    variables: {},
  }
  // 有的下游监听器会返回一份新的 assembly：只改 payload 的那次过滤会被丢掉。
  const result = await assemble(payload, { scope: agent }, async () => ({
    sections: [{ name: 'alpha-section', text: 'A' }, { name: 'beta-section', text: 'B' }],
    contexts: [],
    variables: {},
  }))

  assert.deepEqual(
    result.sections.map((section) => section.name),
    ['beta-section'],
  )
})

test('宿主没有 restrict 时不施加也不抛错，只 warn 一次', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { noRestrict: true })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  await hooks.reapply()

  const unsupported = ctx.warnings.filter((line) => line.includes('不支持'))
  assert.equal(unsupported.length, 1)
  assert.deepEqual(hooks.support(), { restrict: false, guard: false, promptFilter: true })
})

test('agent 自身作用域同名工具：restrict 隐藏继承工具，guard 拒绝实际调用并单独记入 guarded', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { guard: true, ownScope: ['alpha'] })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [['alpha']], '继承工具 alpha 进 deny 掩码')
  assert.equal(tools.denied.has('alpha'), true)
  assert.equal(tools.guardState.installed.length, 1, '执行守卫必须安装')
  assert.deepEqual(hooks.guarded(), ['alpha'], '仍可见但已拦截')
  assert.deepEqual(hooks.stuck(), [], '不能再把已拦截的名字报成关不掉')
  assert.deepEqual(hooks.support(), { restrict: true, guard: true, promptFilter: true })
  const guard = tools.guardState.installed[0]
  assert.match(guard({ name: 'alpha' }), /插件.*已停用.*alpha/)
  assert.equal(guard({ name: 'beta' }), undefined, '不在停用集合里的工具照常放行')
  assert.equal(guard({ name: 'run_code' }), undefined)
  assert.equal(guard(undefined), undefined)

  await hooks.reapply()
  assert.deepEqual(tools.calls, [['alpha']], '名单与可用通道没变时不重复施加')
  assert.equal(tools.guardState.installed.length, 1)

  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: true }])
  await hooks.reapply()
  assert.equal(tools.guardState.installed.length, 0, '重新启用后释放执行守卫')
  assert.equal(tools.guardState.removed, 1)
  assert.deepEqual([...tools.denied], [])
  assert.deepEqual(hooks.guarded(), [])
  assert.deepEqual(hooks.stuck(), [])
})

test('restrict 抛错但 guard 可用：目标仍可见，但已拦截而不是关不掉', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { guard: true, restrictError: new Error('restrict boom') })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [])
  assert.deepEqual([...tools.denied], [])
  assert.equal(tools.guardState.installed.length, 1)
  assert.deepEqual(hooks.guarded(), ['alpha'])
  assert.deepEqual(hooks.stuck(), [])
  assert.ok(ctx.warnings.some((line) => /restrict boom/.test(line)))
})

test('宿主不支持 restrict 但有 guard：告警说明仅执行拦截，不报成关不掉', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { guard: true, noRestrict: true })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  await hooks.reapply()

  assert.equal(tools.guardState.installed.length, 1)
  assert.deepEqual(hooks.guarded(), ['alpha'])
  assert.deepEqual(hooks.stuck(), [])
  assert.deepEqual(hooks.support(), { restrict: false, guard: true, promptFilter: true })
  const unsupported = ctx.warnings.filter((line) => line.includes('不支持 tools.restrict()'))
  assert.equal(unsupported.length, 1)
  assert.match(unsupported[0], /guard.*拦截/)
})

test('guard 安装抛错但 restrict 可用：保留真正关不掉名单并告警', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { guard: true, ownScope: ['alpha'], guardError: new Error('guard boom') })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.equal(tools.guardState.installed.length, 0)
  assert.deepEqual([...tools.denied], ['alpha'])
  assert.deepEqual(hooks.stuck(), ['alpha'], '没有 guard 兜底才是真正关不掉')
  assert.deepEqual(hooks.guarded(), [])
  assert.ok(ctx.warnings.some((line) => /执行守卫失败.*guard boom/.test(line)))
  assert.ok(ctx.warnings.some((line) => /未能隐藏且没有执行守卫拦截.*alpha/.test(line)))
})

test('restrict 与 guard 都不可用：仍报关不掉并只提示一次不支持', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools(rows, { noRestrict: true })
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  await hooks.reapply()

  assert.deepEqual(hooks.stuck(), ['alpha'])
  assert.deepEqual(hooks.guarded(), [])
  assert.equal(ctx.warnings.filter((line) => line.includes('不支持 tools.restrict() 或 tools.guard()')).length, 1)
})

test('插件目录未就绪时本轮不动，只 warn 一次', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: { read: () => null, load: async () => catalogFor(defaultPlugins) } })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  await hooks.reapply()

  assert.deepEqual(tools.calls, [])
  assert.equal(ctx.warnings.filter((line) => line.includes('目录尚未就绪')).length, 1)
})

test('插件目录不完整时本轮不动，目录完整后 reapply 才施加', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const complete = catalogFor(defaultPlugins)
  let current = { ...complete, complete: false }
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: { read: () => current, load: async () => complete } })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  assert.deepEqual(tools.calls, [])
  assert.equal(ctx.warnings.filter((line) => line.includes('目录尚未完整')).length, 1)

  current = complete
  await hooks.reapply()
  assert.deepEqual(tools.calls, [['alpha']])
  assert.deepEqual([...tools.denied], ['alpha'])
})

test('静态扫描认不出工具、只靠候选名的包也能整组遮蔽（blender 形态）', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'dsh-blender-plugin', value: false }])
  const names = ['blender_rt_cmd', 'blender_rt_do', 'blender_viewport']
  const tools = fakeTools(names.map((name) => ({ name, description: name, parameters: { type: 'object' } })))
  const plugin = {
    pkg: 'dsh-blender-plugin',
    tools: [],
    names,
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  }
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([plugin])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.deepEqual(tools.calls, [names])
  assert.deepEqual(tools.denied, new Set(names))
})

test('PTC 根下按完整目录声明把停用插件的工具直接写进 deny', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: '@deepseek-ai/dsh-tool-jobs', value: false }])
  const tools = fakeTools(undefined, { ptcRoot: true })
  const jobs = {
    pkg: '@deepseek-ai/dsh-tool-jobs',
    tools: ['job_kill', 'job_list', 'job_output'],
    names: [],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  }
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor([jobs])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  // getAll() 只返回 run_code，但目录里停用包声明的名字仍要进 deny。
  assert.deepEqual(tools.calls, [['job_kill', 'job_list', 'job_output']])
  assert.equal(tools.denied.has('run_code'), false)

  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: '@deepseek-ai/dsh-tool-jobs', value: true }])
  await hooks.reapply()
  assert.deepEqual([...tools.denied], [])
})

test('PTC 根下只靠候选名的 blender 形态包同样被整组遮住', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'dsh-blender-plugin', value: false }])
  const names = ['blender_rt_cmd', 'blender_rt_do', 'blender_viewport']
  const tools = fakeTools(undefined, { ptcRoot: true })
  const plugin = {
    pkg: 'dsh-blender-plugin',
    tools: [],
    names,
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  }
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([plugin])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  assert.deepEqual(tools.calls, [names])
  assert.deepEqual(tools.denied, new Set(names))
})

test('宿主工具晚注册时，tools/change 后重算并补遮', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const list = [{ name: 'beta', description: 'b', parameters: { type: 'object' } }]
  const tools = fakeTools(list)
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  assert.deepEqual(tools.calls, [])

  // 宿主稍后才注册 plug-a 的 alpha，并发出 tools/change。
  list.push({ name: 'alpha', description: 'a', parameters: { type: 'object' } })
  await ctx.emit('tools/change')
  await new Promise((resolve) => setTimeout(resolve, 90))

  assert.deepEqual(tools.calls, [['alpha']])
  assert.deepEqual([...tools.denied], ['alpha'])
})

test('隐藏集变化后 reapply 释放旧限制并重建', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  assert.deepEqual([...tools.denied], ['alpha'])

  await applyCommands(null, [
    { op: 'packItem', packId: 'default', name: 'plug-a', value: null },
    { op: 'packItem', packId: 'default', name: 'plug-b', value: false },
  ])
  await hooks.reapply()

  assert.deepEqual(tools.calls, [['alpha'], ['beta']])
  assert.deepEqual([...tools.denied], ['beta'])

  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-b', value: null }])
  await hooks.reapply()

  // 一条都不剩时必须释放旧掩码，绝不能拿空数组去调 restrict。
  assert.equal(tools.calls.length, 2)
  assert.deepEqual([...tools.denied], [])
})

test('隐藏集没变化时 reapply 不重建限制', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  await hooks.reapply()
  await hooks.reapply()

  // 每次重建都会让宿主重算可见集合，进而使 KV Cache 从第一个 scheme token 起失效。
  assert.equal(tools.calls.length, 1)
})

test('agent/disposed 释放限制并摘掉状态', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  const agent = agentFor(cwd, tools)
  await ctx.emit('agent/created', { agent })
  assert.deepEqual([...tools.denied], ['alpha'])

  await ctx.emit('agent/disposed', { agent })
  assert.deepEqual([...tools.denied], [])

  await hooks.reapply()
  assert.equal(tools.calls.length, 1)
})

test('同一 agent 再装配一次：上一轮的限制先被释放', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  const agent = agentFor(cwd, tools)
  await ctx.emit('agent/created', { agent })
  assert.deepEqual([...tools.denied], ['alpha'])

  // 重新打开 plug-a，同一 id 再装配。计划变空；上一轮没释放的话掩码会永远留着。
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: true }])
  await ctx.emit('agent/created', { agent })
  assert.deepEqual([...tools.denied], [])
  assert.deepEqual(tools.calls, [['alpha']])
})

test('agent/created 负载形状不符只 warn，不抛', async () => {
  await makeWorkspace()
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  // 这个监听器抛错会让会话创建失败，是仓库红线。
  await assert.doesNotReject(() => ctx.emit('agent/created', { agent: null }))
  assert.equal(ctx.warnings.length, 1)
})

test('没有任何 agent 时 bootstrap 不报错', async () => {
  await makeWorkspace()
  const ctx = fakeCtx({ agents: { list: () => [] } })
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)) })

  await hooks.bootstrap()
  assert.deepEqual(hooks.stuck(), [])
})

test('策略写入后 packs.json 落在新路径，工作区目录下不产生文件', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  assert.deepEqual((await readJson(packsPath())).packs.default.items, { 'plug-a': false })
  const exists = await readFile(join(cwd, '.dsh', 'plugin-manager.json'), 'utf8').then(
    () => true,
    () => false,
  )
  assert.equal(exists, false)
})
test('同名工具被两个包注册时，只停用一个不会误关另一个', async () => {
  const { cwd } = await makeWorkspace()
  // 只停用 plug-x；plug-y 保持开启，且两个包都声明 shared_tool。
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-x', value: false }])
  const tools = fakeTools([{ name: 'shared_tool', description: 'd', parameters: { type: 'object' } }])
  const make = (pkg) => ({
    pkg,
    tools: ['shared_tool'],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  })
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([make('plug-x'), make('plug-y')])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.equal(tools.denied.has('shared_tool'), false, 'plug-y 还开着，它的工具不能被一起关掉')
})

test('同名工具的所有归属包都停用时才关', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [
    { op: 'packItem', packId: 'default', name: 'plug-x', value: false },
    { op: 'packItem', packId: 'default', name: 'plug-y', value: false },
  ])
  const tools = fakeTools([{ name: 'shared_tool', description: 'd', parameters: { type: 'object' } }])
  const make = (pkg) => ({
    pkg,
    tools: ['shared_tool'],
    sections: [],
    toolVolume: 0,
    sectionChars: 0,
    toolsKnown: true,
    sectionsKnown: true,
  })
  const ctx = fakeCtx()
  installHooks(ctx, { catalog: feedFor(catalogFor([make('plug-x'), make('plug-y')])) })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })

  assert.equal(tools.denied.has('shared_tool'), true, '两个包都停了，工具必须关掉')
})

test('域关掉时不施加限制，重开 reapply 恢复，再关掉要释放掩码', async () => {
  const { cwd } = await makeWorkspace()
  await applyCommands(null, [{ op: 'packItem', packId: 'default', name: 'plug-a', value: false }])
  const tools = fakeTools()
  const ctx = fakeCtx()
  let on = false
  const hooks = installHooks(ctx, { catalog: feedFor(catalogFor(defaultPlugins)), enabled: () => on })

  await ctx.emit('agent/created', { agent: agentFor(cwd, tools) })
  assert.deepEqual(tools.calls, [], '关着的时候不该调用 restrict')

  on = true
  await hooks.reapply()
  assert.deepEqual(tools.calls, [['alpha']])
  assert.equal(tools.denied.has('alpha'), true)

  on = false
  await hooks.reapply()
  assert.equal(tools.denied.size, 0, '关掉后掩码必须释放，而不是留在宿主上')
})
