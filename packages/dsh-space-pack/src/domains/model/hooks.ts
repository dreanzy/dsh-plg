/**
 * 编排层：把三个纯模块接到宿主上（spec §6.1）。
 *
 * 这一层只做四件事：读会话身份、按 cwd 求值 pack、按固定顺序落三条副作用、
 * 登记释放器。所有判定都不在这里——档位、描述、段文本、路由由纯模块给。
 *
 * 顺序是硬约束（spec §6.1）：**先注册工具，注册成功才 deny 官方 subagent，再注入段**。
 * 反过来一旦注册失败，模型会两个工具都没有，彻底失去委派能力。
 *
 * 失败一律只 `logger.warn` 并留一条 `lastError`：`agent/created` 是 serial 派发，
 * 监听器抛错会让会话创建失败。
 */

import { createAgentLifecycle, cwdFromAgent } from '../../core/index.js'
import { loadState, resolve, type ResolvedPack, type PackPathOptions } from './policy.js'
import { selectionOf } from './pack.js'
import {
  delegationSection,
  resolvePrompt,
  TEAM_SECTION_NAME,
  TEAM_SECTION_ORDER,
  TEAM_SECTION_TEXT,
  type PromptText,
} from './prompt.js'
import type { SupportView } from './routes.js'
import { TIER_PROVIDER_NAME, describeTiers, probeSupport, registerTierTool, type TierToolDeps } from './tools.js'

/**
 * 被屏蔽的官方工具名。
 *
 * 只有 `subagent_tier` 注册成功才 deny 它：留着官方工具，模型至少还能委派。
 */
const SUBAGENT_TOOL = 'subagent'

/**
 * 「这个会话已经开过轮次」的标记事件。
 *
 * `turn/start` 是每轮必写的第一条，宿主自己的 blank 投影就用它；
 * `request/header` 在真正发出模型请求时写。任一出现就不再是空白会话。
 * 取并集是为了盖住"消息发了、请求没出去"的那种会话。
 */
const CONTENT_MARKERS: readonly string[] = ['turn/start', 'request/header']

/**
 * 委派段的顺序值。
 *
 * 官方 `TOOL_SUBAGENT` 是 2800（那段「Start independent delegations using subagent_fork」），
 * 取 2850 让本段紧跟在它之后：既不与内置值冲突，又能在模型读到官方推荐后立刻被纠正。
 */
const DELEGATION_SECTION_ORDER = 2850

/* ------------------------------------------------------------------ *
 * 宿主面：只声明用到的形状
 * ------------------------------------------------------------------ */

/** 宿主 ctx 的最小面：订阅、纳管、取服务、记日志。 */
export interface PluginContext {
  on(event: string, listener: (...args: never[]) => unknown): () => void
  effect(callback: () => unknown): unknown
  get(name: string): unknown
  logger: { info(message: string): void; warn(message: string): void }
}

/** `agent/session` 上本模块用到的面。 */
interface SessionLike {
  readonly seq?: number
  readonly header?: { readonly cwd?: string; readonly origin?: string }
  /** 物化全部事件。0.2.2 仍导出；新建会话时前置只有几条，成本可忽略。 */
  snapshotEvents?(): unknown
  /** 老宿主没有 snapshotEvents 时的回退。 */
  eventAt?(seq: number): unknown
}

/** `agent/model` 上本模块用到的面。入参交给 `selectionOf` 组装，这里只要求能调用。 */
interface ModelLike {
  select?(selection: unknown): void
}

/** `agent/created` 负载里的 Agent，只取本模块用到的字段。 */
interface AgentLike {
  readonly id: string
  readonly ctx: { get(name: string): unknown } | undefined
  readonly session: SessionLike
  readonly model: ModelLike | undefined
  /** 宿主给出的对象本体。`registerTierTool` 要原始对象去取 `agent.ctx.get('tools')`。 */
  readonly raw: unknown
}

