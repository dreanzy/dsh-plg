import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeTiers, probeSupport, registerTierTool } from '../../../lib/domains/model/tools.js'

/**
 * 替身服务的约定：
 * - `subagents` 只暴露 `startActivation` 与 `getProvider`，其余一律不给，
 *   这样用例同时证明了本模块没有偷偷用别的字段；
 * - `llm.resolveCallConfig` 默认同步返回，抛错的那几条用例分别覆盖同步抛与
 *   reject 两种形态——两者都必须算「确定性失败」；
 * - 成功的 `startActivation` 按 rc.2 返回 `{ childId, name }`；工具只认 `name`；
 * - `logger.warn` 只收集不打印，失败也据此断言有线索。
 */

const PRIMARY = { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' }
const FALLBACK = { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' }

const TIER1 = { name: 'Scout', primary: PRIMARY, fallbacks: [FALLBACK] }

function resolvedWith(tiers, id = 'standard') {
  return { id, pack: { name: '标准', tiers }, source: 'default', brokenBinding: false, warnings: [] }
}

/** 假的 agent：`ctx.get('tools')` 返回会记录 `register` 的对象，`session.header.cwd` 供刷新用。 */
function makeAgent(cwd = 'D:\\work\\alpha') {
  const registered = []
  const tools = {
    register(definition) {
      registered.push(definition)
      return () => {
        const index = registered.indexOf(definition)
        if (index >= 0) registered.splice(index, 1)
      }
    },
  }
  const agent = { ctx: { get: (name) => (name === 'tools' ? tools : undefined) }, session: { header: { cwd } } }
  return { agent, registered, tools }
}

function makeHarness({
  tiers = { tier1: TIER1 },
  probe = () => {},
  startError,
  activationName = 'agent-1',
  subagentsReplace,
} = {}) {
  const started = []
  const probed = []
  const probeSignals = []
  const resolvedCalls = []
  const warnings = []

  const subagents = {
    startActivation: async (spec) => {
      started.push(spec)
      if (startError !== undefined) throw startError
      return { childId: 'child-1', name: activationName }
    },
    getProvider: (name) => ({ name, capabilities: { agentOptions: true, depthLimit: true } }),
    ...(subagentsReplace === undefined ? {} : subagentsReplace),
  }

  const deps = {
    resolveFor: async (cwd) => {
      resolvedCalls.push(cwd)
      return resolvedWith(tiers)
    },
    llm: {
      resolveCallConfig: (selection, signal) => {
        probed.push(selection)
        probeSignals.push(signal)
        return probe(selection)
      },
    },
    subagents,
    logger: { warn: (message) => warnings.push(message) },
  }

  return { deps, started, probed, probeSignals, resolvedCalls, warnings }
}

/** 让注册后的异步描述刷新跑完。 */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function executeOf(registered, tier, extra, exec) {
  assert.equal(registered.length, 1, '应当恰好注册一个工具')
  const definition = registered[0]
  assert.equal(definition.name, 'subagent_tier')
  return definition.execute({ tier, prompt: '把 X 改掉', description: '改 X', ...extra }, exec)
}

/* ------------------------------------------------------------------ *
 * 正常路径与对外契约（ADR-0043）
 * ------------------------------------------------------------------ */

test('正常路径：按首选路由启动，显示标签与成员名分开，返回运行时的成员名', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  const dispose = registerTierTool(agent, harness.deps)
  assert.equal(typeof dispose, 'function')

  const result = await executeOf(
    registered,
    'tier1',
    { description: '改 X', name: 'reviewer' },
    { agent },
  )

  assert.deepEqual(result, { kind: 'activation', name: 'agent-1' }, '返回运行时的 name，不是 childId 或入参复述')
  assert.equal(harness.started.length, 1)

  const spec = harness.started[0]
  assert.equal(spec.provider, 'spawn')
  assert.equal(spec.delivery, 'parent')
  // 档位前缀只进显示标签；成员名原样交给运行时。
  assert.equal(spec.label, 't1 改 X')
  assert.equal(spec.name, 'reviewer')
  // 宿主把 prompt / parent / agentOptions / cwd / maxDepth 全声明在 spec 顶层，
  // 没有 request 这一层；嵌套构造会让宿主读 spec.parent.id 时崩在 undefined 上。
  assert.deepEqual(spec.prompt, [{ type: 'text', text: '把 X 改掉' }])
  assert.deepEqual(spec.agentOptions, PRIMARY)
  assert.equal(spec.parent, agent)
  assert.equal('request' in spec, false, '不得再塞嵌套的 request 层')
  assert.equal('cwd' in spec, false, '公开参数已移除 cwd，子智能体继承父会话起始目录')
  assert.ok(spec.signal instanceof AbortSignal, '宿主把 signal 声明为必填，缺省要补一个永不中止的')
  assert.equal('maxDepth' in spec, false, '宿主没给 resolveMaxDepth 时不塞一个 undefined 进去')
  // pack 只按调用方工作区路径解析。
  assert.equal(harness.resolvedCalls.at(-1), 'D:\\work\\alpha')

  // 探测收到的正是路由本身，含 reasoningEffort。
  assert.deepEqual(harness.probed, [PRIMARY])

  dispose()
  assert.equal(registered.length, 0)
})

test('省略 name 时不传给运行时，标签仍有档位前缀', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent('D:\\work\\alpha')

  registerTierTool(agent, harness.deps)
  await settle()
  harness.started.length = 0

  const result = await executeOf(registered, 'tier1', { description: '检查登录' }, { agent })
  assert.deepEqual(result, { kind: 'activation', name: 'agent-1' })
  assert.equal(harness.resolvedCalls.at(-1), 'D:\\work\\alpha')
  assert.equal('name' in harness.started[0], false, '省略 name 由运行时分配')
  assert.equal(harness.started[0].label, 't1 检查登录')
})

