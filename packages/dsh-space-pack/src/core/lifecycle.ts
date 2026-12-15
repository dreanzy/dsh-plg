/**
 * per-agent 生命周期的骨架。
 *
 * 四个域的 `hooks.ts` 各写一遍同一段编排：一张 per-agent 表（外加「哪一格属于哪个
 * agent」）、两个事件入口、「枚举活 agent 补施加」、「全表重算」、「全释放」。落地
 * 内容（注册遮蔽副本、限制工具、选会话路由、注册名册段）一个字节都不共享，所以它们
 * 仍留在各域的 `apply` 里。
 *
 * ## 它保证什么
 *
 * 三件容易漏掉、漏了就静默坏的事：
 *
 * 1. **事件监听器不抛**。`agent/created` 是 serial 派发，监听器抛错会让会话创建失败
 *    （仓库红线）。
 * 2. **单个 agent 失败不影响其余**。补施加与重算都逐个体降级。
 * 3. **异步落地期间 agent 被销毁时，不再往旧 state 上挂资源**。`apply` 里 await 过
 *    读盘之后 agent 可能已经没了；骨架在登记后把「表里这一格还是不是我」的问法交给
 *    域（`stateOf`），域据此放弃。
 *
 * ## 它不保证什么
 *
 * - **域关闭的语义**：留在各域的 `apply` 里。model 关掉域时删表项（「关掉等于忘掉」），
 *   skill 只释放并清零计划键（「重开接着用」），两者都成立。
 * - **计划去重**：留在各域的 `apply` 里。三域的计划键规则不同（JSON 数组、join、
 *   三元组），且去重要与「上一轮有没有成功」耦合。
 * - **`reapply` 的语义**：只提供 `bootstrap` 与 `applyAll` 两个原语，各域自己组合。
 *   model 的 `reapply` 故意只补新增（已有会话的模型是用户的选择），skill 的要先等
 *   在飞的那一轮收尾——这两种都不是骨架该猜的。
 *
 * 边界见 docs/adr/0007 与 docs/adr/0035。
 */

/** agent 的最小面。各域用更宽的类型（带 raw / session / ctx）实例化。 */
export interface LifecycleAgent {
  readonly id: string
}

/**
 * 这次施加是被谁触发的。
 *
 * - `created`：`agent/created`，新建或恢复的会话。
 * - `bootstrap`：插件重载后补施加，针对**已存在**的会话。
 * - `reapply`：策略变更后的全表重算。
 *
 * model 域靠它区分「要不要改写会话路由」：新会话可以，已有会话不行（那是用户的选择）。
 */
export type LifecycleOrigin = 'created' | 'bootstrap' | 'reapply'

/** 取 agents 服务的最小面。 */
export interface AgentsFace {
  list?: () => unknown
}

export interface LifecycleOptions<A extends LifecycleAgent, S> {
  /** 日志前缀，例如 `dsh-skill-pack`。 */
  readonly name: string
  readonly logger: { warn(message: string): void }

  /**
   * 取 agents 服务。
   *
   * 返回 undefined 或没有 `list()` 时 `bootstrap` 只 warn 并返回：调用点已经用
   * `inject(['agents'])` 等到就绪，走到那一步说明服务在册却没有枚举面。
   */
  agents(): AgentsFace | undefined

  /**
   * 从事件负载里取 agent。
   *
   * 骨架在 `bootstrap` 里会把每个列表元素包成 `{ agent: raw }` 再交进来，所以实现
   * 只需要处理一种形状：负载上的 `agent` 字段。
   */
  agentOf(payload: unknown): A | null

  /**
   * 为这个 agent 准备状态；返回 `null` 表示这一轮跳过。
   *
   * `has` 查表里是否已有该 agent：
   * - 返回非 `null` 时骨架会先 `dispose` 旧的、再登记新的（skill 的「重复 created
   *   要重建」，因为宿主可能对同一个 id 再发一次）；
   * - 返回 `null` 就是「跳过」（model 的「重复 created 不动」，再施加一次会撞工具
   *   重名，第二次注册失败却把第一次登记的释放器覆盖掉）。
   */
  prepare(agent: A, has: (id: string) => boolean): S | null

