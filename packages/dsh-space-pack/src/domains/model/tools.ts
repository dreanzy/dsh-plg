/**
 * 档位委派工具 `subagent_tier`（spec §6.2 的五步执行、§6.4 的降级矩阵）。
 *
 * 这一层只做「按档位把独立任务派出去」：解析 pack → 取该档路由链 → 逐条探测
 * `llm.resolveCallConfig` → 通过则 `subagents.startActivation`。探测失败是
 * **确定性失败**，可以前进到备选；子任务自己跑挂了不是确定性失败，不换模型重跑。
 *
 * 与编排层的边界：本文件不 `restrict`、不订阅事件、不注入提示词段。注册成功之后
 * 由编排层决定是否 deny 官方 `subagent`（顺序反过来会让模型完全失去委派能力）。
 *
 * 工具定义不走 `@deepseek-ai/dsh-tools` 的 `defineTool`：那个包不是本包的依赖。这里直接构造
 * 同形状对象（`parameters` 与 `output.schema` 都是原始 JSON Schema），对外契约按
 * ADR-0043 对齐 DSH 0.3.0-rc.2 官方 `subagent`：成员名与显示标签分开、返回激活名、
 * 失败抛错、声明为独立于执行宿主的工具。
 */

import { cwdFromAgent } from '../../core/index.js'
import { TIER_DEFAULT_NAMES, TIER_IDS, isTierId, selectionOf, type Route, type TierId } from './pack.js'
import type { ResolvedPack } from './policy.js'

/**
 * 委派标签的前缀：`t1`…`t4`。
 *
 * 子智能体在会话列表里只显示 label，委派一多就分不出哪条是深算、哪条是侦察。
 * 前缀比档名短，四个并排也不挤。
 */
const TIER_SHORT: Readonly<Record<TierId, string>> = {
  tier1: 't1',
  tier2: 't2',
  tier3: 't3',
  tier4: 't4',
}

/** 工具名。编排层与提示词段都按这个名字引用。 */
export const TIER_TOOL_NAME = 'subagent_tier'

/** 工具描述的 token 预算（spec §6.3）。与段的预算分开断言：两处各有上限。 */
export const TIER_DESCRIPTION_MAX_TOKENS = 200

/**
 * 使用的子智能体 provider。
 *
 * 只有 in-process 的 spawn 后端公布 `capabilities.agentOptions = true`；
 * 跨进程后端一律不支持按档位指定模型（spec §6.4 的降级前提）。
 */
export const TIER_PROVIDER_NAME = 'spawn'

/** 编排层注入的依赖。签名由编排层按此调用，不得改名。 */
export interface TierToolDeps {
  /** 解析 cwd 当前生效的 pack；由编排层注入，测试用替身 */
  resolveFor(cwd: string | null): Promise<ResolvedPack>
  /** 宿主 llm 服务，只用 resolveCallConfig */
  llm: { resolveCallConfig(sel: unknown, signal?: AbortSignal): unknown } | undefined
  /** 宿主 subagents 服务，只用 startActivation 与 providerOf/能力探测 */
  subagents: Record<string, unknown> | undefined
  logger: { warn(message: string): void }
}

/** 能力探测结果。面板按 `subagents` / `agentOptions` 两格置灰或标红。 */
export interface TierSupport {
  readonly subagents: boolean
  readonly agentOptions: boolean
  readonly reason?: string
}

/** provider 上本文件用到的那个字段。 */
interface ProviderLike {
  readonly capabilities?: Record<string, unknown>
}

/** `tools.register()` 的最小面。 */
interface ToolsLike {
  register(definition: unknown): unknown
}

/** `execute(args, exec)` 的 exec 上本文件用到的字段。 */
interface ToolExecLike {
  readonly agent?: unknown
  readonly signal?: AbortSignal
}

/** 工具成功返回。失败一律抛错，由宿主标记为工具失败。 */
interface TierToolResult {
  readonly kind: 'activation'
  readonly name: string
}