test('公开 schema 对齐 rc.2：description/name 代替 label/cwd，tier 仍只列可用档', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await settle()

  const { properties, required } = registered[0].parameters
  assert.deepEqual(Object.keys(properties).sort(), ['description', 'name', 'prompt', 'tier'])
  assert.deepEqual(required, ['tier', 'prompt', 'description'])
  assert.equal(properties.tier.enum.length, 1)
  assert.equal(properties.tier.enum[0], 'tier1')
  assert.equal(properties.description.type, 'string')
  assert.match(properties.description.description, /3-5 word.*language of the user's current request/)
  assert.equal(properties.name.type, 'string')
  assert.match(properties.name.description, /Optional short name.*lead is reserved for the root agent.*agent-1, agent-2/)
  assert.match(properties.prompt.description, /does not share this conversation's context/)
  assert.equal('label' in properties, false)
  assert.equal('cwd' in properties, false)
})

test('工具定义：执行宿主无关，输出与官方同形并带展示元数据', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await settle()

  const definition = registered[0]
  assert.equal(definition.host, 'independent')
  assert.equal(definition.isConcurrencySafe(), true)
  assert.deepEqual(definition.output.schema, {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: { type: 'string', const: 'activation' },
      name: { type: 'string' },
    },
    required: ['kind', 'name'],
  })
  const value = { kind: 'activation', name: 'reviewer' }
  assert.deepEqual(definition.output.render({}, value), [{ type: 'text', text: 'started subagent reviewer' }])
  assert.deepEqual(definition.output.presentationMeta({}, value), value)
})

test('宿主解析出的 maxDepth 原样传给 startActivation', async () => {
  const harness = makeHarness({ subagentsReplace: { resolveMaxDepth: () => 0 } })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await settle()
  await executeOf(registered, 'tier1', {}, { agent })

  assert.equal(harness.started[0].maxDepth, 0, 'maxDepth 0 必须真的挡住委派')
})

/* ------------------------------------------------------------------ *
 * 失败一律抛错，不返回成功信封
 * ------------------------------------------------------------------ */

test('tier 不在 pack 里：抛错并列出可用档，不启动', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await assert.rejects(() => executeOf(registered, 'tier4', {}, { agent }), /has no tier tier4.*tier1/)
  assert.equal(harness.started.length, 0)
})

test('非法 tier、空白 prompt、缺少 description、非字符串 name：抛错且不启动', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await assert.rejects(() => executeOf(registered, 'tier9', {}, { agent }), /tier must be one of/)
  await assert.rejects(() => executeOf(registered, 'tier1', { prompt: '   ' }, { agent }), /prompt must not be empty/)
  await assert.rejects(() => executeOf(registered, 'tier1', { description: undefined }, { agent }), /description is required/)
  await assert.rejects(() => executeOf(registered, 'tier1', { name: 42 }, { agent }), /name must be a string/)
  assert.equal(harness.started.length, 0)
})

test('启动返回里没有 name：当作启动失败并抛错', async () => {
  const harness = makeHarness({ activationName: null })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await assert.rejects(() => executeOf(registered, 'tier1', {}, { agent }), /did not return a name/)
  assert.equal(harness.started.length, 1)
})

/* ------------------------------------------------------------------ *
 * 取消信号
 * ------------------------------------------------------------------ */

test('取消信号同时传给路由探测与运行时启动', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()
  registerTierTool(agent, harness.deps)
  await settle()

  const controller = new AbortController()
  const result = await executeOf(registered, 'tier1', {}, { agent, signal: controller.signal })
  assert.equal(result.kind, 'activation')
  assert.equal(harness.probeSignals[0], controller.signal)
  assert.equal(harness.started[0].signal, controller.signal)
})