/** 一个 agent 上由本插件登记的释放器。 */
interface AgentState {
  readonly id: string
  /**
   * 工具注销、restrict 释放、段释放，按登记顺序。
   *
   * 只在 `agent/disposed` 与插件卸载时统一调用。**不做重算撤销**：
   * 撤销工具之后再 deny 会撞车，模型会完全没有委派能力（spec §6.1）。
   */
  readonly disposers: Array<() => void>
  /** 最近一次求值得到的 pack 与提示词；provider 晚到时靠它们重挂，不必重新读盘。 */
  resolved?: ResolvedPack
  prompt?: PromptText
  /** 当前是否已由档位工具接管；provider-removed 后清零，等 provider-added 再挂。 */
  tierMounted: boolean
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asAgentLike(value: unknown): AgentLike | null {
  const record = asRecord(value)
  if (record === null) return null
  const session = asRecord(record['session'])
  if (session === null) return null
  const id = record['id']
  if (typeof id !== 'string' || id === '') return null

  const ctx = record['ctx']
  const model = asRecord(record['model'])
  return {
    id,
    ctx:
      typeof ctx === 'object' && ctx !== null && typeof (ctx as { get?: unknown }).get === 'function'
        ? (ctx as { get(name: string): unknown })
        : undefined,
    session: session as unknown as SessionLike,
    model: model === null ? undefined : (model as unknown as ModelLike),
    raw: value,
  }
}

/** 会话的创建目录。空串按缺失处理：没有目录就没有工作区层。 */
function cwdOf(agent: AgentLike): string | null {
  return cwdFromAgent(agent)
}


/* ------------------------------------------------------------------ *
 * 句柄
 * ------------------------------------------------------------------ */

export interface HooksHandle {
  /** 插件重载后补施加：已有会话不会再收到 `agent/created`。 */
  bootstrap(): Promise<void>
  /** 按当前域开关重新落地：开着补施加，关着释放已登记的工具与段。 */
  reapply(): Promise<void>
  /** 切 pack 之后把空白会话的模型位改成新路由；有轮次的会话不动。 */
  refreshBlankSessions(): Promise<void>
  /** 退订全部事件并释放全部登记项。幂等。 */
  stopAll(): void
  /** 面板用的两格探测结果。 */
  support(): SupportView
  /** 最近一次失败原因（含原始错误文本）；成功后不清空，供面板显示。 */
  lastError(): string | undefined
}

export interface HooksOptions {
  /** 全局层根目录；只给测试用，生产路径走 `dshHomePath`。 */
  readonly home?: string
  /** 域开关：返回 false 时不接管新建会话，并撤掉已注入的工具与段。 */
  readonly enabled?: () => boolean
}

/* ------------------------------------------------------------------ *
 * 安装
 * ------------------------------------------------------------------ */

/**
 * 装好两个监听器。
 *
 * 订阅 `agent/created` / `agent/disposed` 管每个会话的施加与释放，另订阅
 * `subagent/provider-added` / `provider-removed` 跟着 spawn 的存亡挂起或重挂档位资源。
 * `agent/created` 是 serial 派发，必然早于该 agent 的首次装配，不需要 `agent/pre-step` 每步重算。
 */
export function installHooks(ctx: PluginContext, options: HooksOptions = {}): HooksHandle {
  const pathOptions: PackPathOptions = options.home === undefined ? {} : { home: options.home }
  /** 域开关：缺省视为启用。 */
  const isEnabled = options.enabled ?? (() => true)
  /** 降级提示只打一次：这些分支每次建会话都会走到，逐次刷日志没有信息量。 */
  const warned = new Set<string>()

  /** 宿主是否支持过 `tools.restrict`。一旦确认支持就不再回退。 */
  let restrictFound = false
  /** 最近一次按 agent 作用域做的能力探测：`support()` 在根作用域拿不到 subagents，只能沿用它的结论。 */
  let lastProbe: ReturnType<typeof probeSupport> | undefined
  let lastErrorText: string | undefined

  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return
    warned.add(key)
    ctx.logger.warn('model-pack: ' + message)
  }

