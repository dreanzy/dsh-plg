import { candidateTools, defaultCatalogFeed, type CatalogFeed } from './catalog.js'
import { createAgentLifecycle, cwdFromAgent } from '../../core/index.js'
import { effective, type Effective } from './effective.js'
import { createReconciler } from '../../core/index.js'
import { loadState, type PolicyState } from './store.js'
import { LOCKED_TOOLS, RUN_CODE_TOOL, type Catalog } from './types.js'

/**
 * 生效层：把「停用插件」落到两条通道上。
 *
 * 一个插件对模型的贡献只有两类，通道不同，做法也必须不同：
 * - 工具在装配之后才挂回，agent/pre-step 之类改不了它：继承来的走
 *   tools.restrict({ deny }) 从清单隐藏，自身作用域同名工具与掩码失败时的漏网调用走
 *   tools.guard() 在实际执行前拒绝；
 * - 段在 system-prompt/assemble waterfall 里成形，那边不能 restrict，只能剔数组。
 *
 * 两条通道共用一份「这个 agent 停用了哪些包」的快照：策略读一次，两边同时用。
 *
 * 降级原则（见 ADR 0001）：任何一条读不到就「本轮不动」。宁可放开，也不误删——
 * 多省几百 token 远不如删错一个 1300 字符的段严重。所有失败路径都只 warn，
 * 因为 agent/created 是 serial 派发，监听器抛错会让会话创建失败。
 */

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

/** restrict() 的掩码。本插件只用 deny：语义是「关」，不是「开」。 */
export interface RestrictFilter {
  readonly deny: readonly string[]
}

export interface ToolDefinitionLike {
  readonly name: string
  readonly description?: string
  readonly parameters?: unknown
}

/**
 * 宿主 tools 服务在本插件用到的面。
 *
 * 0.3.0 起 `definitions()`/`schemas()` 已移除，读数统一走根注册表的 `getAll(scope)`；
 * scope 传 agent 本体（dsh-scope 的 `ScopeKey` 就是它）。
 * restrict 可选：0.2.1 之前的宿主没有它。调用点必须显式判一次
 * typeof … === 'function'，那个分支正是「旧宿主照常加载、面板标红」的实现。
 */
export interface ToolsFace {
  getAll(scope?: unknown): readonly ToolDefinitionLike[]
  restrict?(filter: RestrictFilter): () => unknown
  /** 执行前单调拒绝；rc.2 起覆盖 `restrict` 管不到的自身作用域工具。 */
  guard?(guard: (execution: { readonly name?: unknown }) => string | undefined): () => unknown
}

import { createCapabilities, type Support } from './capabilities.js'
export type { Support }

/** agent/created 负载里的 Agent，只取本插件用到的字段。 */
interface AgentLike {
  readonly id: string
  readonly ctx: { get(name: string): unknown } | undefined
  readonly session: { readonly id: string; readonly header?: { readonly cwd?: string } }
  /** 宿主给出的对象本体。作用域链按对象身份索引，替身查不到 agent 层。 */
  readonly raw: unknown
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
  const sessionId = session['id']
  if (typeof id !== 'string' || typeof sessionId !== 'string') return null
  const header = asRecord(session['header'])
  const cwd = header?.['cwd']
  const ctx = record['ctx']
  return {
    id,
    ctx: typeof ctx === 'object' && ctx !== null ? (ctx as { get(name: string): unknown }) : undefined,
    session: { id: sessionId, ...(typeof cwd === 'string' ? { header: { cwd } } : {}) },
    raw: value,
  }
}

function cwdOf(agent: AgentLike): string | null {
  return cwdFromAgent(agent.raw)
}

/**
 * 取该 Agent 作用域的 tools 实例。
 *
 * 必须由 agent.ctx.get('tools') 取：restrict() 内部按调用方的 ctx 推导作用域层，
 * 从根 ctx 取到的同一个服务对象调用它会直接抛「requires a scoped context」——
 * 那正是宿主防止一次限制误伤所有 agent 的护栏。
 */
