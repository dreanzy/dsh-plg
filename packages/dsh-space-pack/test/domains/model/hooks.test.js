import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installHooks } from '../../../lib/domains/model/hooks.js'

/**
 * 替身约定（照 tools.test.js）：
 * - `ctx.get` 是一个只认几张表的小服务容器，插件有没有偷偷用别的服务立刻暴露；
 * - listener 由用例手动触发，不跑真宿主；
 * - `logger.warn` 只收集不打印，失败路径据此断言「只 warn 不抛」；
 * - 每个 agent 替身记录 select / register / restrict / section 四组调用，
 *   外加 dispose 的调用顺序。
 */

/** 一张带会话路由与 tier1 的 pack：hooks 的默认 fixture。 */
const STANDARD = {
  name: '标准',
  session: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
  tiers: {
    tier1: {
      name: '侦察',
      primary: { provider: 'deepseek', model: 'deepseek-chat' },
      fallbacks: [],
    },
  },
}

/** 有会话路由但没有档位的 pack：`subagent_tier` 不该出现。 */
const SESSION_ONLY = {
  name: '只有会话路由',
  session: { provider: 'deepseek', model: 'deepseek-reasoner' },
  tiers: {},
}

/** 出厂内容放在 packs.default：未绑定工作区时它就是生效值。 */
async function makeWorkspace(pack = STANDARD) {
  const root = await mkdtemp(join(tmpdir(), 'model-pack-hooks-'))
  const home = join(root, 'home')
  const cwd = join(root, 'ws')
  await mkdir(join(home, 'config', 'space-pack', 'model'), { recursive: true })
  await mkdir(cwd, { recursive: true })
  await writeFile(
    join(home, 'config', 'space-pack', 'model', 'packs.json'),
    JSON.stringify({ version: 1, packs: { default: pack } }, null, 2),
  )
  return { root, home, cwd, cleanup: () => rm(root, { recursive: true, force: true }) }
}

function makeContext({ subagents, llm, agents } = {}) {
  const listeners = new Map()
  const warnings = []
  const services = new Map()
  if (subagents !== undefined) services.set('subagents', subagents)
  if (llm !== undefined) services.set('llm', llm)
  if (agents !== undefined) services.set('agents', agents)

  const ctx = {
    on(event, listener) {
      listeners.set(event, listener)
      return () => listeners.delete(event)
    },
    effect() {
      return () => {}
    },
    get(name) {
      return services.get(name)
    },
    logger: { info() {}, warn: (message) => warnings.push(message) },
  }
  return { ctx, listeners, warnings, services }
}

function makeSubagents() {
  return {
    startActivation: async () => ({ childId: 'child-1', name: 'agent-1' }),
    getProvider: (name) => ({ name, capabilities: { agentOptions: true } }),
  }
}

/** 可动态注册/注销 spawn 的替身：provider-added/removed 事件由用例手动触发。 */
function makeDynamicSubagents(initial) {
  let registered = initial ? { name: 'spawn', capabilities: { agentOptions: true, depthLimit: true } } : undefined
  return {
    startActivation: async () => ({ childId: 'child-1', name: 'agent-1' }),
    getProvider: (name) => (registered?.name === name ? registered : undefined),
    resolveMaxDepth: () => 1,
    set(next) {
      registered = next
    },
  }
}

function makeAgent({ cwd, origin, events, registerError, selectError, subagents = makeSubagents(), llm } = {}) {
  const calls = { select: [], register: [], restrict: [], section: [], disposed: [] }

  const header = {}
  if (cwd !== undefined) header.cwd = cwd
  if (origin !== undefined) header.origin = origin

  const session = {
    id: 'session-1',
    header,
    snapshotEvents: () => events ?? [],
  }

  const tools = {
    register(definition) {
      if (registerError !== undefined) throw registerError
      calls.register.push(definition)
      return () => calls.disposed.push('tool')
    },
    restrict(filter) {
      calls.restrict.push(filter)
      return () => calls.disposed.push('restrict')
    },
  }

  const systemPrompt = {
    section(section) {
      calls.section.push(section)
      return () => calls.disposed.push('section')
    },
  }

  const agent = {
    id: 'agent-1',
    session,
    model: {
      current: () => ({ provider: 'default', model: 'default' }),
      select(selection) {
        if (selectError !== undefined) throw selectError
        calls.select.push(selection)
      },
    },
    // subagents / llm 只挂在 **agent 作用域**（delegation 组属于 preset），
    // 根 ctx 上没有——插件必须从 agent.ctx 取，替身也照这个形状给。
    ctx: {
      get: (name) => {
        if (name === 'tools') return tools
        if (name === 'systemPrompt') return systemPrompt
        if (name === 'subagents') return subagents ?? undefined
        if (name === 'llm') return llm ?? undefined
        return undefined
      },
    },
  }

  return { agent, calls }
}