  const recordFailure = (agentId: string, error: unknown): void => {
    lastErrorText = 'agent=' + agentId + ' 施加失败：' + String(error)
    ctx.logger.warn('model-pack: ' + lastErrorText)
  }

  /** 撤掉一个 agent 的档位工具、对官方工具的屏蔽与两段提示词；释放失败只 warn。 */
  const releaseTier = (state: AgentState): void => {
    state.tierMounted = false
    for (const dispose of state.disposers.splice(0)) {
      try {
        dispose()
      } catch (error) {
        ctx.logger.warn(`model-pack: 释放档位委派资源失败（agent=${state.id}）：${String(error)}`)
      }
    }
  }

  /** 根 ctx 上的服务。取不到或取值抛错都按「没有」处理。 */
  const serviceOf = (name: string): Record<string, unknown> | undefined => {
    try {
      return asRecord(ctx.get(name)) ?? undefined
    } catch {
      return undefined
    }
  }

  /** agent 作用域的服务。`restrict()` 与 `section()` 都必须用作用域实例。 */
  const scopedService = (agent: AgentLike, name: string): Record<string, unknown> | undefined => {
    if (agent.ctx === undefined) return undefined
    try {
      return asRecord(agent.ctx.get(name)) ?? undefined
    } catch {
      return undefined
    }
  }

  /**
   * 该 agent 所在的子智能体树是否开了团队模式。
   *
   * 团队开关挂在 root session 的 projection 上（`agentTeams.isEnabled`），不是工作区维度，
   * 所以只能按 agent 现问，不能按 pack 求值。取不到服务或调用抛错一律当「没开」：
   * 团队段只是纠偏，缺了不影响委派本身。
   */
  const teamEnabled = (agent: AgentLike): boolean => {
    // `agentTeams` 是根级服务（TeamService.inject 里没有 scope 限定），不像 `subagents`
    // 那样挂在 delegation 组上。先问 agent 作用域，取不到再回退根 ctx——两处都试，
    // 免得宿主哪天把它挪进 preset 作用域时静默失效。
    const teams = scopedService(agent, 'agentTeams') ?? serviceOf('agentTeams')
    const isEnabled = teams?.['isEnabled']
    if (typeof isEnabled !== 'function') return false
    try {
      return (isEnabled as (value: unknown) => unknown).call(teams, agent.raw) === true
    } catch {
      return false
    }
  }

  /**
   * 三种依赖在这里现组，每次重新取、不缓存——宿主 HMR 换服务后旧引用会指向死对象。
   *
   * `subagents` **必须从 agent 作用域取**：它由 delegation 组挂载，属于 preset/agent
   * 作用域，根 ctx 上根本没有。用根 ctx 取只会永远拿到 undefined，表现为
   * 「子代理插件明明装了，档位工具却从不注册、编排段从不注入」。
   */
  const tierDeps = (agent: AgentLike): TierToolDeps => ({
    resolveFor: async (cwd) => resolve(await loadState(cwd, pathOptions), cwd),
    llm: (scopedService(agent, 'llm') ?? serviceOf('llm')) as unknown as TierToolDeps['llm'],
    subagents: scopedService(agent, 'subagents') as unknown as TierToolDeps['subagents'],
    logger: { warn: (message: string) => ctx.logger.warn('model-pack: ' + message) },
  })

  /* ---------------------------------------------------------------- *
   * 会话路由（spec §6.1 第 1 步）
   * ---------------------------------------------------------------- */