test('调用前已取消：不探测也不启动', async () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()
  registerTierTool(agent, harness.deps)
  await settle()

  const controller = new AbortController()
  controller.abort(new Error('cancelled-before-start'))
  await assert.rejects(() => executeOf(registered, 'tier1', {}, { agent, signal: controller.signal }), /cancelled-before-start/)
  assert.equal(harness.probed.length, 0)
  assert.equal(harness.started.length, 0)
})

test('探测期间取消：不换备选、不启动', async () => {
  let rejectProbe
  const pending = new Promise((_, reject) => {
    rejectProbe = reject
  })
  const harness = makeHarness({ probe: () => pending })
  const { agent, registered } = makeAgent()
  registerTierTool(agent, harness.deps)
  await settle()

  const controller = new AbortController()
  const running = executeOf(registered, 'tier1', {}, { agent, signal: controller.signal })
  await Promise.resolve()
  assert.equal(harness.probed.length, 1)
  controller.abort(new Error('cancelled-during-probe'))
  rejectProbe(new Error('wire aborted'))
  await assert.rejects(running, /cancelled-during-probe/)
  assert.equal(harness.probed.length, 1, '取消后不得继续探测备选')
  assert.equal(harness.started.length, 0)
})

/* ------------------------------------------------------------------ *
 * 备选前进（spec §6.2：只有确定性失败才换下一条）
 * ------------------------------------------------------------------ */

test('探测同步抛错：换下一条路由，用备选启动', async () => {
  const harness = makeHarness({
    probe: (selection) => {
      if (selection.model === 'deepseek-chat') throw new Error('额度耗尽')
    },
  })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  const result = await executeOf(registered, 'tier1', {}, { agent })

  assert.equal(result.kind, 'activation')
  assert.deepEqual(harness.probed.map((selection) => selection.model), ['deepseek-chat', 'deepseek-reasoner'])
  assert.deepEqual(harness.started[0].agentOptions, FALLBACK)
  assert.ok(harness.warnings.some((message) => /额度耗尽/.test(message)), '失败要留一条 warn')
})

test('探测异步 reject：同样算确定性失败并前进', async () => {
  const harness = makeHarness({
    probe: (selection) => (selection.model === 'deepseek-chat' ? Promise.reject(new Error('适配器未注册')) : undefined),
  })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  const result = await executeOf(registered, 'tier1', {}, { agent })

  assert.equal(result.kind, 'activation')
  assert.deepEqual(harness.started[0].agentOptions, FALLBACK)
})

test('全部探测失败：抛错，文本点名每条路由与次数', async () => {
  const harness = makeHarness({
    probe: () => {
      throw new Error('模型不存在')
    },
  })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await assert.rejects(
    () => executeOf(registered, 'tier1', {}, { agent }),
    (error) => {
      assert.match(error.message, /All 2 routes/)
      assert.match(error.message, /deepseek\/deepseek-chat/)
      assert.match(error.message, /deepseek\/deepseek-reasoner/)
      return true
    },
  )
  assert.equal(harness.started.length, 0)
  assert.ok(harness.warnings.length > 0)
})

test('启动失败：不换备选重试，直接抛错', async () => {
  const harness = makeHarness({ startError: new Error('父 agent 不匹配') })
  const { agent, registered } = makeAgent()

  registerTierTool(agent, harness.deps)
  await assert.rejects(() => executeOf(registered, 'tier1', {}, { agent }), /passed the probe but failed to start.*父 agent 不匹配/)
  assert.equal(harness.started.length, 1, '子任务失败不重跑，也不换模型')
})

/* ------------------------------------------------------------------ *
 * 能力探测（spec §6.4 前三格 + rc.2 depthLimit）
 * ------------------------------------------------------------------ */

test('能力不足：subagents 缺失时返回 null 且不注册', () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()
  const deps = { ...harness.deps, subagents: undefined }

  assert.equal(registerTierTool(agent, deps), null)
  assert.deepEqual(registered, [])

  const support = probeSupport(deps)
  assert.equal(support.subagents, false)
  assert.equal(support.agentOptions, false)
  assert.match(support.reason, /subagents/)
})

test('能力不足：startActivation 不是函数时返回 null', () => {
  const harness = makeHarness({ subagentsReplace: { startActivation: 'not-a-function' } })
  const { agent, registered } = makeAgent()

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  assert.match(probeSupport(harness.deps).reason, /startActivation/)
})

test('能力不足：provider 不支持 agentOptions 时返回 null', () => {
  const harness = makeHarness({
    subagentsReplace: { getProvider: (name) => ({ name, capabilities: { agentOptions: false } }) },
  })
  const { agent, registered } = makeAgent()

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  const support = probeSupport(harness.deps)
  assert.equal(support.subagents, true)
  assert.equal(support.agentOptions, false)
  assert.match(support.reason, /agentOptions/)
})