async function fire(listeners, event, payload) {
  const listener = listeners.get(event)
  assert.equal(typeof listener, 'function', '应当订阅了 ' + event)
  await listener(payload)
}

/** 让注册后的异步描述刷新跑完，避免它落进下一条用例的输出。 */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function install({ ctx, home }) {
  return installHooks(ctx, { home })
}

/* ------------------------------------------------------------------ *
 * 事件过滤（spec §6.1 前三步：零动作）
 * ------------------------------------------------------------------ */

test('恢复出来的空白会话也按 pack 换模型，工具与段照样重挂', async (t) => {
  // 判据只有「有没有开过轮次」一条：source=resume 只说明它是从日志恢复的，
  // 不能说明用户用过它。用 source 分流会漏掉"昨天开了没聊"的会话。
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'resume' })

  assert.equal(calls.select.length, 1, '恢复的空白会话应当跟随工作区绑定')
  assert.equal(calls.register.length, 1, '工具必须重新注册')
  assert.equal(calls.restrict.length, 1, '官方 subagent 要重新屏蔽')
  assert.equal(calls.section.length, 2, '委派段与团队纠偏段都要重新注入')
})

test('开过轮次（turn/start）：不换模型，工具与段照常', async (t) => {
  // 宿主自己的 blank 投影就认 turn/start；只看 request/header 会漏掉
  // "消息发了、请求没出去"的会话，进而把用户正在用的会话改掉。
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({
    cwd: ws.cwd,
    events: [{ type: 'model/selection' }, { type: 'turn/start' }],
  })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.deepEqual(calls.select, [], '开过轮次的会话不能被工作区绑定覆盖')
  assert.equal(calls.register.length, 1)
})

test('origin 为 subagent：零动作，不与父级捕获打架', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, origin: 'subagent' })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })

  assert.deepEqual(calls.select, [])
  assert.deepEqual(calls.register, [])
  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
})

test('没有 cwd：零动作，连 pack 都不读', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({})

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })

  assert.deepEqual(calls.select, [])
  assert.deepEqual(calls.register, [])
  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
})

/* ------------------------------------------------------------------ *
 * 会话路由（spec §6.1 第 1 步）
 * ------------------------------------------------------------------ */

test('正常路径：select 参数与 pack 里的会话路由逐字段相等', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.equal(calls.select.length, 1)
  assert.deepEqual(calls.select[0], { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' })
})

test('已跑过请求：不再 select，但工具与段照常', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({
    cwd: ws.cwd,
    events: [{ type: 'request/header', data: { config: { provider: 'other', model: 'by-flag' } } }],
  })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.deepEqual(calls.select, [], '已经发过请求的会话不能被工作区绑定覆盖')
  assert.equal(calls.register.length, 1)
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.section.length, 2)
})

test('创建期写入的初始 model/selection 不阻止 select', async (t) => {
  // 宿主的真实创建序列：session → permission/preset → sandbox/mode → approval/policy
  // → model/selection → agent/inbox/spliced → turn/start。这条 initial selection 的值
  // 就是当时的默认模型，不是用户的选择；判据只看「有没有开过轮次」。
  // 把它当成「用户已选」会让 pack 对每个新会话都不生效，而老会话看起来正常。
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({
    cwd: ws.cwd,
    events: [
      { type: 'session' },
      { type: 'permission/preset' },
      { type: 'subagent/model-selection-policy' },
      { type: 'model/selection', data: { provider: 'deepseek', model: 'deepseek-chat' } },
    ],
  })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.equal(calls.select.length, 1, '创建期的初始选择不是用户选择，pack 必须生效')
})

test('会话里只有别的类型事件：仍按 pack select', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, events: [{ type: 'user/message' }] })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.equal(calls.select.length, 1)
})

/* ------------------------------------------------------------------ *
 * 注册顺序（spec §6.1 的硬约束）
 * ------------------------------------------------------------------ */