/** 一档在描述里的那一行。 */
interface TierEntry {
  readonly id: TierId
  readonly name: string
}

/** 注册后会被异步刷新的一次性状态：`description` 与 `tier` 枚举都从这里读。 */
interface ToolState {
  description: string
  parameters: Record<string, unknown>
}

function warn(deps: TierToolDeps, message: string): void {
  try {
    deps.logger.warn(message)
  } catch {
    // 日志本身坏了也不能让工具注册或执行失败。
  }
}

/* ------------------------------------------------------------------ *
 * 档位目录与描述文本
 * ------------------------------------------------------------------ */

/** 有首选路由的档才进目录。缺省的档不暴露给模型（spec §5）。 */
function catalogOf(resolved: ResolvedPack | undefined): TierEntry[] {
  const tiers = resolved?.pack?.tiers
  const entries: TierEntry[] = []
  for (const id of TIER_IDS) {
    const tier = tiers?.[id]
    if (tier === undefined || tier.primary === undefined) continue
    entries.push({ id, name: tier.name })
  }
  return entries
}

/** 注册那一刻还不知道 pack，先用出厂显示名的四档表顶着，随后由 refreshCatalog 覆盖。 */
function defaultCatalog(): TierEntry[] {
  return TIER_IDS.map((id) => ({ id, name: TIER_DEFAULT_NAMES[id] }))
}

/**
 * 工具描述。
 *
 * 用英文：这段文本会进模型的工具清单，与系统提示词同属「给模型读的正文」，
 * 不随界面语言变。档名来自 pack（出厂是英文），所以整段不会中英混排。
 */
function renderDescription(catalog: readonly TierEntry[]): string {
  const table = catalog.map((entry) => `${entry.id} (${entry.name})`).join(', ')
  return `Delegate a self-contained task to a subagent by difficulty tier; its provider, model, and effort come from the active pack. tier accepts only: ${table}. It offloads independent work without consuming this conversation's context; the subagent returns its result, not its intermediate steps. It starts an independently managed subagent and immediately returns its name. The runtime automatically delivers its completion notice if you are online when it finishes. Use send_message to steer it while running or continue its conversation after it finishes. Always use this for independent tasks; use subagent_fork only when it needs this conversation's context.`
}

/**
 * 工具描述文本（含四档表，只列当前 pack 里配了首选的档）。
 *
 * 无可用档位时返回 `null`：编排层据此不注册工具、不注入提示词段、也不 deny 官方
 * `subagent`——留着官方工具总比让模型彻底不能委派好。
 */
export function describeTiers(resolved: ResolvedPack): string | null {
  try {
    const catalog = catalogOf(resolved)
    return catalog.length === 0 ? null : renderDescription(catalog)
  } catch {
    return null
  }
}

/** 参数 schema：`tier` 的枚举就是当前可用的档。 */
function parametersFor(ids: readonly string[]): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      tier: { type: 'string', enum: [...ids], description: 'Difficulty tier id; see the tier table in the description.' },
      prompt: { type: 'string', description: "The complete, self-contained task for the subagent. It does not share this conversation's context, so include everything it needs." },
      description: { type: 'string', description: "A short (3-5 word) description of the delegated task, for display. Use the language of the user's current request." },
      name: { type: 'string', description: 'Optional short name for the subagent, unique among the subagents you create: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved for the root agent. Omitted names default to agent-1, agent-2, and so on.' },
    },
    required: ['tier', 'prompt', 'description'],
  }
}

/* ------------------------------------------------------------------ *
 * 能力探测
 * ------------------------------------------------------------------ */

function providerOf(subagents: Record<string, unknown>): ProviderLike | undefined {
  const lookup = subagents['getProvider'] ?? subagents['providerOf']
  if (typeof lookup !== 'function') return undefined
  const provider = (lookup as (name: string) => unknown).call(subagents, TIER_PROVIDER_NAME)
  return typeof provider === 'object' && provider !== null ? (provider as ProviderLike) : undefined
}