  /** 施加一次。骨架保证调用时表里这一格就是这个 state。 */
  apply(state: S, agent: A, origin: LifecycleOrigin): Promise<void>

  /** 撤销这个 agent 的资源。必须幂等。 */
  dispose(state: S, agent: A): void | Promise<void>
}

export interface DomainLifecycle<A extends LifecycleAgent, S> {
  /** 枚举 live Agent，对表里还没有的建状态并施加。失败逐个降级。 */
  bootstrap(): Promise<void>
  /** 对表里每个 agent 施加一次，并发，单个失败不影响其余。 */
  applyAll(): Promise<void>
  /**
   * 某个 agent 即将开始一步模型调用前的补施加：表里没有就按 `bootstrap` 建状态，
   * 已有就再施加一次（各域的 `apply` 自行按 key 跳过）。失败只 warn，不外抛。
   */
  ensure(payload: unknown): Promise<void>
  /** `agent/created` 的入口，由各域自己 `ctx.on` 注册。 */
  created(payload: unknown): Promise<void>
  /** `agent/disposed` 的入口。 */
  disposed(payload: unknown): void
  /** 清空两张表并逐个 `dispose`。不碰域自己的订阅与缓存。 */
  releaseAll(): void
  /**
   * 释放并忘掉一个 agent。
   *
   * 给「域被关掉」用：model 关掉域时要把这一格忘掉，否则重开时 `prepare` 看到
   * 表里已有就跳过，已有会话永远补不回来。
   */
  release(agentId: string): void
  stateOf(agentId: string): S | undefined
  /** 这一格对应的 agent；`applyAll` 之外需要按 id 取 agent 时用。 */
  agentOfId(agentId: string): A | undefined
  /** 表里全部状态，顺序即登记顺序。 */
  values(): Iterable<S>
}

/** 是不是一个 Promise。宿主返回的 disposer 可能是同步函数，也可能返回 Promise。 */
function isThenable(value: unknown): value is Promise<unknown> {
  return typeof value === 'object' && value !== null && 'catch' in value
}