test('能力不足：解析出数值 maxDepth 但 provider 不支持 depthLimit 时返回 null', () => {
  const harness = makeHarness({
    subagentsReplace: {
      getProvider: (name) => ({ name, capabilities: { agentOptions: true, depthLimit: false } }),
      resolveMaxDepth: () => 2,
    },
  })
  const { agent, registered } = makeAgent()

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  const support = probeSupport(harness.deps)
  assert.equal(support.agentOptions, false)
  assert.match(support.reason, /depthLimit/)
})

test('能力不足：provider 不存在时返回 null', () => {
  const harness = makeHarness({ subagentsReplace: { getProvider: () => undefined } })
  const { agent, registered } = makeAgent()

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  const support = probeSupport(harness.deps)
  assert.equal(support.agentOptions, false)
  assert.match(support.reason, /spawn/)
})

test('能力探测自身抛错：probeSupport 不抛，registerTierTool 返回 null', () => {
  const harness = makeHarness({
    subagentsReplace: {
      getProvider: () => {
        throw new Error('provider 表坏了')
      },
    },
  })
  const { agent, registered } = makeAgent()

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  const support = probeSupport(harness.deps)
  assert.equal(support.agentOptions, false)
  assert.match(support.reason, /provider 表坏了/)
})

test('注册抛错：返回 null 而不是半个工具', () => {
  const harness = makeHarness()
  const registered = []
  const agent = {
    ctx: {
      get: () => ({
        register() {
          throw new Error('重名')
        },
      }),
    },
    session: { header: { cwd: 'D:\\work\\alpha' } },
  }

  assert.equal(registerTierTool(agent, harness.deps), null)
  assert.deepEqual(registered, [])
  assert.ok(harness.warnings.some((message) => /重名/.test(message)))
})

/* ------------------------------------------------------------------ *
 * 描述与枚举
 * ------------------------------------------------------------------ */

test('describeTiers：只列配了首选的档，描述对齐官方的返回名、通知与继续对话语义', () => {
  const resolved = resolvedWith({
    tier1: TIER1,
    tier2: { name: 'Quick', primary: PRIMARY, fallbacks: [] },
    tier3: { name: 'Deep', primary: PRIMARY, fallbacks: [] },
    tier4: { name: 'Heavy', primary: PRIMARY, fallbacks: [] },
  })
  const text = describeTiers(resolved)
  assert.equal(typeof text, 'string')
  assert.match(text, /tier2 \(Quick\)/)
  assert.doesNotMatch(text, /tier9/)
  assert.match(text, /tier1 \(Scout\)/)
  assert.match(text, /returns its result, not its intermediate steps/)
  assert.match(text, /immediately returns its name/)
  assert.match(text, /automatically delivers its completion notice/)
  assert.match(text, /send_message to steer it while running or continue its conversation/)
  assert.match(text, /subagent_fork/)
  assert.doesNotMatch(text, /cwd/)
  assert.doesNotMatch(text, /Parameters:/)
})

test('describeTiers：没有可用档时返回 null', () => {
  assert.equal(describeTiers(resolvedWith({})), null)
  assert.equal(describeTiers(undefined), null)
  assert.equal(describeTiers({ id: 'broken', pack: {}, source: 'builtin', brokenBinding: false, warnings: [] }), null)
})

test('注册后刷新：tier 枚举与描述收敛到该 agent 的实际 pack', async () => {
  const harness = makeHarness({
    tiers: {
      tier1: TIER1,
      tier3: { name: 'Deep', primary: { provider: 'deepseek', model: 'deepseek-chat' }, fallbacks: [] },
    },
  })
  const { agent, registered } = makeAgent('D:\\work\\alpha')

  registerTierTool(agent, harness.deps)
  const definition = registered[0]
  assert.equal(definition.parameters.properties.tier.enum.length, 4, '刷新前先用出厂四档表')

  await settle()

  assert.deepEqual(definition.parameters.properties.tier.enum, ['tier1', 'tier3'])
  assert.match(definition.description, /tier3 \(Deep\)/)
  assert.equal(harness.resolvedCalls.at(-1), 'D:\\work\\alpha')
})

test('注销：dispose 之后工具从作用域移除，重复 dispose 不抛', () => {
  const harness = makeHarness()
  const { agent, registered } = makeAgent()

  const dispose = registerTierTool(agent, harness.deps)
  dispose()
  assert.equal(registered.length, 0)
  dispose()
  assert.equal(registered.length, 0)
})

test('注册全程不抛：取不到 tools 服务时返回 null', () => {
  const harness = makeHarness()
  assert.equal(registerTierTool({ ctx: { get: () => undefined } }, harness.deps), null)
  assert.equal(registerTierTool({}, harness.deps), null)
  assert.equal(registerTierTool(undefined, harness.deps), null)
})