/**
 * 宿主是否支持档位委派（供面板显示）。
 *
 * 全过才注册：服务存在、`startActivation` 是函数、provider 公布
 * `capabilities.agentOptions === true`，且宿主解析出数值 maxDepth 时 provider 支持 `depthLimit`。
 * 任何一步失败都只返回原因，不抛。
 */
export function probeSupport(deps: TierToolDeps): TierSupport {
  try {
    const subagents = deps.subagents
    if (subagents === undefined || subagents === null) {
      return { subagents: false, agentOptions: false, reason: '子智能体服务未启用（subagents 不存在）' }
    }
    const start = subagents['startActivation']
    if (typeof start !== 'function') {
      return { subagents: false, agentOptions: false, reason: `子智能体服务的 startActivation 不是函数（实际为 ${typeof start}）` }
    }
    let provider: ProviderLike | undefined
    try {
      provider = providerOf(subagents)
    } catch (error) {
      return { subagents: true, agentOptions: false, reason: `查询子智能体 provider 失败：${String(error)}` }
    }
    if (provider === undefined) {
      return { subagents: true, agentOptions: false, reason: `没有注册名为「${TIER_PROVIDER_NAME}」的子智能体 provider` }
    }
    const capabilities = provider.capabilities
    if (capabilities?.['agentOptions'] !== true) {
      return { subagents: true, agentOptions: false, reason: `provider「${TIER_PROVIDER_NAME}」不支持 agentOptions，无法按档位指定模型` }
    }
    const resolveMaxDepth = subagents['resolveMaxDepth']
    if (typeof resolveMaxDepth === 'function') {
      let maxDepth: unknown
      try {
        maxDepth = (resolveMaxDepth as (configured?: unknown) => unknown).call(subagents, undefined)
      } catch (error) {
        return { subagents: true, agentOptions: false, reason: `解析子智能体 maxDepth 失败：${String(error)}` }
      }
      if (typeof maxDepth === 'number' && capabilities?.['depthLimit'] !== true) {
        return { subagents: true, agentOptions: false, reason: `provider「${TIER_PROVIDER_NAME}」不支持 depthLimit，无法执行 maxDepth` }
      }
    }
    return { subagents: true, agentOptions: true }
  } catch (error) {
    return { subagents: false, agentOptions: false, reason: `子智能体能力探测失败：${String(error)}` }
  }
}

/* ------------------------------------------------------------------ *
 * cwd
 * ------------------------------------------------------------------ */

const EMPTY = Symbol('empty')

function readCwd(value: unknown): string | typeof EMPTY | undefined {
  if (typeof value !== 'object' || value === null) return EMPTY
  const cwd = (value as { cwd?: unknown }).cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : EMPTY
}

/**
 * 调用方所属工作区。
 *
 * 宿主没有把 `workingDirectory` 服务交给本工具（依赖面只有四个字段），
 * 所以这里按会话头取：`agent.session.header.cwd` 就是该会话的工作区，创建后不可变。
 */