export function createAgentLifecycle<A extends LifecycleAgent, S>(
  options: LifecycleOptions<A, S>,
): DomainLifecycle<A, S> {
  const { name, logger } = options
  /** 状态表。 */
  const states = new Map<string, S>()
  /**
   * 状态属于哪个 agent。
   *
   * 单独一张表，而不是要求 state 里带 agent：model 的 state 只有一串 disposer，
   * 没有 agent，它的 `reapply` 因此只能重新枚举 live Agent 才拿得到 agent。
   * 骨架记住这一层，四个域就都不必在自己身上再存一份。
   */
  const owners = new Map<string, A>()

  const stateOf = (agentId: string): S | undefined => states.get(agentId)
  const agentOfId = (agentId: string): A | undefined => owners.get(agentId)
  const values = (): Iterable<S> => states.values()

  /**
   * 给一个 agent 建状态并施加一次。
   *
   * 先 `prepare`（域在这里决定重建还是跳过），再释放旧的，最后登记并施加。顺序不能
   * 反：`prepare` 的 `has` 要看的是**这一轮开始前**的表，释放提前会让两个域都变成
   * 「总是重建」。
   */
  const land = async (agent: A, origin: LifecycleOrigin): Promise<void> => {
    const state = options.prepare(agent, (id) => states.has(id))
    if (state === null) return
    const previous = states.get(agent.id)
    if (previous !== undefined) {
      // `prepare` 决定重建：先把上一轮的资源撤掉，否则注册表里会留下没人能释放的第二份。
      states.delete(agent.id)
      owners.delete(agent.id)
      try {
        await options.dispose(previous, agent)
      } catch (error) {
        logger.warn(`${name}: 释放上一轮资源失败（agent=${agent.id}）：${String(error)}`)
      }
    }
    states.set(agent.id, state)
    owners.set(agent.id, agent)
    await options.apply(state, agent, origin)
  }

  const bootstrap = async (): Promise<void> => {
    let list: unknown[] = []
    try {
      const agents = options.agents()
      if (agents === undefined || typeof agents.list !== 'function') {
        logger.warn(`${name}: agents 服务没有 list()，已有会话不会被补施加`)
        return
      }
      const raw = agents.list.call(agents)
      list = Array.isArray(raw) ? raw : []
    } catch (error) {
      logger.warn(`${name}: 补施加时枚举 live Agent 失败：${String(error)}`)
      return
    }
    for (const raw of list) {
      // 列表元素是 agent 本体，事件负载是 `{ agent }`：包一层让域只实现一种形状。
      const agent = options.agentOf({ agent: raw })
      if (agent === null) continue
      try {
        await land(agent, 'bootstrap')
      } catch (error) {
        logger.warn(`${name}: 补施加失败（agent=${agent.id}）：${String(error)}`)
      }
    }
  }

  const applyAll = async (): Promise<void> => {
    const entries = [...owners.entries()]
    await Promise.all(
      entries.map(async ([id, agent]) => {
        const state = states.get(id)
        // 表可能在这一轮里被 disposed 清掉；拿不到就跳过。
        if (state === undefined) return
        try {
          await options.apply(state, agent, 'reapply')
        } catch (error) {
          logger.warn(`${name}: 重算失败（agent=${id}）：${String(error)}`)
        }
      }),
    )
  }

  const ensure = async (payload: unknown): Promise<void> => {
    let agent: A | null = null
    try {
      agent = options.agentOf(payload)
    } catch (error) {
      logger.warn(`${name}: pre-step 读取 Agent 失败：${String(error)}`)
      return
    }
    if (agent === null) return
    try {
      const state = states.get(agent.id)
      if (state === undefined) await land(agent, 'bootstrap')
      else await options.apply(state, agent, 'reapply')
    } catch (error) {
      logger.warn(`${name}: pre-step 补施加失败（agent=${agent.id}）：${String(error)}`)
    }
  }

  const created = async (payload: unknown): Promise<void> => {
    // 这个事件的监听器会决定会话能否创建成功，所以整条路径吞掉降级。
    let agent: A | null = null
    try {
      agent = options.agentOf(payload)
      if (agent === null) {
        logger.warn(`${name}: agent/created 负载形状不符，跳过`)
        return
      }
      await land(agent, 'created')
    } catch (error) {
      logger.warn(`${name}: agent/created 落地失败（agent=${agent?.id ?? '?'}）：${String(error)}`)
    }
  }

  const release = (agentId: string): void => {
    const state = states.get(agentId)
    const agent = owners.get(agentId)
    if (state === undefined || agent === undefined) return
    // 先删表再释放：释放期间若有事件进来，看到的是空表，不会二次释放同一格。
    states.delete(agentId)
    owners.delete(agentId)
    try {
      const result = options.dispose(state, agent)
      if (isThenable(result)) {
        void result.catch((error: unknown) => {
          logger.warn(`${name}: 释放失败（agent=${agentId}）：${String(error)}`)
        })
      }
    } catch (error) {
      logger.warn(`${name}: 释放失败（agent=${agentId}）：${String(error)}`)
    }
  }

  const disposed = (payload: unknown): void => {
    let agent: A | null = null
    try {
      agent = options.agentOf(payload)
    } catch {
      return
    }
    if (agent === null) return
    release(agent.id)
  }

  const releaseAll = (): void => {
    for (const id of [...owners.keys()]) release(id)
  }

    return { bootstrap, applyAll, ensure, created, disposed, releaseAll, release, stateOf, agentOfId, values }
}