  /**
   * 会话是否还是空白会话：没开过任何一轮，也没发过请求。
   *
   * 不能用 `model/selection` 当判据：宿主在**创建会话时**就写了一条初始选择
   * （实测序列 `session → permission/preset → sandbox/mode → approval/policy →
   * model/selection → agent/inbox/spliced → turn/start`），值就是当时的默认模型。
   * 把它当成「用户已经选过」，pack 对每个新建会话都不生效——正是最难看出来的那类 bug。
   *
   * 读不到事件接口时按「不是空白」处理：宁可少改一个会话，也不误改用户正在用的。
   * 兜底还有 select 自身的幂等短路（同一路由不会重复记录）。
   */
  const isBlank = (agent: AgentLike): boolean => {
    const session = agent.session
    const marks = (event: unknown): boolean => {
      const type = asRecord(event)?.['type']
      return typeof type === 'string' && CONTENT_MARKERS.includes(type)
    }

    if (typeof session.snapshotEvents === 'function') {
      let events: unknown
      try {
        events = session.snapshotEvents()
      } catch (error) {
        warnOnce('session-read', '读取会话事件失败，本轮不改模型：' + String(error))
        return false
      }
      if (Array.isArray(events)) return !events.some(marks)
    }

    const at = session.eventAt
    const length = session.seq
    if (typeof at === 'function' && typeof length === 'number') {
      for (let seq = 0; seq < length; seq += 1) {
        try {
          if (marks(at.call(session, seq))) return false
        } catch {
          return false
        }
      }
      return true
    }

    return false
  }

  /** 按 pack 的会话路由给 agent 换模型。返回是否真的施加过。 */
  const applySessionRoute = (agent: AgentLike, resolved: ResolvedPack): boolean => {
    const route = resolved.pack.session
    if (route === undefined) return false
    // 有内容的会话不归插件管：模型选择已经写在它自己的日志里。
    if (!isBlank(agent)) return false
    const select = agent.model?.select
    if (typeof select !== 'function') {
      warnOnce('no-select', '宿主的 agent.model.select 不可用，会话路由未注入')
      return false
    }
    try {
      select.call(agent.model, selectionOf(route))
      return true
    } catch (error) {
      // 失败要落到面板上：用户以为改成功了、模型却没变，是这类问题里最难查的一种。
      lastErrorText = 'agent=' + agent.id + ' 会话路由施加失败：' + String(error)
      ctx.logger.warn('model-pack: ' + lastErrorText)
      return false
    }
  }

  /* ---------------------------------------------------------------- *
   * 档位与段（spec §6.1 第 2、3 步）
   * ---------------------------------------------------------------- */