test('注册成功：restrict 与 section 各一次，deny 只含 subagent', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.equal(calls.register.length, 1)
  assert.equal(calls.register[0].name, 'subagent_tier')

  assert.equal(calls.restrict.length, 1)
  assert.deepEqual(calls.restrict[0], { deny: ['subagent'] })

  assert.equal(calls.section.length, 2)
  assert.equal(calls.section[0].name, 'model-pack.delegation')
  assert.match(calls.section[0].text, /subagent_tier/)
  assert.equal(typeof calls.section[0].order, 'number')
  // 团队纠偏段：团队没开时文本为空串，宿主 renderPrompt 会把空段丢掉。
  assert.equal(calls.section[1].name, 'model-pack.team')
  assert.equal(calls.section[1].order, 700)
  assert.equal(typeof calls.section[1].text, 'function')
  assert.equal(calls.section[1].text({}), '')
})

test('团队开启：纠偏段点名可用工具，并给出任务板触发判据', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })
  // 团队开关挂在 root session 的 projection 上，只能按 agent 现问。
  agent.ctx.get = ((original) => (name) =>
    name === 'agentTeams' ? { isEnabled: () => true } : original(name))(agent.ctx.get)

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  const team = calls.section.find((section) => section.name === 'model-pack.team')
  assert.ok(team, '团队纠偏段必须注册')
  const text = team.text({})
  assert.match(text, /subagent_tier/)
  assert.match(text, /subagent_fork/)
  // 官方 team:policy 让模型用裸名 subagent，而它已被 deny——纠偏段必须说清这一点。
  assert.match(text, /\bsubagent\b(?!_)/)
  // 任务板判据：只对「多个成员写同一工作区」建板；单发与只读不建。
  assert.match(text, /team_task_create/)
  assert.match(text, /write_scopes/)
  assert.match(text, /read-only work, needs no task/)
  assert.doesNotMatch(text, /deepseek|commandcode|spawn/, '段文本不含 provider / model 名')
})

test('agentTeams 只挂在根 ctx 上：纠偏段照样非空', async (t) => {
  // 宿主把 agentTeams 注册在根 ctx（TeamService.inject 无 scope 限定），
  // 不像 subagents 那样属于 delegation 组。只问 agent 作用域会静默拿到 undefined，
  // 表现为「团队明明开着，纠偏段却永远为空」。
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  ctx.get = ((original) => (name) =>
    name === 'agentTeams' ? { isEnabled: () => true } : original(name))(ctx.get)
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  const team = calls.section.find((section) => section.name === 'model-pack.team')
  assert.ok(team)
  assert.match(team.text({}), /subagent_tier/)
})

test('agentTeams 取不到或 isEnabled 抛错：纠偏段为空串，不影响委派', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })
  agent.ctx.get = ((original) => (name) =>
    name === 'agentTeams' ? { isEnabled: () => { throw new Error('no root') } } : original(name))(agent.ctx.get)

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  const team = calls.section.find((section) => section.name === 'model-pack.team')
  assert.ok(team, '段照样注册，只是文本为空')
  assert.equal(team.text({}), '')
  assert.equal(calls.register.length, 1, '委派工具不受影响')
})

test('registerTierTool 返回 null：restrict 未调用、section 未注入', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  // tools.register 抛错 → registerTierTool 吞掉并返回 null。restrict 与 section 都还在，
  // 所以这里能证明「注册不成就既不 deny 也不注入」，而不是因为取不到服务才没调用。
  const { agent, calls } = makeAgent({ cwd: ws.cwd, registerError: new Error('重名') })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
  assert.equal(calls.select.length, 1, '会话路由不受档位注册影响')
})

test('pack 没有可用档位：不注册、不 deny、不注入段', async (t) => {
  const ws = await makeWorkspace(SESSION_ONLY)
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.deepEqual(calls.register, [])
  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
  assert.equal(calls.select.length, 1, '没有档位不影响会话路由')
})

test('subagents 服务缺失：不注册、不 deny、不注入段', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext()
  const { agent, calls } = makeAgent({ cwd: ws.cwd, subagents: null })

  const hooks = install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.deepEqual(calls.register, [])
  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
  assert.equal(hooks.support().subagents, false)
})

test('同一 agent 重复 created：第二次不再施加', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  assert.equal(calls.register.length, 1, '第二次 created 不该再注册一遍')
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.section.length, 2)
})

/* ------------------------------------------------------------------ *
 * Provider 动态生命周期（ADR-0043）
 * ------------------------------------------------------------------ */

