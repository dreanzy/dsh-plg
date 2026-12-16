/**
 * 按 agent 落地服务器级遮蔽。
 *
 * 官方 mcp-manager 把服务器挂在全局层（loader、eager 工具、共享资源工具），
 * 官方 on-demand 加载的工具落在调用 agent 自己的 scope。因此对「当前工作区禁用」
 * 的服务器要三处一起遮：
 * 1. `tools.restrict({ deny })` 遮继承来的 loader / eager 工具与（无可见资源服务器时的）资源工具；
 * 2. agent 作用域 `tools.guard` 实时拒绝已加载到自身 scope 的工具与被禁服务器的资源调用；
 * 3. agent 作用域同名段回写 `mcp-resource-servers`，资源名册只列当前启用的服务器；
 *    每个被禁服务器再以同名空段 `mcp:<server>` 顶掉官方注入的服务器说明（server instructions）。
 *
 * `agent/created` 是 serial 派发，监听器抛错会让会话创建失败：所有失败路径 warn + 降级。
 */
import { cwdFromAgent, createReconciler } from '../../core/index.js'
import { RESOURCE_SERVERS_SECTION, resourceServersText } from './resource-section.js'
import { RESOURCE_TOOLS, denyNamesFor, isServerTool, resourceServerArg } from './shield.js'

/** 事件与服务面的最小形状。 */
export interface EventContext {
  get(name: string): unknown
  on(event: string, listener: (...args: never[]) => unknown): () => void
  logger: { warn(message: string): void }
}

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

function agentOf(payload: unknown): AgentLike | null {
  if (typeof payload !== 'object' || payload === null) return null
  return asAgent((payload as { agent?: unknown }).agent)
}