  /**
   * 注册 `subagent_tier`、deny 官方 `subagent`、注入委派段。
   *
   * 三者的依赖方向是单向的：没有可用档位就什么都不做；注册返回 null（能力不足、
   * 重名、取不到 tools）就既不 deny 也不注入——段里提到的工具必须真的存在。
   */
  const applyTierAndSection = (
    agent: AgentLike,
    resolved: ResolvedPack,
    prompt: PromptText,
    state: AgentState,
  ): void => {
    if (state.tierMounted) return
    // 这几条失败路径都把原因写进 lastErrorText：面板上能直接看到「为什么没注入」，
    // 而不是只看到工具凭空消失。排障时最贵的一步永远是「不知道哪一步没走通」。
    // 没有可用档位是正常状态，不是施加失败：不写 lastError，否则面板会一直挂着
    // 一条假故障（lastError 成功后也不清空），真故障就混在里面看不出来了。
    if (describeTiers(resolved) === null) return
    const deps = tierDeps(agent)
    const support = probeSupport(deps)
    // 面板的 support() 在根作用域上取不到 subagents，只能沿用它。
    lastProbe = support
    if (!support.subagents || !support.agentOptions) {
      lastErrorText = '档位工具未注册：' + (support.reason ?? '宿主不支持按档位指定模型')
      return
    }

    const disposeTool = registerTierTool(agent.raw, deps, support)
    if (disposeTool === null) {
      lastErrorText = '档位工具未注册：能力探测通过，但注册被宿主拒绝（详见日志）'
      return
    }
    state.disposers.push(disposeTool)
    state.tierMounted = true

    const tools = scopedService(agent, 'tools')
    const restrict = tools?.['restrict']
    if (typeof restrict === 'function') {
      restrictFound = true
      try {
        const disposeRestrict = (restrict as (filter: { deny: readonly string[] }) => unknown).call(tools, {
          deny: [SUBAGENT_TOOL],
        })
        if (typeof disposeRestrict === 'function') state.disposers.push(disposeRestrict as () => void)
      } catch (error) {
        // 官方工具名可能不在该 agent 的清单里（宿主对整批校验，一个未知名会让全部失败）。
        // 这里不重试也不回滚已注册的工具：功能少了屏蔽，比少了委派好。
        warnOnce('restrict', '屏蔽官方 subagent 失败，模型可能绕过档位：' + String(error))
      }
    } else {
      warnOnce('no-restrict', '宿主没有 tools.restrict()，subagent_tier 已注册但官方 subagent 未被屏蔽')
    }

    const section = delegationSection(resolved, prompt)
    if (section === null) return
    const promptService = scopedService(agent, 'systemPrompt')
    const addSection = promptService?.['section']
    if (typeof addSection !== 'function') {
      warnOnce('no-prompt', '宿主没有 systemPrompt.section()，委派段未注入')
      return
    }
    try {
      const disposeSection = (addSection as (value: unknown) => unknown).call(promptService, {
        name: section.name,
        order: DELEGATION_SECTION_ORDER,
        text: section.text,
      })
      if (typeof disposeSection === 'function') state.disposers.push(disposeSection as () => void)
    } catch (error) {
      warnOnce('section', '注入委派段失败：' + String(error))
    }

    // 团队纠偏段：官方 team:policy（order 600）让模型用 subagent 派成员，而上面刚 deny 了它。
    // 只在团队真的开启时非空；关闭时返回空串，宿主 renderPrompt 会把空段丢掉，不占 token。
    try {
      const disposeTeam = (addSection as (value: unknown) => unknown).call(promptService, {
        name: TEAM_SECTION_NAME,
        order: TEAM_SECTION_ORDER,
        text: () => (teamEnabled(agent) ? TEAM_SECTION_TEXT : ''),
      })
      if (typeof disposeTeam === 'function') state.disposers.push(disposeTeam as () => void)
    } catch (error) {
      warnOnce('team-section', '注入团队纠偏段失败：' + String(error))
    }
  }

  /* ---------------------------------------------------------------- *
   * 施加
   * ---------------------------------------------------------------- */

  /**
   * 一个 agent 的完整施加。
   *
   * `applySessionRoute` 为假时只做工具与段：恢复的会话与重载后的补施加都不该改写
   * 用户选过的模型（spec §6.1、§6.5）。
   */
  const applyOne = async (
    agent: AgentLike,
    state: AgentState,
    options: { rewriteSelection: boolean },
  ): Promise<void> => {
    // 域被关掉：撤掉该 agent 上已注入的工具与段，并忘掉这份记账；
    // 重开时由 reapply 走 bootstrap 重新施加。会话里已写过的模型路由不回滚——
    // 那是用户/会话历史的一部分，不是本域还活着的副作用。
    //
    // 必须连表项一起忘掉：留着的话重开时 `prepare` 看到「已有」就跳过，已有会话
    // 永远补不回来。
    if (!isEnabled()) {
      lifecycle.release(agent.id)
      return
    }
    const cwd = cwdOf(agent)
    if (cwd === null) {
      warnOnce('no-cwd', 'agent 缺少 cwd，按空 pack 运行')
      return
    }
    const loaded = await loadState(cwd, pathOptions)
    // 读盘期间该 agent 可能已被销毁（`disposed` 先删了表项）。此时再注册工具或注入段，
    // disposer 会挂到一个已删除的 state 上，永不释放。校验身份，不等就放弃。
    if (lifecycle.stateOf(agent.id) !== state) return
    const resolved = resolve(loaded, cwd)
    // 提示词覆盖随 loadState 一起读上来；合并是纯函数，不额外碰盘。
    const prompt = resolvePrompt(loaded.prompts)
    state.resolved = resolved
    state.prompt = prompt
    if (options.rewriteSelection) applySessionRoute(agent, resolved)
    applyTierAndSection(agent, resolved, prompt, state)
  }