test('spawn 在会话创建后才注册：provider-added 补挂工具、屏蔽与两段提示词，不重写会话路由', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const dynamic = makeDynamicSubagents(false)
  const { ctx, listeners } = makeContext({ subagents: dynamic })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, subagents: dynamic })
  const hooks = install({ ctx, home: ws.home })

  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()
  assert.equal(calls.register.length, 0, 'provider 还没出现，不注册档位工具')
  assert.deepEqual(calls.restrict, [], '没有档位工具就不能屏蔽官方 subagent')
  assert.equal(calls.section.length, 0)
  assert.equal(hooks.support().subagents, false)
  assert.equal(calls.select.length, 1, '会话路由照常施加')

  dynamic.set({ name: 'spawn', capabilities: { agentOptions: true, depthLimit: true } })
  await fire(listeners, 'subagent/provider-added', { name: 'spawn', capabilities: { agentOptions: true, depthLimit: true } })
  await settle()

  assert.equal(calls.register.length, 1)
  assert.equal(calls.register[0].name, 'subagent_tier')
  assert.deepEqual(calls.restrict[0], { deny: ['subagent'] })
  assert.equal(calls.section.length, 2)
  assert.equal(calls.section[0].name, 'model-pack.delegation')
  assert.equal(calls.section[1].name, 'model-pack.team')
  assert.equal(calls.select.length, 1, 'provider 晚到不该再改一次会话模型')
  assert.equal(hooks.support().subagents, true)

  await fire(listeners, 'subagent/provider-added', { name: 'spawn' })
  assert.equal(calls.register.length, 1, '已在册时不重复挂载')
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.section.length, 2)
})

test('provider-removed 撤掉档位资源；再次 added 重挂；其他 provider 事件忽略', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const dynamic = makeDynamicSubagents(true)
  const { ctx, listeners } = makeContext({ subagents: dynamic })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, subagents: dynamic })
  const hooks = install({ ctx, home: ws.home })

  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()
  assert.equal(calls.register.length, 1)
  assert.equal(calls.section.length, 2)

  dynamic.set(undefined)
  await fire(listeners, 'subagent/provider-removed', 'spawn')
  assert.deepEqual(calls.disposed, ['tool', 'restrict', 'section', 'section'], '工具、deny、两段提示词一起撤下')
  assert.equal(hooks.support().subagents, false)
  await fire(listeners, 'subagent/provider-removed', 'spawn')
  assert.deepEqual(calls.disposed, ['tool', 'restrict', 'section', 'section'], '重复 removed 幂等')
  await fire(listeners, 'subagent/provider-removed', 'fork')
  await fire(listeners, 'subagent/provider-added', { name: 'fork' })
  assert.equal(calls.register.length, 1, '只跟随 spawn')

  dynamic.set({ name: 'spawn', capabilities: { agentOptions: true, depthLimit: true } })
  await fire(listeners, 'subagent/provider-added', { name: 'spawn' })
  await settle()
  assert.equal(calls.register.length, 2, '重挂一份新的工具')
  assert.equal(calls.restrict.length, 2)
  assert.equal(calls.section.length, 4)
  assert.equal(calls.select.length, 1, '重挂不碰会话模型')
  assert.equal(hooks.support().subagents, true)
})

test('provider-added 时能力仍不足：不注册、不屏蔽、不注入，等下次事件再判', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const dynamic = makeDynamicSubagents(false)
  const { ctx, listeners } = makeContext({ subagents: dynamic })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, subagents: dynamic })
  const hooks = install({ ctx, home: ws.home })

  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()
  dynamic.set({ name: 'spawn', capabilities: { agentOptions: false } })
  await fire(listeners, 'subagent/provider-added', { name: 'spawn', capabilities: { agentOptions: false } })
  await settle()
  assert.deepEqual(calls.register, [])
  assert.deepEqual(calls.restrict, [])
  assert.deepEqual(calls.section, [])
  assert.match(hooks.lastError() ?? '', /agentOptions/)

  dynamic.set({ name: 'spawn', capabilities: { agentOptions: true, depthLimit: true } })
  await fire(listeners, 'subagent/provider-added', { name: 'spawn' })
  await settle()
  assert.equal(calls.register.length, 1)
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.section.length, 2)
})

/* ------------------------------------------------------------------ *
 * 释放
 * ------------------------------------------------------------------ */

test('agent/disposed：工具、限制、段三个 disposer 全部调用', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()
  assert.deepEqual(calls.disposed, [], '会话还在时不许释放')

  await fire(listeners, 'agent/disposed', { agent })
  assert.deepEqual(calls.disposed, ['tool', 'restrict', 'section', 'section'])
})