function scopedTools(agent: AgentLike): ToolsFace | null {
  const get = agent.ctx?.get
  if (typeof get !== 'function') return null
  try {
    const service = get.call(agent.ctx, 'tools')
    if (typeof service !== 'object' || service === null) return null
    return service as ToolsFace
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * 快照
 * ------------------------------------------------------------------ */

/**
 * 某个 agent 当前生效的停用集合。
 *
 * 只有段名：工具那条通道每次重算都从目录与清单现算（掩码还要并上一轮施加的名单，
 * 没法从快照里读）。段名来自静态扫描，认不出的段不在里面——那正是「宁可放开」的落点。
 */
interface Snapshot {
  readonly sections: ReadonlySet<string>
}

const EMPTY_SNAPSHOT: Snapshot = { sections: new Set<string>() }

function buildSnapshot(catalog: Catalog | null, resolver: Effective): Snapshot {
  if (catalog === null) return EMPTY_SNAPSHOT
  // 与 denyFor 同一条规则：同名段被多个包注册时，只有所有归属包都已停用才剔除。
  const owners = new Map<string, Set<string>>()
  for (const plugin of catalog.plugins) {
    for (const name of plugin.sections) {
      let set = owners.get(name)
      if (set === undefined) {
        set = new Set()
        owners.set(name, set)
      }
      set.add(plugin.pkg)
    }
  }
  const sections = new Set<string>()
  for (const plugin of catalog.plugins) {
    if (resolver.isOpen(plugin.pkg)) continue
    for (const name of plugin.sections) {
      const set = owners.get(name)
      if (set !== undefined && [...set].some((pkg) => resolver.isOpen(pkg))) continue
      sections.add(name)
    }
  }
  return { sections }
}

/**
 * 从当前清单里挑出要 deny 的名字。
 *
 * 名字有两个来源，都是「这个插件注册了什么」的证据，只是强度不同：
 * - `plugin.tools`：结构扫描认出的 `defineTool({ name })`；
 * - `candidateTools`：包源码里出现过的 name 字面量，且没有第二个包写过它。
 *
 * 两个过滤都不能省：
 * - 只在当前清单里（native 根）：0.3.0 起 restrict({deny}) 接受尚无来源提供的名字，不再因
 *   未知名整批抛错；但把当前不可见的名字写进掩码，会在同名工具以后出现时把它直接关掉。
 *   目录里记着但已被卸载的插件工具必须挡在外面，候选名的过期形态也一并挡掉。
 * - 锁定工具永不进：run_code 被宿主判为保留名，写进去同样会被宿主拒绝。
 *
 * 例外是 PTC 根：它的 getAll() 只列 run_code，绑定名一个都取不到，拿可见清单过滤会让
 * 掩码恒为空。此时改用**完整目录**里停用包的声明名/候选名直接 deny（宿主接受未知名），
 * 归属冲突与锁定工具两道过滤照旧。
 *
 * deniedBefore 并入清单是必需的：限制一生效 getAll() 就看不见被关掉的工具，
 * 只用可见集合求值会得出「没有要关的」→ 释放 → 下一轮又出现，每次重算都白重建掩码。
 */
function denyFor(
  catalog: Catalog,
  resolver: Effective,
  visible: ReadonlySet<string>,
  deniedBefore: readonly string[],
  ptcRoot: boolean,
): string[] {
  const known = new Set<string>(visible)
  for (const name of deniedBefore) known.add(name)
  const extras = candidateTools(catalog)
  // 名字 → 归属包。同名工具被多个包注册时，只有**所有**归属包都已停用才关：
  // 否则停用 A 会把还在开的 B 的工具一起摘掉，与「宁可放开，也不误删」相反。
  const owners = new Map<string, Set<string>>()
  for (const plugin of catalog.plugins) {
    const candidates = extras.get(plugin.pkg)
    const names = candidates === undefined ? plugin.tools : [...plugin.tools, ...candidates]
    for (const name of names) {
      let set = owners.get(name)
      if (set === undefined) {
        set = new Set()
        owners.set(name, set)
      }
      set.add(plugin.pkg)
    }
  }
  const out = new Set<string>()
  for (const plugin of catalog.plugins) {
    if (resolver.isOpen(plugin.pkg)) continue
    const candidates = extras.get(plugin.pkg)
    const names = candidates === undefined ? plugin.tools : [...plugin.tools, ...candidates]
    for (const name of names) {
      if (LOCKED_TOOLS.has(name)) continue
      if (!ptcRoot && !known.has(name)) continue
      const set = owners.get(name)
      // 还有别的包开着并且也声明这个名字：不关。
      if (set !== undefined && [...set].some((pkg) => resolver.isOpen(pkg))) continue
      out.add(name)
    }
  }
  return [...out].sort()
}

/**
 * 当前 agent 选中的是不是 PTC 根：PTC 根的 getAll() 只列出保留入口 run_code，
 * native 根不会把 run_code 放进可见工具表。
 */
function isPtcRoot(visible: ReadonlySet<string>): boolean {
  return visible.size === 1 && visible.has(RUN_CODE_TOOL)
}

interface AgentState {
  readonly agent: AgentLike
  /** 隐藏集与可用通道的规范串，用来跳过没有变化的重新施加。 */
  key: string
  /** 施加后仍可见、且未装成执行守卫的工具名：真正关不掉。 */
  stuck: readonly string[]
  /** 施加后仍可见、但实际调用会被 guard 拒绝的工具名。 */
  guarded: readonly string[]
  /** 本轮实际施加的 deny 名单，见 denyFor 的并集说明。 */
  denied: readonly string[]
  /** 段通道读的快照。null 表示这一轮没算成（目录或策略不可用）。 */
  snapshot: Snapshot | null
}

/* ------------------------------------------------------------------ *
 * 装配侧：waterfall 的形状
 * ------------------------------------------------------------------ */

interface PromptSectionLike {
  readonly name?: string
  readonly text?: string
  readonly interpolate?: boolean
}

/** system-prompt/assemble 的 payload。可变，返回即生效。 */
interface PresentationLike {
  sections: PromptSectionLike[]
  contexts?: unknown[]
  variables?: Record<string, string | undefined>
}

function asPresentation(value: unknown): PresentationLike | null {
  const record = asRecord(value)
  if (record === null) return null
  if (!Array.isArray(record['sections'])) return null
  return value as PresentationLike
}

/**
 * 按段名精确剔除。
 *
 * 不做前缀猜测：删错一个 1300 字符的段等于废掉一个插件的能力，而且没有兜底。
 * 认不出的段一律不动（见 ADR 0001）。
 */
function keepSections(sections: readonly PromptSectionLike[], removed: ReadonlySet<string>): PromptSectionLike[] {
  const kept: PromptSectionLike[] = []
  for (const section of sections) {
    const name = typeof section?.name === 'string' ? section.name : null
    if (name !== null && removed.has(name)) continue
    kept.push(section)
  }
  return kept
}

export interface HooksHandle {
  /** 保存策略后重新施加：策略写入不产生宿主事件，只能由路由显式触发。 */
  reapply(): Promise<void>
  /** 插件重载后补施加：已有会话不会再收到 agent/created。 */
  bootstrap(): Promise<void>
  stopAll(): void
  /** 各 agent 复验后仍可见且未被 guard 拦截的名字（并集、排序）。 */
  stuck(): readonly string[]
  /** 各 agent 复验后仍可见、但调用已被 guard 拦截的名字（并集、排序）。 */
  guarded(): readonly string[]
  /** 两条通道各自是否可用，供面板标红。 */
  support(): Support
}

export interface HooksOptions {
  /** 目录来源。缺省走 catalog.ts；测试注入替身。 */
  readonly catalog?: CatalogFeed
  /** 域开关：返回 false 时放行全部（掩码与段过滤都清空）。 */
  readonly enabled?: () => boolean
}

/**
 * 装好监听器并返回重新施加的入口。
 *
 * 只订阅 agent/created、agent/disposed 与 system-prompt/assemble。
 * 不挂 agent/pre-step：agent/created 是 serial 派发，必然早于该 Agent 的首次装配；
 * 而限制是「按 agent 一条掩码」，改一次即对后续每个模型步骤生效，不需要每步重算。
 */
export function installHooks(ctx: PluginContext, options?: HooksOptions): HooksHandle {
  const feed = options?.catalog ?? defaultCatalogFeed
  /** 域开关：缺省视为启用。 */
  const isEnabled = options?.enabled ?? (() => true)
  /**
   * 限制的释放记账。按 agent id 串行：同一主体的下一轮不会与上一轮重叠，
   * 落地前先释放上一轮的资源；计划没变时调用方就跳过，这里只管落地。
   */
  const reconcile = createReconciler((message) => ctx.logger.warn('dsh-plugin-pack: ' + message))
  /** 对象身份索引：assemble 的 context.scope 就是 agent 本体。 */
  const byIdentity = new WeakMap<object, Snapshot>()
  /** 身份查不到时按 agent id / session id 回退。 */
  const byId = new Map<string, Snapshot>()

  /**
   * 宿主的支持面：restrict 通道与装配事件的订阅是否都存在。
   *
   * 这三件事原来各管一段——一个 flag、一个 warnOnce 集合、一处用到时再探——面板与
   * 路由各拿一份结论，于是「关掉插件为什么只生效一半」要在三处拼。
   */
  const capabilities = createCapabilities(
    () => ctx.get('tools'),
    (message) => ctx.logger.warn('dsh-plugin-pack: ' + message),
  )

  const readCatalog = (): Catalog | null => {
    try {
      return feed.read()
    } catch (error) {
      capabilities.warnOnce('catalog-read', '读取插件目录失败，本轮不改变限制：' + String(error))
      return null
    }
  }

  const publish = (state: AgentState): void => {
    const snapshot = state.snapshot
    if (snapshot === null) return
    if (typeof state.agent.raw === 'object' && state.agent.raw !== null) {
      byIdentity.set(state.agent.raw, snapshot)
    }
    byId.set(state.agent.id, snapshot)
    byId.set(state.agent.session.id, snapshot)
  }

  const lookupSnapshot = (context: unknown): Snapshot | null => {
    const scope = asRecord(context)?.['scope']
    if (typeof scope === 'object' && scope !== null) {
      const hit = byIdentity.get(scope)
      if (hit !== undefined) return hit
    }
    const scopeRecord = asRecord(scope)
    if (scopeRecord !== null) {
      const session = asRecord(scopeRecord['session'])
      const candidates = [session?.['id'], scopeRecord['id']]
      for (const id of candidates) {
        if (typeof id !== 'string' || id === '') continue
        const hit = byId.get(id)
        if (hit !== undefined) return hit
      }
    }
    // 两条都没命中就不动：宁可放开，也不要误删。
    return null
  }

  const applyOne = async (state: AgentState): Promise<void> => {
    // 域被关掉：段过滤清空、掩码释放，等价于「没有这个域」。
    // 不动 state.agent 的登记：重开时 reapply 会重新求值。
    if (!isEnabled()) {
      state.snapshot = EMPTY_SNAPSHOT
      publish(state)
      if (state.key === '' && state.denied.length === 0 && state.stuck.length === 0 && state.guarded.length === 0) return
      const released = await reconcile.apply(state.agent.id, () => null)
      if (released) {
        state.key = ''
        state.denied = []
        state.stuck = []
        state.guarded = []
      }
      return
    }
    const cwd = cwdOf(state.agent)
    if (cwd === null) {
      capabilities.warnOnce('no-cwd', 'agent/created 缺少 cwd，本轮不改变限制')
      return
    }

    const tools = scopedTools(state.agent)
    if (tools === null) {
      capabilities.warnOnce('no-tools', '取不到 agent 作用域的 tools 服务，本轮不改变限制')
      return
    }
    if (typeof tools.restrict === 'function') capabilities.noteRestrict(true)
    if (typeof tools.guard === 'function') capabilities.noteGuard(true)

    let loaded: PolicyState
    try {
      loaded = await loadState(cwd)
    } catch (error) {
      capabilities.warnOnce('policy-read', '读取停用策略失败，本轮不改变限制：' + String(error))
      return
    }

    const catalog = readCatalog()
    if (catalog === null) {
      // 目录未就绪时连「哪些工具属于谁」都不知道。保持原状，不动掩码也不动快照。
      capabilities.warnOnce('catalog-missing', '插件目录尚未就绪，本轮不改变限制')
      return
    }
    if (catalog.complete === false) {
      // 残缺目录可能还没扫到某个包（或它的候选名），照着算出的掩码会漏遮甚至错遮。
      // 保持原状，等完整目录就绪后由 bootstrap/reapply 重算。
      capabilities.warnOnce('catalog-incomplete', '插件目录尚未完整，本轮不改变限制')
      return
    }

    // 求值链只在这里组装一次：段通道与工具掩码读的是同一份结论。
    // 绑定悬空或未绑定时 `loaded.pack` 为 `null`，求值自然退回 default；
    // 绑定表的键是规范化后的 cwd，归一在 `loadState` 内部完成。
    const answer = effective({
      policy: loaded,
      names: catalog.plugins.map((plugin) => plugin.pkg),
      scope: 'workspace',
      complete: catalog.complete,
    })

    // 段通道先更新：它不依赖工具清单，即使后面清单读不到也照样能剔段。
    state.snapshot = buildSnapshot(catalog, answer)
    publish(state)

    let visible: Set<string>
    try {
      // 清单必须带 scope 读：agent preset 挂载的那批工具不在全局视图里，
      // 用全局视图算掩码会漏掉它们，表现为「关了却还看得见」。
      visible = new Set<string>()
      for (const definition of tools.getAll(state.agent.raw)) {
        if (typeof definition?.name === 'string') visible.add(definition.name)
      }
    } catch (error) {
      capabilities.warnOnce('inventory', '工具清单不完整，本轮不改变限制：' + String(error))
      return
    }

    const hidden = denyFor(catalog, answer, visible, state.denied, isPtcRoot(visible))
    const restrictAvailable = typeof tools.restrict === 'function'
    const guardAvailable = typeof tools.guard === 'function'
    const key = hidden.length === 0 ? '' : `${hidden.join(',')}|${restrictAvailable ? 'r' : '-'}${guardAvailable ? 'g' : '-'}`
    // 计划没变就跳过：这层判断留在调用方，模块只负责落地。
    if (key === state.key) return

    // 本轮的结论先记在本地，apply 返回 true 之后才落到 state 上：失败时推进 key
    // 会让下一次事件误以为「已经生效」，于是永远不重试。
    let planned: readonly string[] | null = null
    let guardActive = false
    let guardAttempted = false
    let restrictAttempted = false
    let guardFailure: string | undefined
    let restrictFailure: string | undefined

    const ok = await reconcile.apply(state.agent.id, () => {
      // 空掩码绝不调用：宿主把空过滤当成「配置物化错了」并抛错。
      // 空集只表示这一轮没有要关的，返回 null 让模块释放上一轮。
      if (hidden.length === 0) {
        planned = []
        return null
      }

      const cleanups: Array<() => void> = []
      const blocked = new Set(hidden)
      const guard = tools.guard
      if (typeof guard === 'function') {
        guardAttempted = true
        try {
          const dispose = guard.call(tools, (execution) => {
            const name = execution?.name
            if (typeof name !== 'string' || !blocked.has(name)) return undefined
            return `插件在此工作区已停用，工具「${name}」不可用`
          })
          if (typeof dispose === 'function') {
            guardActive = true
            cleanups.push(() => {
              try {
                dispose()
              } catch {
                // 释放失败只影响内存，下一次重算会重建。
              }
            })
          } else {
            guardFailure = 'tools.guard() 未返回 disposer'
          }
        } catch (error) {
          guardFailure = String(error)
        }
      }

      const restrict = tools.restrict
      if (typeof restrict === 'function') {
        restrictAttempted = true
        // 0.3.0 起 restrict({deny}) 不再校验未知名字（接受尚无来源提供的名称），
        // 旧「剔除未知名后重试」的分支已无对象。
        try {
          const dispose = restrict.call(tools, { deny: hidden })
          if (typeof dispose === 'function') {
            planned = hidden
            cleanups.push(() => {
              try {
                dispose()
              } catch {
                // 释放失败只影响内存，下一次重算会重建。
              }
            })
          } else {
            restrictFailure = 'tools.restrict() 未返回 disposer'
          }
        } catch (error) {
          restrictFailure = String(error)
        }
      }

      if (cleanups.length === 0) return null
      return () => {
        for (const dispose of cleanups.reverse()) {
          try {
            dispose()
          } catch {
            // 释放失败只影响这一份资源。
          }
        }
      }
    })

    // 被 release 或更新的一次顶掉：这一轮没有落地，一条记录都不要碰。
    if (!ok) return

    if (guardFailure !== undefined) {
      capabilities.warnOnce(
        'guard-failed',
        '安装 tools.guard() 执行守卫失败（agent=' + state.agent.id + '）：' + guardFailure,
      )
    }
    if (restrictFailure !== undefined) {
      capabilities.warnOnce(
        'restrict-failed',
        '施加 tools.restrict() 失败（agent=' + state.agent.id + '）：' + restrictFailure,
      )
    }
    if (!restrictAttempted) {
      capabilities.warnOnce(
        'no-restrict',
        guardActive
          ? '当前宿主不支持 tools.restrict()：停用目标仍在模型清单里，调用由 tools.guard() 拦截'
          : '当前宿主不支持 tools.restrict() 或 tools.guard()，策略已保存但工具仍可用',
      )
    }

    // 复验：restrict 只作用于继承来的全局工具，agent 作用域自己注册的同名工具不受影响；
    // 这些残留若已装成 guard，就是「仍可见但已拦截」，否则才是真正关不掉。
    // PTC 根的 getAll() 恒为 run_code，看不到绑定名，这里的残留为空属预期。
    let remaining: readonly string[] = hidden
    try {
      const after = new Set<string>()
      for (const definition of tools.getAll(state.agent.raw)) {
        if (typeof definition?.name === 'string') after.add(definition.name)
      }
      remaining = hidden.filter((name) => after.has(name))
    } catch {
      // 读不到复验视图时按最保守的解释：目标仍可见。
    }
    const guardedNow = guardActive ? remaining : []
    const stuckNow = guardActive ? [] : remaining
    if (stuckNow.length > 0) {
      ctx.logger.warn(
        'dsh-plugin-pack: 以下工具未能隐藏且没有执行守卫拦截，模型仍可调用：' + stuckNow.join(', '),
      )
    }

    state.key = planned !== null || guardActive ? key : ''
    state.denied = planned ?? []
    state.stuck = stuckNow
    state.guarded = guardedNow
  }

  /**
   * per-agent 生命周期。编排在 `src/core/lifecycle.ts`，这里只交本域的落地与撤销。
   *
   * 两条纪律留在这里：同一 id 再装配一次要重建（新 state 的 key 是空的，不重建的话
   * 「没变就跳过」会直接返回，旧掩码永远留在宿主上），以及 `byId` 是强引用表必须
   * 随 agent 消失一起删。
   */
  const lifecycle = createAgentLifecycle<AgentLike, AgentState>({
    name: 'dsh-plugin-pack',
    logger: ctx.logger,
    agents: () => ctx.get('agents') as { list?: () => unknown } | undefined,
    agentOf: (payload) => asAgentLike(asRecord(payload)?.['agent']),
    prepare: (agent) => ({ agent, key: '', stuck: [], guarded: [], denied: [], snapshot: null }),
    apply: (state) => applyOne(state),
    dispose: (state) => {
      // 释放失败由 reconcile 记 warn，Agent 已经消失，这里没有别的要收尾。
      reconcile.release(state.agent.id)
      // `byId` 是强引用表：只加不减的话，每开过一个会话就永久留下两条记录
      // （agent id 与 session id），进程活多久就涨多久。删掉即「查不到就不动」，
      // 与装配侧「宁可放开，也不要误删」的兜底是同一套语义。
      byId.delete(state.agent.id)
      byId.delete(state.agent.session.id)
    },
  })

  /**
   * 装配 waterfall。必须 await next() 并透传它的返回值：吞掉返回等于把后续
   * 监听器与 fallback 一起短路，别的插件的装配改动会整段消失。
   *
   * 过滤做两次：先改 payload 让下游少做点事，再看下游返回的对象——有的监听器会
   * 返回新数组覆盖 sections，只改 payload 那份就被丢掉了。
   */
  const onAssemble = async (
    payload: unknown,
    context: unknown,
    next: () => Promise<unknown>,
  ): Promise<unknown> => {
    let removed: ReadonlySet<string> | null = null
    try {
      const assembly = asPresentation(payload)
      if (assembly !== null) {
        const snapshot = lookupSnapshot(context)
        if (snapshot !== null && snapshot.sections.size > 0) {
          removed = snapshot.sections
          const kept = keepSections(assembly.sections, removed)
          if (kept.length !== assembly.sections.length) assembly.sections = kept
        }
      }
    } catch (error) {
      // 装配路径上永不抛：抛出去整个请求就没了。
      capabilities.warnOnce('assemble', '提示词段过滤失败，本轮按原样装配：' + String(error))
      removed = null
    }

    const result = await next()
    if (removed === null) return result
    try {
      const out = asPresentation(result)
      if (out !== null && out !== asPresentation(payload)) {
        const kept = keepSections(out.sections, removed)
        if (kept.length !== out.sections.length) return { ...out, sections: kept }
      }
    } catch {
      // 下游结果的形状不在预期内：原样返回，不冒改坏整个请求的风险。
    }
    return result
  }

  /**
   * 工具表在会话创建之后才变化（插件晚注册、换根、目录补扫后拿到完整工具面）：
   * 重算一次已登记的会话。宿主每次注册/限制都会发 tools/change，所以做尾随去抖，
   * 自己 restrict 产生的事件在下一轮因名单不变而跳过，不会形成循环。
   */
  let toolsTimer: ReturnType<typeof setTimeout> | null = null
  let reapplyChain: Promise<void> | null = null
  let reapplyAgain = false
  const rerunAfterToolsChange = (): void => {
    if (reapplyChain !== null) {
      reapplyAgain = true
      return
    }
    reapplyChain = lifecycle
      .applyAll()
      .catch((error: unknown) => ctx.logger.warn('dsh-plugin-pack: 工具变化后重算失败：' + String(error)))
      .finally(() => {
        reapplyChain = null
        if (reapplyAgain) {
          reapplyAgain = false
          rerunAfterToolsChange()
        }
      })
  }
  const onToolsChange = (): void => {
    if (toolsTimer !== null) clearTimeout(toolsTimer)
    toolsTimer = setTimeout(() => {
      toolsTimer = null
      rerunAfterToolsChange()
    }, 50)
    toolsTimer.unref?.()
  }

  /**
   * 进入下一步前的补施加。宿主在 pre-step 之前已经用 `ToolStep.capture` 固定本步的
   * 工具声明，所以这里追不回当前步的工具；它只兜后续步骤与提示词装配。首轮不泄漏
   * 靠完整缓存上的早 bootstrap 与 `agent/created`，缓存残缺时由 catalog 的重扫补齐。
   * `ensure` 不会抛错，且一定调用 `next()`。
   */
  const onPreStep = async (payload: unknown, next: () => Promise<unknown>): Promise<unknown> => {
    try {
      const raw = asRecord(payload)?.['agent']
      if (raw !== undefined) await lifecycle.ensure({ agent: raw })
    } catch (error) {
      capabilities.warnOnce('pre-step', 'pre-step 补施加失败，本轮不改变限制：' + String(error))
    }
    return await next()
  }

  const offCreated = ctx.on('agent/created', lifecycle.created)
  // 事件名必须带斜杠，与宿主 emit 的字符串逐字一致；写成点号不会报错，也永远不会被调用。
  const offDisposed = ctx.on('agent/disposed', lifecycle.disposed)
  const offToolsChange = ctx.on('tools/change', onToolsChange)
  let offPreStep: (() => void) | null = null
  try {
    offPreStep = ctx.on('agent/pre-step', onPreStep)
  } catch {
    capabilities.warnOnce('no-pre-step', '宿主没有 agent/pre-step，恢复会话只能靠 bootstrap 补施加')
  }
  let offAssemble: (() => void) | null = null
  try {
    offAssemble = ctx.on('system-prompt/assemble', onAssemble)
    capabilities.notePromptFilter(true)
  } catch (error) {
    capabilities.warnOnce('no-waterfall', '宿主不支持 system-prompt/assemble，停用只对工具生效：' + String(error))
  }

  const stopAll = (): void => {
    if (toolsTimer !== null) {
      clearTimeout(toolsTimer)
      toolsTimer = null
    }
    reapplyAgain = false
    for (const off of [offCreated, offDisposed, offToolsChange, offPreStep, offAssemble]) {
      if (off === null) continue
      try {
        off()
      } catch {
        // 退订失败不影响后续释放。
      }
    }
    // 资源在 reconciler 里；逐个释放，失败只 warn。
    lifecycle.releaseAll()
    byId.clear()
  }

  ctx.effect(() => stopAll)

  const support = (): Support => capabilities.support()

  return {
    reapply: () => lifecycle.applyAll(),
    // 插件重载后补一次施加：已有会话不会再收到 `agent/created`，不补的话它们会一直
    // 没有限制。编排在 core 的 `lifecycle`。
    bootstrap: () => lifecycle.bootstrap(),
    stopAll,
    stuck: () => {
      const out = new Set<string>()
      for (const state of lifecycle.values()) for (const name of state.stuck) out.add(name)
      return [...out].sort()
    },
    guarded: () => {
      const out = new Set<string>()
      for (const state of lifecycle.values()) for (const name of state.guarded) out.add(name)
      return [...out].sort()
    },
    support,
  }
}