  /**
   * per-agent 生命周期。编排在 `src/core/lifecycle.ts`，这里只交本域的落地与撤销。
   *
   * 三条纪律留在这里：
   * - 重复 `created` 直接跳过（再施加一次会撞工具重名，第二次注册失败、disposers 为空，
   *   却把第一次登记的释放器覆盖掉）；
   * - 子智能体不碰；
   * - 只有新建的会话改写路由，补施加与重算都不碰（已有会话的模型是用户的选择）。
   */
  const lifecycle = createAgentLifecycle<AgentLike, AgentState>({
    name: 'model-pack',
    logger: ctx.logger,
    agents: () => serviceOf('agents'),
    agentOf: (payload) => {
      const record = asRecord(payload)
      if (record === null) {
        warnOnce('payload', 'agent/created 负载形状不符，跳过')
        return null
      }
      const agent = asAgentLike(record['agent'])
      if (agent === null) warnOnce('payload', 'agent/created 负载缺少 agent，跳过')
      return agent
    },
    prepare: (agent, has) => {
      // 插件重载时 bootstrap 可能已经为同一 agent 建过 state：再施加一次会撞工具重名。
      if (has(agent.id)) return null
      // 子智能体的路由由父级在创建前捕获，这里插手会与 dsh-subagent 打架。
      if (agent.session.header?.origin === 'subagent') return null
      return { id: agent.id, disposers: [], tierMounted: false }
    },
    apply: async (state, agent, origin) => {
      try {
        // 创建与恢复一视同仁地重挂工具与段；只有**新建**的会话改写路由。
        await applyOne(agent, state, { rewriteSelection: origin === 'created' })
      } catch (error) {
        // 事件监听器抛错会让会话创建失败（宿主红线），所以在域内就吞掉，并把原因
        // 留给面板（`lastError`）。
        recordFailure(agent.id, error)
      }
    },
    dispose: (state) => releaseTier(state),
  })

  /* ---------------------------------------------------------------- *
   * 生命周期
   * ---------------------------------------------------------------- */

  const providerNameOf = (payload: unknown): string | undefined => {
    if (typeof payload === 'string') return payload
    if (typeof payload !== 'object' || payload === null) return undefined
    const name = (payload as { name?: unknown }).name
    return typeof name === 'string' ? name : undefined
  }

  /** spawn 晚于会话注册：给所有已装配的 agent 补挂档位工具、屏蔽与提示段。 */
  const onProviderAdded = (payload: unknown): void => {
    if (providerNameOf(payload) !== TIER_PROVIDER_NAME) return
    try {
      if (!isEnabled()) return
      for (const state of lifecycle.values()) {
        const agent = lifecycle.agentOfId(state.id)
        if (agent === undefined || state.resolved === undefined || state.prompt === undefined) continue
        try {
          applyTierAndSection(agent, state.resolved, state.prompt, state)
        } catch (error) {
          recordFailure(state.id, error)
        }
      }
    } catch (error) {
      // provider 事件可能发生在子代理注册路径上；失败只记录，不影响其他 agent。
      ctx.logger.warn('model-pack: 处理 subagent/provider-added 失败：' + String(error))
    }
  }

  /** spawn 被注销或热替换：撤掉档位资源，官方 subagent 恢复可用；等再次 added 重挂。 */
  const onProviderRemoved = (payload: unknown): void => {
    if (providerNameOf(payload) !== TIER_PROVIDER_NAME) return
    lastProbe = { subagents: true, agentOptions: false, reason: `provider「${TIER_PROVIDER_NAME}」已注销，档位委派暂停` }
    try {
      for (const state of lifecycle.values()) releaseTier(state)
    } catch (error) {
      ctx.logger.warn('model-pack: 处理 subagent/provider-removed 失败：' + String(error))
    }
  }