/* ------------------------------------------------------------------ *
 * 失败兜底与补施加
 * ------------------------------------------------------------------ */

test('施加过程中抛错：不冒泡，lastError 带原始错误文本', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners, warnings } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd, selectError: new Error('选择被拒绝') })

  const hooks = install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })

  assert.deepEqual(calls.select, [], 'select 自己抛了，没有记进调用表')
  assert.match(hooks.lastError() ?? '', /选择被拒绝/)
  assert.ok(warnings.some((message) => /选择被拒绝/.test(message)))
})

test('bootstrap：已有会话补工具与段，但不碰会话路由', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { agent, calls } = makeAgent({ cwd: ws.cwd })
  const { ctx } = makeContext({ subagents: makeSubagents(), agents: { list: () => [agent] } })

  const hooks = install({ ctx, home: ws.home })
  await hooks.bootstrap()
  await settle()

  assert.deepEqual(calls.select, [], '老会话的模型是用户的选择，插件无权改写')
  assert.equal(calls.register.length, 1)
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.section.length, 2)
})

test('bootstrap：没有 agents 服务时只 warn，不抛', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, warnings } = makeContext({ subagents: makeSubagents() })

  const hooks = install({ ctx, home: ws.home })
  // 静默失败正是「重载后策略不生效、日志里什么都没有」的来源：必须留一条线索。
  await assert.doesNotReject(() => hooks.bootstrap())
  assert.ok(
    warnings.some((message) => message.includes('agents 服务没有 list()')),
    JSON.stringify(warnings),
  )
})

test('stopAll：退订事件并释放全部登记项，重复调用不抛', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })

  const hooks = install({ ctx, home: ws.home })
  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()

  hooks.stopAll()
  assert.deepEqual(calls.disposed, ['tool', 'restrict', 'section', 'section'])
  assert.equal(listeners.has('agent/created'), false)
  assert.equal(listeners.has('subagent/provider-added'), false)
  assert.equal(listeners.has('subagent/provider-removed'), false)
  hooks.stopAll()
})

/* ------------------------------------------------------------------ *
 * 切 pack 之后：空白会话换模型
 * ------------------------------------------------------------------ */

test('切 pack：只改空白会话，开过轮次的会话不动', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)

  const blank = makeAgent({ cwd: ws.cwd })
  const used = makeAgent({
    cwd: ws.cwd,
    events: [{ type: 'model/selection' }, { type: 'turn/start' }],
  })
  used.agent.id = 'agent-2'

  const { ctx } = makeContext({
    subagents: makeSubagents(),
    agents: { list: () => [blank.agent, used.agent] },
  })
  const hooks = install({ ctx, home: ws.home })

  await hooks.refreshBlankSessions()

  assert.equal(blank.calls.select.length, 1, '空白会话要按新 pack 换模型')
  assert.deepEqual(blank.calls.select[0], { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' })
  assert.deepEqual(used.calls.select, [], '开过轮次的会话不能被改写')
})

test('切 pack：select 抛错写进 lastError，不外抛', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)

  const blank = makeAgent({ cwd: ws.cwd, selectError: new Error('select exploded') })
  const { ctx } = makeContext({
    subagents: makeSubagents(),
    agents: { list: () => [blank.agent] },
  })
  const hooks = install({ ctx, home: ws.home })

  await hooks.refreshBlankSessions()

  const reason = hooks.lastError()
  assert.equal(typeof reason, 'string')
  assert.match(reason, /会话路由施加失败/)
  assert.match(reason, /select exploded/)
})

test('域关掉时撤掉已注册的工具与段', async (t) => {
  const ws = await makeWorkspace()
  t.after(ws.cleanup)
  const { ctx, listeners } = makeContext({ subagents: makeSubagents() })
  const { agent, calls } = makeAgent({ cwd: ws.cwd })
  let on = true
  const hooks = installHooks(ctx, { home: ws.home, enabled: () => on })

  await fire(listeners, 'agent/created', { agent, source: 'startup' })
  await settle()
  assert.ok(calls.register.length > 0, '开着的时候应当注册 subagent_tier')
  assert.ok(calls.section.length > 0, '开着的时候应当注入委派段')

  on = false
  await hooks.reapply()
  assert.ok(calls.disposed.includes('tool'), '关掉后工具要释放')
  assert.ok(calls.disposed.includes('section'), '关掉后段要释放')
})
