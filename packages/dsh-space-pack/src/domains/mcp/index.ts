import { readFetchFace, registerRoutes, type BindDomain } from '../../core/index.js'
import type { DomainOptions } from '../../domain.js'
import { bindDomain } from './command.js'
import { effective } from './effective.js'
import { installHooks, type ResolvedServer } from './hooks.js'
import { readOfficial, recentMcpTimings } from './official.js'
import { handleApply, handleGlobal, handleServers, handleWorkspace, lastAppliedCommands, type RouteContext, type RouteDeps } from './routes.js'
import { hasResourceProvider } from './shield.js'
import { loadState } from './store.js'

/** 插件名，同时是 bundle patch 的 entry id。 */
export const name = 'dsh-mcp-pack'

/**
 * 官方 mcpManager / settings / agents 都是可选运行时服务：通过 `ctx.get` 与
 * `ctx.inject` 探测，缺失时 MCP 域显式不可用而不是阻止整个 Space Pack 装配。
 */
export const inject = ['loader'] as const

/** 宿主按完整 pathname 匹配，`/api` 前缀不能省。 */
const ROUTES = {
  global: '/api/mcp-pack/global',
  workspace: '/api/mcp-pack/workspace',
  apply: '/api/mcp-pack/apply',
  diag: '/api/mcp-pack/diag',
  servers: '/api/mcp-pack/servers',
} as const

interface PluginContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  on(event: string, listener: (...args: never[]) => unknown): () => void
  logger: { info(message: string): void; warn(message: string): void }
}

export function apply(
  ctx: unknown,
  options: DomainOptions = {},
): { reapply: () => Promise<void>; dispose: () => void; bind: BindDomain } {
  const context = ctx as PluginContext
  const isEnabled = options.enabled ?? (() => true)

  const diag = {
    agents: [] as ReturnType<ReturnType<typeof installHooks>['stats']>['agents'],
    availability: { ok: false, reason: null as string | null, manager: false, settings: false, namespace: null as string | null },
    rows: 0,
  }

  const refreshDiag = (): void => {
    try {
      const official = readOfficial(context)
      diag.availability = {
        ok: official.available,
        reason: official.reason,
        manager: official.managerAvailable,
        settings: official.settingsAvailable,
        namespace: official.namespace,
      }
      diag.rows = official.rows.length
      diag.agents = hooks.stats().agents
    } catch {
      // 诊断失败不影响主路径。
    }
  }

  /** 一次重算期间复用同一份官方清单，避免每个活跃 agent 都重读一次昂贵的 settings.describe()。 */
  let sharedOfficial: ReturnType<typeof readOfficial> | null = null

  /** 按 cwd 求当前应禁用的服务器与可见资源服务器。求值来自官方清单 × pack 策略同一份结论。 */
  const resolve = async (cwd: string): Promise<{ servers: readonly ResolvedServer[] }> => {
    const policy = await loadState(cwd)
    const official = sharedOfficial ?? readOfficial(context)
    const evaluated = effective({ policy, rows: official.rows, complete: official.available })
    const servers: ResolvedServer[] = []
    for (const [index, row] of official.rows.entries()) {
      const resolved = evaluated.rows[index]
      if (resolved === undefined) continue
      servers.push({
        serverName: row.serverName,
        open: resolved.open,
        resourceVisible: row.source !== 'retained' && row.configured && hasResourceProvider(row.status),
      })
    }
    return { servers }
  }

  const knownServers = async (): Promise<readonly string[]> => readOfficial(context).rows.map((row) => row.serverName)

  const hooks = installHooks({
    context: { get: (key) => context.get(key), on: (event, listener) => context.on(event, listener), logger: context.logger },
    enabled: isEnabled,
    resolve,
    knownServers,
  })

  const afterWrite = async (): Promise<void> => {
    try {
      sharedOfficial = readOfficial(context)
    } catch {
      sharedOfficial = null
    }
    try {
      await hooks.reconcileAll()
    } finally {
      sharedOfficial = null
    }
  }

  const bind = bindDomain(context, afterWrite)
  context.inject(['agents'], () => {
    void hooks.bootstrap().catch((error) => {
      context.logger.warn(`${name}: 补落地失败：${String(error)}`)
    })
  })
  for (const service of ['mcpManager', 'settings'] as const) {
    context.inject([service], () => {
      void hooks.reconcileAll().then(() => refreshDiag()).catch((error) => {
        context.logger.warn(`${name}: ${service} 就绪后重算失败：${String(error)}`)
      })
    })
  }

  refreshDiag()

  context.effect(() => () => {
    hooks.dispose()
  })

  context.inject(['connection'], () => {
    const face = readFetchFace(context)
    if (face === null) {
      context.logger.warn(`${name}: connection 服务在册但没有 fetch.register，路由未注册`)
      return
    }
    const routeCtx: RouteContext = { get: (key) => context.get(key), logger: context.logger, label: name }
    const deps: RouteDeps = {}
    const dispose = registerRoutes(
      face,
      ROUTES,
      {
        diag: async () => {
          refreshDiag()
          return {
            ok: true,
            value: {
              ...diag,
              lastApplied: lastAppliedCommands(),
              timings: recentMcpTimings(20),
            },
          }
        },
        global: () => handleGlobal(routeCtx, deps),
        servers: (body) => handleServers(routeCtx, body, { afterWrite }),
        workspace: (body) => handleWorkspace(routeCtx, body, deps),
        apply: (body) => handleApply(routeCtx, body, { afterWrite }),
      },
      (path, error) => context.logger.warn(`${name}: 注册路由失败（${path}）：${String(error)}`),
    )
    context.effect(() => dispose)
  })

  context.logger.info(`${name}: applied（官方 mcp-manager 清单 + pack 策略 + 服务器级遮蔽）`)
  return {
    reapply: afterWrite,
    dispose: () => {
      hooks.dispose()
    },
    bind,
  }
}