function callerCwd(agent: unknown): string | null {
  try {
    const fromAgent = cwdFromAgent(agent)
    if (fromAgent !== null) return fromAgent
    const direct = readCwd(agent)
    if (typeof direct === 'string') return direct
    const session = (agent as { session?: unknown } | null | undefined)?.session
    const fromSession = readCwd(session)
    if (typeof fromSession === 'string') return fromSession
    const header = (session as { header?: unknown } | undefined)?.header
    const fromHeader = readCwd(header)
    if (typeof fromHeader === 'string') return fromHeader
    return null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * 执行
 * ------------------------------------------------------------------ */


function routeLabel(route: Route): string {
  return `${route.provider}/${route.model}`
}

/**
 * 探测一条路由是否可用。
 *
 * 没有 llm 服务时跳过探测（返回 `undefined` = 当作可用）：探测不了不等于不可用，
 * 而挡住整条链会让插件在退化环境里彻底失效。
 */
async function probeRoute(deps: TierToolDeps, route: Route, signal: AbortSignal | undefined): Promise<string | undefined> {
  const llm = deps.llm
  if (llm === undefined || llm === null || typeof llm.resolveCallConfig !== 'function') return undefined
  try {
    await llm.resolveCallConfig(selectionOf(route), signal)
    return undefined
  } catch (error) {
    signal?.throwIfAborted()
    return String(error)
  }
}

/**
 * 启动一个子智能体，返回运行时的模型可见成员名。
 *
 * 宿主的 `SubagentActivationSpec` 把 `prompt` / `parent` / `agentOptions` / `cwd` /
 * `maxDepth` 全部声明在 **spec 顶层**（它 `extends Omit<SubagentStartRequest, 'label'|'signal'>`），
 * 没有 `request` 这一层。早期版本按嵌套的 `request` 构造，宿主读 `spec.parent.id` 时
 * 直接崩在 undefined 上——探测通过、启动失败，正是这个形状差异造成的。
 * rc.2 的 `SubagentActivation` 同时返回 `childId` 与 `name`；模型寻址、任务板 owner
 * 都认后者，所以这里只取 `name`。
 */
async function startSubagent(
  deps: TierToolDeps,
  route: Route,
  prompt: string,
  tier: TierId,
  description: string,
  requestedName: string | undefined,
  parent: unknown,
  signal: AbortSignal | undefined,
): Promise<string> {
  const subagents = deps.subagents
  if (subagents === undefined || subagents === null) throw new Error('subagents service unavailable')
  const start = subagents['startActivation']
  if (typeof start !== 'function') throw new Error('subagents.startActivation is not a function')
  // 宿主在 startActivation 里第一件事就是读 `spec.parent.id`。缺了它只会得到
  // 「Cannot read properties of undefined」，定位不到是调用方没给 agent。
  if (parent === undefined || parent === null) {
    throw new Error('subagent_tier requires a live calling agent: exec.agent and the registered agent are both missing')
  }

  const spec: Record<string, unknown> = {
    provider: TIER_PROVIDER_NAME,
    delivery: 'parent',
    prompt: [{ type: 'text', text: prompt }],
    agentOptions: selectionOf(route),
    parent,
    // 宿主把 signal 声明为必填；调用方没给就补一个永不中止的，语义等于「不取消」。
    signal: signal ?? new AbortController().signal,
  }
  if (requestedName !== undefined) spec['name'] = requestedName

  // 宿主默认的递归预算（maxDepth，缺省 1）必须由调用方带上：官方 subagent 工具传
  // resolveMaxDepth 的结果，本工具不传就会绕过它——用户把 maxDepth 设成 0 时，
  // 官方工具拒绝委派，这里照样派出深度 1 的子智能体。
  const resolveMaxDepth = subagents['resolveMaxDepth']
  if (typeof resolveMaxDepth === 'function') {
    const maxDepth = (resolveMaxDepth as (configured?: unknown) => unknown).call(subagents, undefined)
    if (typeof maxDepth === 'number') spec['maxDepth'] = maxDepth
  }
  // 档位前缀只进显示标签；成员名由 name / 运行时分配，两件事不能混。
  const given = description.trim()
  const prefix = TIER_SHORT[tier]
  spec['label'] = given === '' ? prefix : prefix + ' ' + given

  const activation = await (start as (value: unknown) => Promise<unknown>).call(subagents, spec)
  const name = (activation as { name?: unknown } | null | undefined)?.name
  if (typeof name !== 'string' || name === '') throw new Error('startActivation did not return a name')
  return name
}

async function runTool(
  rawArgs: unknown,
  exec: ToolExecLike | undefined,
  registeredAgent: unknown,
  deps: TierToolDeps,
): Promise<TierToolResult> {
  const args = (typeof rawArgs === 'object' && rawArgs !== null ? rawArgs : {}) as Record<string, unknown>
  const tierArg = typeof args['tier'] === 'string' ? args['tier'] : ''
  const signal = exec?.signal
  signal?.throwIfAborted()

  if (!isTierId(tierArg)) {
    throw new Error(`tier must be one of ${TIER_IDS.join(' / ')}; got "${tierArg}".`)
  }
  const prompt = typeof args['prompt'] === 'string' ? args['prompt'] : ''
  if (prompt.trim() === '') {
    throw new Error('prompt must not be empty: the subagent cannot see this conversation, so it needs a complete description.')
  }
  if (typeof args['description'] !== 'string') {
    throw new Error('description is required: pass a 3-5 word display label for the delegated task.')
  }
  const description = args['description']
  if (args['name'] !== undefined && typeof args['name'] !== 'string') {
    throw new Error('name must be a string when provided.')
  }
  const requestedName = args['name'] as string | undefined

  if (typeof deps.resolveFor !== 'function') throw new Error('pack resolution unavailable (resolveFor not injected).')

  const agent = exec?.agent ?? registeredAgent
  let resolved: ResolvedPack
  try {
    // pack 只按调用方会话的工作区路径求值；子智能体目录由运行时从父会话继承。
    resolved = await deps.resolveFor(callerCwd(agent))
  } catch (error) {
    throw new Error(`Failed to resolve pack; subagent not started: ${String(error)}`)
  }

  const tier = resolved?.pack?.tiers?.[tierArg]
  if (tier === undefined || tier.primary === undefined) {
    const available = catalogOf(resolved).map((entry) => `${entry.id} (${entry.name})`).join(', ') || '(none)'
    throw new Error(`Pack "${resolved?.id ?? '?'}" has no tier ${tierArg}; available tiers: ${available}.`)
  }

  if (deps.llm === undefined || deps.llm === null) {
    warn(deps, 'subagent_tier：llm 服务不可用，跳过路由探测，直接用该档首选启动')
  }

  const chain: Route[] = [tier.primary, ...tier.fallbacks]
  const failures: string[] = []
  for (const route of chain) {
    signal?.throwIfAborted()
    const probeError = await probeRoute(deps, route, signal)
    signal?.throwIfAborted()
    if (probeError !== undefined) {
      failures.push(`${routeLabel(route)}（${probeError}）`)
      warn(deps, `subagent_tier：档 ${tierArg} 的路由 ${routeLabel(route)} 探测失败，试下一条：${probeError}`)
      continue
    }
    let name: string
    try {
      name = await startSubagent(deps, route, prompt, tierArg, description, requestedName, agent, signal)
    } catch (error) {
      warn(deps, `subagent_tier：档 ${tierArg} 用 ${routeLabel(route)} 启动失败：${String(error)}`)
      if (signal?.aborted) throw error
      throw new Error(`Tier ${tierArg} route ${routeLabel(route)} passed the probe but failed to start: ${String(error)}. Per policy, no fallback retry.`)
    }
    return { kind: 'activation', name }
  }

  const tried = failures.length === 0 ? '（无可尝试的路由）' : failures.join('；')
  throw new Error(`All ${String(chain.length)} routes for tier ${tierArg} are unavailable; subagent not started: ${tried}`)
}

/* ------------------------------------------------------------------ *
 * 注册
 * ------------------------------------------------------------------ */

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', const: 'activation' },
    name: { type: 'string' },
  },
  required: ['kind', 'name'],
}