  const offs: Array<() => void> = []
  // 事件名必须带斜杠，与宿主 emit 的字符串逐字一致；写成点号不会报错，也永远不会被调用。
  try {
    offs.push(ctx.on('agent/created', lifecycle.created))
    offs.push(ctx.on('agent/disposed', lifecycle.disposed))
    offs.push(ctx.on('subagent/provider-added', onProviderAdded))
    offs.push(ctx.on('subagent/provider-removed', onProviderRemoved))
  } catch (error) {
    ctx.logger.warn('model-pack: 订阅宿主事件失败，pack 绑定或档位工具生命周期可能不生效：' + String(error))
  }

  const stopAll = (): void => {
    for (const off of offs.splice(0)) {
      try {
        off()
      } catch {
        // 退订失败不影响后续释放。
      }
    }
    lifecycle.releaseAll()
  }

  /**
   * 用户改了 pack：把所有空白会话的模型位改成新求值出来的路由。
   *
   * 不筛选命令：判定只有一条——求值出来的会话路由与当前选择不同（select 自己幂等短路），
   * 且该会话仍是空白。做命令白名单会漏掉"改 default pack 的会话路由"这类间接触发。
   * 读盘按 cwd 去重：一次保存最多读几份 packs.json。
   */
  const refreshBlankSessions = async (): Promise<void> => {
    let list: unknown[] = []
    try {
      const agents = serviceOf('agents')
      const raw = typeof agents?.['list'] === 'function' ? (agents['list'] as () => unknown).call(agents) : []
      list = Array.isArray(raw) ? raw : []
    } catch {
      return
    }

    const resolvedByCwd = new Map<string, ResolvedPack>()
    for (const entry of list) {
      let agent: AgentLike | null = null
      try {
        agent = asAgentLike(entry)
        if (agent === null) continue
        if (agent.session.header?.origin === 'subagent') continue
        const cwd = cwdOf(agent)
        if (cwd === null) continue
        // 不在这里预检 isBlank：applySessionRoute 内部已有同一判定，且它是
        // onCreated 路径的通用守卫。预检只省一次读盘，却多付一次全量事件快照。
        let resolved = resolvedByCwd.get(cwd)
        if (resolved === undefined) {
          resolved = resolve(await loadState(cwd, pathOptions), cwd)
          resolvedByCwd.set(cwd, resolved)
        }
        applySessionRoute(agent, resolved)
      } catch (error) {
        lastErrorText = 'agent=' + (agent?.id ?? '?') + ' 切 pack 后重施加失败：' + String(error)
        ctx.logger.warn('model-pack: ' + lastErrorText)
      }
    }
  }

  const support = (): SupportView => {
    let restrict = restrictFound
    if (!restrict) {
      const root = serviceOf('tools')
      restrict = typeof root?.['restrict'] === 'function'
    }
    // support() 在根作用域上，拿不到 subagents；沿用最近一次按 agent 作用域做的探测。
    //
    // 没有历史探测时按「可用」放行，而不是「不可用」：面板拿这一格决定是否禁用
    // 档位编辑，判成 false 会让用户「没开会话就配不了 pack」。真正的可用性在
    // agent/created 时按会话判断，那时才是唯一有意义的时点。
    const probe = lastProbe ?? { subagents: true, agentOptions: true }
    return {
      // 第一格是「档位委派能不能工作」：服务在但 provider 不支持 agentOptions 时同样不可用。
      subagents: probe.subagents && probe.agentOptions,
      restrict,
      ...(probe.reason === undefined ? {} : { reason: probe.reason }),
    }
  }

  return {
    // 插件重载后补一次施加：已有会话不会再收到 `agent/created`，不补的话它们会一直没有
    // `subagent_tier` 与委派段。编排在 core 的 `lifecycle`。
    bootstrap: () => lifecycle.bootstrap(),
    /** 按当前开关重新落地：开着就补施加，关着就把已登记的全部释放。 */
    async reapply() {
      if (isEnabled()) {
        // 只补新增：已有会话的模型是用户的选择，插件无权改写。
        await lifecycle.bootstrap()
        return
      }
      lifecycle.releaseAll()
    },
    refreshBlankSessions,
    stopAll,
    support,
    lastError: () => lastErrorText,
  }
}
