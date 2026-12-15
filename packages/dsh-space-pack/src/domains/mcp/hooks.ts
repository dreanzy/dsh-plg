import { cwdFromAgent } from '../../core/index.js'
import { INVENTORY_SECTION } from './inventory-section.js'
import { denyNamesFor } from './shield.js'
import type { Pool } from './pool.js'
import { createReconciler } from '../../core/index.js'
import { createInventoryState, sectionText, type InventoryState } from './state.js'
import { createScopeSnapshot, type ScopeSnapshot } from './snapshot.js'
import { readOwned } from './servers.js'
import { loadState } from './store.js'
import { releaseAgent } from './tools.js'
import type { RowScan } from './types.js'

/** 事件与服务面的最小形状。 */
export interface EventContext {
  get(name: string): unknown
  on(event: string, listener: (payload: unknown) => unknown): () => void
  logger: { warn(message: string): void }
}

/** Agent 里本插件用到的字段。 */
interface AgentLike {
  readonly id: string
  readonly ctx?: { get(name: string): unknown }
  readonly session?: { readonly header?: { readonly cwd?: unknown } }
}

function asAgent(value: unknown): AgentLike | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (typeof record['id'] !== 'string') return null
  return record as unknown as AgentLike
}

/** 事件负载里的 Agent。 */
function agentOf(payload: unknown): AgentLike | null {
  const record = payload as { agent?: unknown } | null
  return record === null || record === undefined ? null : asAgent(record.agent)
}

function cwdOf(agent: AgentLike): string | null {
  return cwdFromAgent(agent)
}

/** 该 agent 作用域里的 tools 服务。必须用 `agent.ctx` 取，否则 `restrict` 会落到全局层并抛错。 */
function toolsOf(agent: AgentLike): { getAll?: unknown; restrict?: unknown } | null {
  const get = agent.ctx?.get
  if (typeof get !== 'function') return null
  try {
    const service = get.call(agent.ctx, 'tools')
    return typeof service === 'object' && service !== null ? (service as { getAll?: unknown; restrict?: unknown }) : null
  } catch {
    return null
  }
}

/**
 * 该 agent 这一轮要遮蔽的工具名：按全局层（unscoped）工具表算 deny。
 *
 * 0.3.0 起 `tools.view()` 已移除，改读根注册表的 `getAll(scope)`。
 * 这里一律读**不带 scope** 的 `getAll()`：它走 unscoped 根（web / headless 上是 native），
 * 列出全局层注册的工具名。两个原因：
 * - `mcp-client` 统一注册在全局层；agent 作用域里的 `mcp_load` 等同名副本本来就不受
 *   restrict 约束，不在遮蔽范围内。
 * - 带 agent 的视图会被自己的限制改写：限制一施加，`getAll(agent)` 就看不到那些
 *   `mcp__*` 名字，下一轮 deny 变空、释放限制，工具又出现（native 下几秒一轮的振荡）。
 *   PTC 根的 `getAll(agent)` 更是只返回 `run_code`。unscoped 视图不随 agent 的限制变化，
 *   两种根下名单都稳定。unscoped 根不可用时照旧降级为空。
 */
function denyFor(agent: AgentLike, servers: readonly string[]): readonly string[] {
  if (servers.length === 0) return []
  const tools = toolsOf(agent)
  const getAll = tools?.getAll
  if (tools === null || typeof getAll !== 'function') return []
  const definitions = (getAll as (target?: unknown) => unknown).call(tools) as readonly { name?: unknown }[] | undefined
  const names: string[] = []
  for (const definition of definitions ?? []) {
    if (typeof definition?.name === 'string') names.push(definition.name)
  }
  return denyNamesFor(names, servers)
}