function toolsOf(agent: unknown): ToolsLike | null {
  const ctx = (agent as { ctx?: unknown } | null | undefined)?.ctx
  if (typeof ctx !== 'object' || ctx === null) return null
  const get = (ctx as { get?: unknown }).get
  if (typeof get !== 'function') return null
  const tools = (get as (name: string) => unknown).call(ctx, 'tools')
  if (typeof tools !== 'object' || tools === null) return null
  if (typeof (tools as { register?: unknown }).register !== 'function') return null
  return tools as ToolsLike
}

/** 注册成功后刷新描述与 tier 枚举；失败只 warn，沿用出厂四档表。 */
async function refreshCatalog(
  state: ToolState,
  deps: TierToolDeps,
  agent: unknown,
  isDisposed: () => boolean,
): Promise<void> {
  try {
    if (typeof deps.resolveFor !== 'function') return
    const resolved = await deps.resolveFor(callerCwd(agent))
    if (isDisposed()) return
    const catalog = catalogOf(resolved)
    if (catalog.length === 0) {
      warn(deps, 'subagent_tier：当前 pack 没有任何档位配置，工具虽已注册但调用都会返回错误')
      return
    }
    state.description = renderDescription(catalog)
    state.parameters = parametersFor(catalog.map((entry) => entry.id))
  } catch (error) {
    warn(deps, `subagent_tier：描述刷新失败，沿用出厂四档表：${String(error)}`)
  }
}