function toolsOf(agent: AgentLike): Record<string, unknown> | null {
  const get = agent.ctx?.get
  if (typeof get !== 'function' || agent.ctx === undefined) return null
  try {
    const service = agent.ctx.get('tools')
    return typeof service === 'object' && service !== null ? (service as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function promptOf(agent: AgentLike): Record<string, unknown> | null {
  if (agent.ctx === undefined) return null
  try {
    const service = agent.ctx.get('systemPrompt')
    return typeof service === 'object' && service !== null ? (service as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 该 agent 策略求值后的服务器状态。 */
export interface ResolvedServer {
  readonly serverName: string
  readonly open: boolean
  /** 官方 provider 是否已挂载出来，用于资源名册与资源工具判断。 */
  readonly resourceVisible: boolean
}

export interface ResolvedPolicy {
  readonly servers: readonly ResolvedServer[]
}

export interface HookDeps {
  readonly context: EventContext
  /** 域开关：关掉时所有 MCP 工具与资源都遮住。 */
  readonly enabled?: () => boolean
  /** 按工作区求值：官方清单 × pack 策略。实现方负责吞掉异常并返回可用的空集。 */
  readonly resolve: (cwd: string) => Promise<ResolvedPolicy>
  /** resolve 抛错时的兜底名册（通常直接读官方 manager 的服务器名），全部按禁用处理。 */
  readonly knownServers?: () => Promise<readonly string[]>
}

export interface AgentShieldScope {
  readonly agent: AgentLike
  readonly cwd: string
  readonly disabled: readonly string[]
  readonly visibleResources: readonly string[]
  readonly deny: readonly string[]
  readonly hasResourceSection: boolean
  readonly guardInstalled: boolean
  /** 已成功注册空同名段压住官方说明的服务器名。 */
  readonly shadowedInstructions: readonly string[]
  readonly sectionError: string | null
  readonly key: string
}

export interface Hooks {
  dispose(): void
  bootstrap(): Promise<void>
  reconcileAll(): Promise<void>
  scopeOf(agent: object): AgentShieldScope | null
  stats(): { readonly agents: readonly { readonly id: string; readonly cwd: string; readonly disabled: readonly string[]; readonly visibleResources: readonly string[]; readonly deny: number; readonly hasResourceSection: boolean; readonly guardInstalled: boolean; readonly shadowedInstructions: readonly string[] }[] }
}

export function installHooks(deps: HookDeps): Hooks {
  const isEnabled = deps.enabled ?? (() => true)
  const scopes = new WeakMap<object, AgentShieldScope>()
  const byId = new Map<string, AgentShieldScope>()
  const offs: Array<() => void> = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let running: Promise<void> | null = null
  let again = false
  const reconciler = createReconciler((message) => deps.context.logger.warn(`dsh-mcp-pack: ${message}`))

  function inheritedToolNames(agent: AgentLike): string[] {
    try {
      const tools = toolsOf(agent)
      const getAll = tools?.['getAll']
      if (typeof getAll !== 'function') return []
      const defs = (getAll as (target?: unknown) => unknown).call(tools) as readonly { name?: unknown }[] | undefined
      const names: string[] = []
      for (const def of defs ?? []) if (typeof def?.name === 'string') names.push(def.name)
      return names
    } catch {
      return []
    }
  }

  async function reconcileOnce(agent: AgentLike, cwd: string): Promise<AgentShieldScope | null> {
    let servers: readonly ResolvedServer[] = []
    try {
      const resolved = await deps.resolve(cwd)
      servers = resolved.servers
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 求值 ${agent.id} 的工作区策略失败：${String(error)}`)
      try {
        const names = deps.knownServers === undefined ? [] : await deps.knownServers()
        servers = names.map((serverName) => ({ serverName, open: false, resourceVisible: true }))
      } catch {
        servers = []
      }
    }
    const domainOn = isEnabled()
    const disabledSet = new Set(servers.filter((server) => !domainOn || !server.open).map((server) => server.serverName))
    const visibleResources = domainOn
      ? servers.filter((server) => server.open && server.resourceVisible).map((server) => server.serverName).sort()
      : []
    const deny = denyNamesFor(inheritedToolNames(agent), disabledSet, visibleResources.length)
    const key = JSON.stringify([[ ...disabledSet ].sort(), visibleResources, deny, domainOn])
    const previous = scopes.get(agent as object) ?? byId.get(agent.id)
    if (previous !== undefined && previous.key === key) return previous

    const live = { disabled: disabledSet, visibleResources }
    let sectionError: string | null = null
    let hasResourceSection = false
    let guardInstalled = false
    const shadowedInstructions: string[] = []
    const ok = await reconciler.apply(agent.id, () => {
      let disposeSection: (() => void) | null = null
      let disposeRestrict: (() => void) | null = null
      let disposeGuard: (() => void) | null = null
      const cleanups: Array<() => void> = []
      try {
        const prompt = promptOf(agent)
        const section = prompt?.['section']
        const sectionOrder = (): number => {
          if (typeof prompt?.['getSectionOrder'] !== 'function') return 3100
          const order = (prompt['getSectionOrder'] as (name: string) => unknown).call(prompt, 'MCP_SERVERS')
          return typeof order === 'number' ? order : 3100
        }
        if (typeof section === 'function') {
          try {
            const disposer = (section as (spec: unknown) => unknown).call(prompt, {
              name: RESOURCE_SERVERS_SECTION,
              order: sectionOrder(),
              interpolate: false,
              text: () => resourceServersText(live.visibleResources),
            })
            if (typeof disposer === 'function') {
              disposeSection = disposer as () => void
              hasResourceSection = true
              cleanups.push(disposeSection)
            }
          } catch (error) {
            sectionError = String(error)
            deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 注册资源名册段失败：${String(error)}`)
          }
          // 官方 mcp-client 给每台已连接服务器注册 `mcp:<server>` 说明段（server instructions），
          // 它不随 loader/工具被 restrict 遮住；被禁服务器用同名空段顶掉官方的 root 段。
          for (const serverName of [...disabledSet].sort()) {
            try {
              const disposer = (section as (spec: unknown) => unknown).call(prompt, {
                name: `mcp:${serverName}`,
                order: sectionOrder(),
                interpolate: false,
                text: () => '',
              })
              if (typeof disposer === 'function') {
                cleanups.push(disposer as () => void)
                shadowedInstructions.push(serverName)
              }
            } catch (error) {
              deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 遮蔽服务器说明段 mcp:${serverName} 失败：${String(error)}`)
            }
          }
        }
        const tools = toolsOf(agent)
        if (tools !== null && deny.length > 0 && typeof tools['restrict'] === 'function') {
          try {
            const disposer = (tools['restrict'] as (filter: unknown) => unknown).call(tools, { deny })
            if (typeof disposer === 'function') {
              disposeRestrict = disposer as () => void
              cleanups.push(disposeRestrict)
            }
          } catch (error) {
            deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 遮蔽 MCP 继承工具失败：${String(error)}`)
          }
        }
        if (tools !== null && typeof tools['guard'] === 'function') {
          try {
            const guard = (exec: { name?: unknown; arguments?: unknown }): string | undefined => {
              const name = exec?.name
              if (typeof name !== 'string') return undefined
              if (!isEnabled()) {
                if (isServerTool(name, live.disabled) || name.startsWith('mcp__') || RESOURCE_TOOLS.includes(name)) {
                  return 'MCP 域已被关闭，此工具不可用'
                }
                return undefined
              }
              if (RESOURCE_TOOLS.includes(name)) {
                const server = resourceServerArg(exec.arguments)
                if (server !== null && live.disabled.has(server)) return `MCP server "${server}" 在此工作区已禁用`
                return undefined
              }
              if (isServerTool(name, live.disabled)) {
                for (const server of live.disabled) {
                  if (name.startsWith(`mcp__${server}__`)) return `MCP server "${server}" 在此工作区已禁用`
                }
              }
              return undefined
            }
            const disposer = (tools['guard'] as (fn: unknown) => unknown).call(tools, guard)
            if (typeof disposer === 'function') {
              disposeGuard = disposer as () => void
              guardInstalled = true
              cleanups.push(disposeGuard)
            }
          } catch (error) {
            deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 安装 MCP 执行守卫失败：${String(error)}`)
          }
        }
      } catch (error) {
        deps.context.logger.warn(`dsh-mcp-pack: 为 ${agent.id} 落地遮蔽失败：${String(error)}`)
      }
      return () => {
        for (const dispose of cleanups.reverse()) {
          try {
            dispose()
          } catch {
            // 释放失败只影响这一份。
          }
        }
      }
    })
    if (!ok) return null
    const scope: AgentShieldScope = {
      agent,
      cwd,
      disabled: [...disabledSet].sort(),
      visibleResources,
      deny,
      hasResourceSection,
      guardInstalled,
      shadowedInstructions,
      sectionError,
      key,
    }
    scopes.set(agent as object, scope)
    byId.set(agent.id, scope)
    return scope
  }

  async function reconcileAllNow(): Promise<void> {
    for (const scope of [...byId.values()]) {
      try {
        await reconcileOnce(scope.agent, scope.cwd)
      } catch (error) {
        deps.context.logger.warn(`dsh-mcp-pack: 重算失败（agent=${scope.agent.id}）：${String(error)}`)
      }
    }
  }

  function schedule(): void {
    if (stopped) return
    if (running !== null) {
      again = true
      return
    }
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      running = reconcileAllNow().finally(() => {
        running = null
        if (again && !stopped) {
          again = false
          schedule()
        }
      })
    }, 80)
    if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
  }

  const onCreated = async (payload: unknown): Promise<void> => {
    try {
      const agent = agentOf(payload)
      if (agent === null) return
      const cwd = cwdFromAgent(agent)
      if (cwd === null) return
      await reconcileOnce(agent, cwd)
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 处理 agent/created 失败：${String(error)}`)
    }
  }
  const onDisposed = (payload: unknown): void => {
    try {
      const agent = agentOf(payload)
      if (agent === null) return
      reconciler.release(agent.id)
      scopes.delete(agent as object)
      byId.delete(agent.id)
    } catch (error) {
      deps.context.logger.warn(`dsh-mcp-pack: 处理 agent/disposed 失败：${String(error)}`)
    }
  }
  const onEvent = (): void => schedule()

  try {
    offs.push(deps.context.on('agent/created', onCreated as never))
    offs.push(deps.context.on('agent/disposed', onDisposed as never))
    offs.push(deps.context.on('tools/change', onEvent as never))
    offs.push(deps.context.on('mcp-manager/status', onEvent as never))
    offs.push(deps.context.on('settings/document-updated', onEvent as never))
  } catch (error) {
    deps.context.logger.warn(`dsh-mcp-pack: 订阅宿主事件失败：${String(error)}`)
  }

  return {
    dispose() {
      stopped = true
      again = false
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      for (const off of offs) {
        try {
          off()
        } catch {
          // 注销失败只影响这次卸载。
        }
      }
      offs.length = 0
      for (const id of [...byId.keys()]) reconciler.release(id)
      byId.clear()
    },
    async bootstrap() {
      const agents = deps.context.get('agents') as { list?: () => readonly unknown[] } | undefined
      const list = agents?.list
      if (typeof list !== 'function') return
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
        const cwd = cwdFromAgent(agent)
        if (cwd === null) continue
        try {
          await reconcileOnce(agent, cwd)
        } catch (error) {
          deps.context.logger.warn(`dsh-mcp-pack: 补落地失败（agent=${agent.id}）：${String(error)}`)
        }
      }
    },
    async reconcileAll() {
      await reconcileAllNow()
    },
    scopeOf(agent) {
      const direct = scopes.get(agent)
      if (direct !== undefined) return direct
      const id = (agent as { id?: unknown }).id
      return typeof id === 'string' ? byId.get(id) ?? null : null
    },
    stats() {
      return {
        agents: [...byId.values()].map((scope) => ({
          id: scope.agent.id,
          cwd: scope.cwd,
          disabled: scope.disabled,
          visibleResources: scope.visibleResources,
          deny: scope.deny.length,
          hasResourceSection: scope.hasResourceSection,
          guardInstalled: scope.guardInstalled,
          shadowedInstructions: scope.shadowedInstructions,
        })),
      }
    },
  }
}