function promptOf(agent: AgentLike): Record<string, unknown> | null {
  const get = agent.ctx?.get
  if (typeof get !== 'function') return null
  try {
    const service = get.call(agent.ctx, 'systemPrompt')
    return typeof service === 'object' && service !== null ? (service as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 一个 agent 的策略视图：按它自己的 cwd 求值。 */
export interface AgentScope {
  readonly agent: AgentLike
  readonly cwd: string
  readonly inventory: InventoryState
  /** 段注册失败的原因；null 表示没失败。 */
  sectionError: string | null
  /** 段这一刻是否已注册上。释放由 `reconcile.ts` 记账，这里只留诊断。 */
  readonly hasSection: boolean
  /**
   * 本轮的安装指纹：要遮蔽的 server 名 + 要 deny 的工具名。
   *
   * 落地前先比它，相同就不重装。没有指纹时每次事件都会「先释放、再注册」，而
   * `mcp-client` 是异步连上之后才注册工具的——落地时机与工具表就绪不同步，只能靠
   * 一次 1500 ms 的定时器赌。指纹让「工具表变了但结论没变」的落地变成 no-op，
   * 于是订阅 `tools/change` 变得便宜（见 `onToolsChange`）。
   */
  readonly key: string
}

export interface HookDeps {
  readonly context: EventContext
  readonly pool: Pool
  /**
   * 一个 agent 落地完成后调用，用来刷新自检快照。失败被忽略。
   *
   * 附带名册行数：诊断不必为了一个数字再去扫一遍 Loader。
   */
  readonly onSettled?: (info: { readonly agentId: string }) => void
  /** Loader 扫描，同步。 */
  readonly scan: () => RowScan
  /**
   * 共享快照。缺省按 `scan` 与本包的真实读取自建；`index.ts` 会传自己的那份，
   * 让名册段、`mcp_load` 与闸门读的是同一次求值。
   */
  readonly snapshot?: ScopeSnapshot
  /**
   * 该 agent 在当前工作区里要遮蔽的 server 名（`dynamic`/`lazy` 行）。
   *
   * 返回空数组表示不遮蔽任何东西（例如全是 `eager`）。抛错时按空处理并只 warn。
   */
  readonly shieldedServers: (agent: unknown, cwd: string) => Promise<readonly string[]>
  /** 域开关：返回 false 时名册段输出空串（宿主会把空段丢掉）。 */
  readonly enabled?: () => boolean
}

export interface Hooks {
  dispose(): void
  /** 重载后补一次：已有会话不会再收到 agent/created。 */
  bootstrap(): Promise<void>
  /** 策略或托管定义变化后重算所有已落地会话。 */
  reconcileAll(): Promise<void>
  /** 按 agent 对象或 id 查已落地的 scope。 */
  scopeOf(agent: object): AgentScope | null
  /**
   * 自检：已落地的 agent 与各自的名册行数。
   *
   * `hasSection` 是最要紧的一项：它回答「这个会话的名册段到底注册上了没有」，
   * 而 `rows` 是「注册的内容有几行」。
   */
  stats(): {
    readonly agents: readonly {
      readonly id: string
      readonly cwd: string
      readonly rows: number
      readonly hasSection: boolean
      readonly sectionError: string | null
    }[]
  }
}

/**
 * 按 agent 落地工作区策略。
 *
 * 为什么必须 per-agent：`systemPrompt.section` 注册在哪个 ctx，段就属于哪一层。
 * 在 root ctx 注册只能得到一份全局段，工作区差异表达不出来。所以每个 agent 在
 * 自己的 `agent.ctx` 上注册同名段——新宿主按「最近作用域优先、同层后注册胜出」
 * 解析同名段，agent 作用域那份因此顶掉全局那份，这正是我们要的效果。
 *
 * 三条纪律：
 * 1. `agent/created` 是 serial 派发，监听器抛错会让**会话创建失败**，所以这一层
 *    所有失败路径都是 warn + 降级。
 * 2. 重算必须幂等：重复事件只重建一次，旧的段与旧的掩码先释放。
 * 3. 不在 `agent/pre-step` 或 `system-prompt/assemble` 上做异步工作。
 */
export function installHooks(deps: HookDeps): Hooks {
  /** 域开关：缺省视为启用。 */
  const isEnabled = deps.enabled ?? (() => true)
  const snapshot =
    deps.snapshot ??
    createScopeSnapshot({
      scan: () => deps.scan(),
      load: async (cwd) => {
        const policy = await loadState(cwd)
        const owned = await readOwned()
        return { policy, owned: owned.value, warnings: owned.warnings }
      },
    })
  const scopes = new WeakMap<object, AgentScope>()
  // WeakMap 不可枚举，但自检需要「现在有哪些 agent 落了地」，所以并行维护一份按 id 的索引。
  const byId = new Map<string, AgentScope>()
  const offs: Array<() => void> = []
  /** `tools/change` 的去抖句柄；`null` 表示没有待处理的一轮。 */
  let toolsChangeTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * 同一 agent 的装配记账：串行、先释放后落地、失败退回无资源。
   *
   * 队列与两个 disposer 字段以前住在这里，靠调用处的顺序维持不变式；现在按
   * agent.id 收进 `reconcile.ts`，和另外两个包的形状一致。
   */
  const reconciler = createReconciler((message) => {
    deps.context.logger.warn(`dsh-mcp-pack: ${message}`)
  })

  async function reconcileOnce(agent: AgentLike, cwd: string): Promise<AgentScope | null> {
    // 求值按 cwd + scope 共享：托管定义、pack 策略、行发现结果只读一次。
    const inventory = createInventoryState(snapshot, cwd, agent)
    await inventory.refresh()

    // 遮蔽全局层的那一份：`mcp-client` 挂的工具对模型隐藏，进程照旧。
    // 这两步都要 await，而落地必须同步，所以先在 build 之外算完。
    let shielded: readonly string[] = []
    try {
      shielded = await deps.shieldedServers(agent, cwd)
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 求值 ${agent.id} 要遮蔽的 server 失败：${String(error)}`)
    }
    let deny: readonly string[] = []
    try {
      deny = denyFor(agent, shielded)
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 计算遮蔽工具失败：${String(error)}`)
    }

    // 计划没变就跳过：这层判断留在调用方，`reconcile` 只管落地（与另外两个包同形）。
    // `JSON.stringify` 而不是 `join(',')`：工具名与 server 名都可能含分隔符，
    // `['a,b']` 与 `['a','b']` 的 join 结果相同，计划变更会被误判成没变。
    // 域开关进 key：关掉再打开时 shielded/deny 可能都是空数组，只比它们会把
    // 「该重新注册段」误判成「没变」。
    const key = JSON.stringify([isEnabled(), shielded, deny])
    const previous = scopes.get(agent as object) ?? byId.get(agent.id)
    if (previous !== undefined && previous.key === key) return previous

    let sectionError: string | null = null
    let hasSection = false
    // 段与掩码合成一个 dispose：模块只有这一个释放口子。释放上一轮也由模块做。
    const ok = await reconciler.apply(agent.id, () => {
      let disposeSection: (() => void) | null = null
      const prompt = promptOf(agent)
      const section = prompt?.['section']
      sectionError = null
      hasSection = false
      if (prompt === null) {
        sectionError = 'agent.ctx.get("systemPrompt") 拿不到服务'
      }
      // 域被关掉：不注册名册段（重开时 reconcileAll 会重新走这一段）。
      if (typeof section === 'function' && isEnabled()) {
        try {
          const disposer = (section as (spec: unknown) => unknown).call(prompt, {
            name: INVENTORY_SECTION,
            order: typeof prompt?.['getSectionOrder'] === 'function'
              ? (prompt['getSectionOrder'] as (key: string) => unknown).call(prompt, 'MCP_SERVERS')
              : 3100,
            interpolate: false,
            text: () => sectionText(inventory),
          })
          if (typeof disposer === 'function') {
            disposeSection = disposer as () => void
            hasSection = true
          }
        } catch (error) {
          sectionError = String(error)
          deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 注册名册段失败：${String(error)}`)
        }
      }

      let disposeRestrict: (() => void) | null = null
      if (deny.length > 0) {
        try {
          const tools = toolsOf(agent)
          const restrict = tools?.restrict
          if (tools !== null && typeof restrict === 'function') {
            // deny 已在 build 之前算好（那时旧遮蔽层还生效），这里只落地。
            const disposer = restrict.call(tools, { deny })
            if (typeof disposer === 'function') disposeRestrict = disposer as () => void
          }
        } catch (error) {
          deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 遮蔽 MCP 工具失败：${String(error)}`)
        }
      }

      return () => {
        try {
          disposeSection?.()
        } catch {
          // 释放失败只影响这一份。
        }
        try {
          disposeRestrict?.()
        } catch {
          // 同上。
        }
      }
    })

    // 落地没成（排队期间被销毁，或被更新的一轮顶掉）：不推进记录，下次事件再试。
    if (!ok) return null

    const scope: AgentScope = { agent, cwd, inventory, sectionError, hasSection, key }
    scopes.set(agent as object, scope)
    byId.set(agent.id, scope)
    try {
      deps.onSettled?.({ agentId: agent.id })
    } catch {
      // 自检刷新失败不影响落地。
    }
    return scope
  }

  /**
   * 工具表变化后补一次重算。
   *
   * `mcp-client` 是异步连上之后才注册工具的，`agent/created` 那一刻工具表常常还是
   * 空的——此时 `getAll(agent)` 看不到 `mcp__` 前缀的工具，deny 为空，不施加掩码。
   * 原先靠一次 1500 ms 的定时器赌「连接已完成」：慢连接（远程 server）下那一轮仍为空，
   * 此后没有事件再触发，掩码就再也不生效。改成订阅 + 去抖：
   *
   * - 尾随去抖 200 ms：`tools/change` 是**全局未过滤**通知，本插件自己调 `restrict` 也会收到，
   *   逐个落地会变成一场自我驱动的重算风暴；每个事件重置计时，安静 200 ms 后才重算一次，
   *   最后注册的那批工具不会落在计时器盲区里。
   * - 在飞补跑：一轮重算期间又来的事件只记一个标记，结束后再排一轮，不并发跑、也不丢。
   * - 指纹在 `reconcileOnce` 里挡住结论未变的落地：订阅变便宜的前提是「同计划不重装」，
   *   否则每次注册都释放再注册一遍名册段。
   */
  let toolsChangeReconcile: Promise<void> | null = null
  let toolsChangeAgain = false
  let stopped = false

  function scheduleToolsChange(): void {
    if (stopped) return
    if (toolsChangeTimer !== null) clearTimeout(toolsChangeTimer)
    toolsChangeTimer = setTimeout(() => {
      toolsChangeTimer = null
      reconcileAfterToolsChange()
    }, 200)
    if (typeof toolsChangeTimer === 'object' && typeof toolsChangeTimer.unref === 'function') {
      toolsChangeTimer.unref()
    }
  }

  function reconcileAfterToolsChange(): void {
    if (stopped) return
    const scopes = [...byId.values()]
    toolsChangeReconcile = (async () => {
      for (const scope of scopes) {
        try {
          await reconcileOnce(scope.agent, scope.cwd)
        } catch (error) {
          deps.context.logger.warn(
            `dsh-mcp-pack: 工具表变化后重算失败（agent=${scope.agent.id}）：${String(error)}`,
          )
        }
      }
    })().finally(() => {
      toolsChangeReconcile = null
      if (toolsChangeAgain && !stopped) {
        toolsChangeAgain = false
        scheduleToolsChange()
      }
    })
  }

  const onToolsChange = (): void => {
    if (toolsChangeReconcile !== null) {
      toolsChangeAgain = true
      return
    }
    scheduleToolsChange()
  }

  const onCreated = async (payload: unknown): Promise<void> => {
    try {
      const agent = agentOf(payload)
      if (agent === null) return
      const cwd = cwdOf(agent)
      if (cwd === null) return
      try {
        await reconcileOnce(agent, cwd)
      } catch (error) {
        // 绝不抛：这个监听器在会话创建路径上。
        deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 落地工作区策略失败：${String(error)}`)
      }
    } catch (error) {
      // 双保险：整条监听器在会话创建路径上，任何意外都不许冒泡。
      deps.context.logger.warn(`dsh-mcp-pack: 处理 agent/created 失败：${String(error)}`)
    }
  }

  const onDisposed = (payload: unknown): void => {
    try {
      const agent = agentOf(payload)
      if (agent === null) return
      // 段与掩码由 reconciler 按 key 释放；排队中的那一轮会被世代号作废，不再落地。
      reconciler.release(agent.id)
      scopes.delete(agent as object)
      byId.delete(agent.id)
      // 快照缓存按 cwd + scope 索引，会话结束后没人再读它，留着只是内存。
      // 必须带 agent：只按 cwd 清会连带打掉同目录下其他会话（子代理与父会话同 cwd）
      // 的那一格，它们的 target() 立刻读不到缓存。
      snapshot.invalidate(cwdOf(agent), agent)
      releaseAgent(agent as object, deps.pool)
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 处理 agent/disposed 失败：${String(error)}`)
    }
  }

  try {
    offs.push(deps.context.on('agent/created', onCreated as never))
    offs.push(deps.context.on('agent/disposed', onDisposed as never))
    // 工具表晚于 agent 就绪：tools/change 是补上掩码的唯一时机（见 onToolsChange）。
    offs.push(deps.context.on('tools/change', onToolsChange as never))
  } catch (error) {
    deps.context.logger.warn(`dsh-mcp-pack: 订阅宿主事件失败：${String(error)}`)
  }

  return {
    dispose() {
      stopped = true
      toolsChangeAgain = false
      if (toolsChangeTimer !== null) {
        clearTimeout(toolsChangeTimer)
        toolsChangeTimer = null
      }
      for (const off of offs) {
        try {
          off()
        } catch {
          // 注销失败只影响这次卸载。
        }
      }
      offs.length = 0
      // 记账也要清：宿主卸载插件时 ctx 会兜底释放注册，但那不等于「本插件还记着谁」
      // 该留到下次挂载。scopes 是 WeakMap，键随 agent 对象被回收，不用清。
      for (const id of [...byId.keys()]) reconciler.release(id)
      byId.clear()
    },
    async bootstrap() {
      const agents = deps.context.get('agents') as { list?: () => readonly unknown[] } | undefined
      const list = agents?.list
      if (typeof list !== 'function') {
        // 调用点已经用 inject(['agents']) 等到就绪：走到这里说明服务在册却没有 list()。
        deps.context.logger.warn('dsh-mcp-pack: agents 服务没有 list()，已有会话不会被补落地')
        return
      }
      let rows: readonly unknown[]
      try {
        rows = list.call(agents)
      } catch (error) {
        deps.context.logger.warn(`dsh-mcp-pack: 补落地时枚举 live Agent 失败：${String(error)}`)
        return
      }
      for (const raw of rows) {
        const agent = asAgent(raw)
        if (agent === null) continue
        const cwd = cwdOf(agent)
        if (cwd === null) continue
        try {
          await reconcileOnce(agent, cwd)
        } catch (error) {
          deps.context.logger.warn(`dsh-mcp-pack: 补落地失败（agent=${agent.id}）：${String(error)}`)
        }
      }
    },
    async reconcileAll() {
      for (const scope of [...byId.values()]) {
        try {
          await reconcileOnce(scope.agent, scope.cwd)
        } catch (error) {
          deps.context.logger.warn(`dsh-mcp-pack: 重算失败（agent=${scope.agent.id}）：${String(error)}`)
        }
      }
    },
    scopeOf(agent) {
      const direct = scopes.get(agent)
      if (direct !== undefined) return direct
      // 对象身份优先；取不到时按 id 兜底——工具执行时拿到的 agent 包装
      // 与 agent/created 里那个未必是同一个对象。
      const id = (agent as { id?: unknown }).id
      return typeof id === 'string' ? byId.get(id) ?? null : null
    },
    stats() {
      return {
        agents: [...byId.values()].map((scope) => ({
          id: scope.agent.id,
          cwd: scope.cwd,
          rows: scope.inventory.snapshot().length,
          hasSection: scope.hasSection,
          sectionError: scope.sectionError,
        })),
      }
    },
  }
}