/**
 * 注册到该 agent 作用域。返回 disposer；能力不足返回 `null`（不抛）。
 *
 * 注册是同步的，而 pack 解析是异步的，所以描述与 `tier` 枚举先给出厂四档表，
 * 注册后立刻异步刷新成该 agent 实际 pack 的档位。调用方应当先用 `describeTiers`
 * 判断「有没有可用档」，没有就不调用本函数——注册之后再撤销，会让已经 deny 掉
 * 官方 `subagent` 的模型两个工具都没有。
 */
export function registerTierTool(
  agent: unknown,
  deps: TierToolDeps,
  known?: TierSupport,
): (() => void) | null {
  try {
    // 编排层在调用前已经探测过一次（它还要拿结果做降级判断）。传进来就复用，
    // 免得同一个 agent 上跑两遍 provider 查询；不传时自行探测，保持单独可调用。
    const support = known ?? probeSupport(deps)
    if (!support.subagents || !support.agentOptions) {
      warn(deps, `subagent_tier 未注册：${support.reason ?? '宿主不支持档位委派'}`)
      return null
    }

    const tools = toolsOf(agent)
    if (tools === null) {
      warn(deps, 'subagent_tier 未注册：agent.ctx 里取不到 tools 服务')
      return null
    }

    const state: ToolState = {
      description: renderDescription(defaultCatalog()),
      parameters: parametersFor([...TIER_IDS]),
    }

    let disposed = false
    const definition = {
      name: TIER_TOOL_NAME,
      // 委派由宿主进程内的 subagents 服务完成，不依赖这次调用指向哪个执行宿主。
      host: 'independent',
      get description(): string {
        return state.description
      },
      get parameters(): Record<string, unknown> {
        return state.parameters
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (_args: unknown, value: TierToolResult) => [{ type: 'text', text: `started subagent ${value.name}` }],
        presentationMeta: (_args: unknown, value: TierToolResult) => ({ kind: value.kind, name: value.name }),
      },
      isConcurrencySafe: () => true,
      async execute(rawArgs: unknown, exec?: ToolExecLike): Promise<TierToolResult> {
        return await runTool(rawArgs, exec, agent, deps)
      },
    }

    let unregister: () => void
    try {
      const result = tools.register(definition)
      unregister = typeof result === 'function' ? (result as () => void) : () => {}
    } catch (error) {
      warn(deps, `subagent_tier 注册失败，未注册任何工具：${String(error)}`)
      return null
    }

    void refreshCatalog(state, deps, agent, () => disposed)

    return () => {
      disposed = true
      try {
        unregister()
      } catch (error) {
        warn(deps, `subagent_tier 注销失败：${String(error)}`)
      }
    }
  } catch (error) {
    warn(deps, `subagent_tier 注册过程异常，未注册任何工具：${String(error)}`)
    return null
  }
}
