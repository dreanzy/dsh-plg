import { loadAdapters, loadMcpClientModule, probeAdapters, type AdapterProbe } from './adapter.js'
import { createGate, suppressedServers } from './gate.js'
import { mountMcpServer, type MountHandle } from './mount.js'
import { readFetchFace, registerRoutes, type BindDomain } from '../../core/index.js'
import type { DomainOptions } from '../../domain.js'
import { bindDomain } from './command.js'
import { installHooks } from './hooks.js'
import { scanRows } from './inventory.js'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { createPool } from './pool.js'
import { readOwned, type OwnedServers } from './servers.js'
import { handleApply, handleGlobal, handleServers, handleWorkspace, lastAppliedCommands, type RouteContext, type RouteDeps } from './routes.js'
import { createInventoryState, sectionText } from './state.js'
import { createScopeSnapshot, fingerprintOf, type ScopeSnapshot } from './snapshot.js'
import { diagPath, loadState } from './store.js'
import { createOnDemandTools } from './tools.js'
import type { LoaderFace } from './types.js'

/** 插件名，同时是 bundle patch 的 entry id。 */
export const name = 'dsh-mcp-pack'

/**
 * 硬依赖只有 `loader`：MCP 行是组合里的 entry，只有 Loader 能枚举它们。
 *
 * `tools` 与 `systemPrompt` 是可选的：`eager` 模式下本插件不注册任何东西，
 * 缺这些服务的 profile 也要能装配。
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
  plugin(plugin: unknown, config?: unknown): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  on(event: string, listener: (payload: unknown) => unknown): () => void
  baseUrl?: unknown
  logger: { info(message: string): void; warn(message: string): void }
}

/** 运行期自检状态。面板与 `/diag` 都读它。 */
interface Diagnostics {
  adapters: AdapterProbe
  toolsRegistered: boolean
  toolsError: string | null
  sectionRegistered: boolean
  hooksInstalled: boolean
  rowsSeen: number
  /** 被闸门摘掉、当前没有挂载的 server。 */
  suppressed: string[]
  /** 托管定义里的 server 名。 */
  owned: string[]
  /** 当前真的挂上去的托管 server。 */
  mounted: string[]
  /**
   * 托管 server 最近一次挂载失败的原因，按 server 名索引。
   *
   * 只有 `eager` 模式会挂载，所以「不在 `mounted` 里」不能单独当失败判据——
   * `dynamic` 的行本来就不挂。这份表才是失败的唯一证据，挂载成功即删。
   */
  mountErrors: Record<string, string>
}

function scanOf(context: PluginContext) {
  const loader = context.get('loader') as LoaderFace | undefined
  if (loader === undefined) return { rows: [], complete: false, warnings: ['宿主没有 loader 服务'] }
  return scanRows(loader)
}

/**
 * 建共享快照：行发现走 Loader，读盘按 cwd 读 pack 策略与托管定义。
 *
 * 一份实例服务三处：根 state（名册段）、每个 agent 的视图、`mcp_load` 的目标查表。
 * 这样才能保证「面板上看到的」与「模型能加载的」是同一次求值的结果。
 */
function createStore(context: PluginContext): ScopeSnapshot {
  return createScopeSnapshot({
    scan: () => scanOf(context),
    load: async (cwd) => {
      const policy = await loadState(cwd)
      const owned = await readOwned()
      return { policy, owned: owned.value, warnings: owned.warnings }
    },
    fingerprint: fingerprintOf,
  })
}

export function apply(
  ctx: unknown,
  options: DomainOptions = {},
): { reapply: () => Promise<void>; dispose: () => void; bind: BindDomain } {
  const context = ctx as PluginContext
  /** 域开关：缺省视为启用。 */
  const isEnabled = options.enabled ?? (() => true)
  const snapshot = createStore(context)
  const state = createInventoryState(snapshot, null)
  const pool = createPool()
  const baseUrl = typeof context.baseUrl === 'string' ? context.baseUrl : undefined
  const diag: Diagnostics = {
    adapters: { ok: false, defineTool: false, createMcpToolDefinition: false, error: '尚未探测' },
    toolsRegistered: false,
    toolsError: null,
    sectionRegistered: false,
    hooksInstalled: false,
    rowsSeen: 0,
    suppressed: [],
    owned: [],
    mounted: [],
    mountErrors: {},
  }

  /** 上一次真正写盘的内容指纹，用来跳过没有变化的重复写。 */
  let lastDiagBody: string | null = null
  /** 串行化写盘：多个 agent 同时落地时，并发写同一路径会互相覆盖。 */
  let diagQueue: Promise<void> = Promise.resolve()

  /**
   * 诊断内容的指纹。
   *
   * `at` 不参与比较：它每次都变，带上它就等于「永不重复」，内容比对就没有意义了。
   */
  const diagFingerprint = (): string =>
    JSON.stringify({
      ...diag,
      poolSize: pool.size(),
      lastApplied: lastAppliedCommands(),
      agents: hooks.stats().agents,
      // 名册原文：确认「server 有没有出现在系统提示里」最直接的证据。
      inventory: sectionText(state),
    })

  const serializeDiag = (): string =>
    JSON.stringify(
      {
        at: new Date().toISOString(),
        ...diag,
        poolSize: pool.size(),
        lastApplied: lastAppliedCommands(),
        agents: hooks.stats().agents,
        inventory: sectionText(state),
      },
      null,
      2,
    ) + '\n'

  /**
   * 把自检快照落到 `$DSH_HOME/state/space-pack/mcp/diag.json`。
   *
   * 为什么需要它：桌面版的 HTTP 走 `dsh-app://` 协议，命令行拿不到那些接口；
   * 排查只能靠浏览器控制台。落盘之后，出问题时有据可查，不必每次都要求用户
   * 复制一段 JSON 出来。
   *
   * 三条纪律：
   * 1. **内容没变就不写**：以前每个 agent 落地都写一次，N 个会话就是 N 次磁盘写。
   * 2. **写盘串行**：并发 rename 到同一路径会互相覆盖，落盘内容反而不可信。
   * 3. **绝不让调用方等**：诊断是旁路，热路径上只排队，不 await。
   */
  const flushDiag = (options: { readonly force?: boolean } = {}): void => {
    const body = diagFingerprint()
    if (options.force !== true && body === lastDiagBody) return
    lastDiagBody = body
    diagQueue = diagQueue.then(async () => {
      try {
        await writeFileAtomic(diagPath(), serializeDiag(), { mode: 0o600, dirMode: 0o700 })
      } catch {
        // 写不了就算了，不影响主路径。
      }
    })
  }

  /**
   * 预加载闸门：`dynamic`/`lazy` 的行根本不挂载。
   *
   * 与 `shield.ts` 的分工：闸门让进程压根不起（模型与 `mcp-resources` 都看不到），
   * 遮蔽只是兜住「已经挂载的全局工具」。两者叠加才是完整的按需语义。
   */
  const gate = createGate({
    context: { get: (key) => context.get(key), on: (event, listener) => context.on(event, listener), logger: context.logger },
    // 策略未就绪时返回 null：闸门什么都不做，等下一轮。
    // 同时给出 enabled 与 mode：只看 mode 会让「工作区禁用 + default eager」的行照常挂载。
    mountOf: (serverName) => {
      // 域被关掉：所有行都按「不挂载」处理，闸门会逐个 suppress。
      if (!isEnabled()) return { enabled: false, mode: 'eager' }
      const policy = state.policyOf(serverName)
      return policy === null ? null : { enabled: policy.enabled, mode: policy.mode }
    },
  })

  /**
   * 托管 server 的挂载同步。
   *
   * 规则只有一条：**只有 `eager` 才真正挂上去**。`dynamic`/`lazy` 走池，与用户配置的
   * 行完全同一套路径。挂载用 `ctx.plugin`，不写任何文件。
   */
  const mounts = new Map<string, MountHandle>()
  /** 挂载失败原因，与 `mounts` 同步维护：成功挂上或不再需要挂载时删掉。 */
  const mountErrors = new Map<string, string>()
  let mcpModule: unknown = null

  const syncMounts = async (): Promise<void> => {
    // 域被关掉：把所有托管 server 摘下来，池子也不保留连接。
    if (!isEnabled()) {
      for (const handle of mounts.values()) handle.dispose()
      mounts.clear()
      mountErrors.clear()
      diag.mounted = []
      diag.mountErrors = {}
      return
    }
    const owned: OwnedServers = (await readOwned()).value
    diag.owned = Object.keys(owned.servers).sort((left, right) => left.localeCompare(right))
    if (mcpModule === null) {
      mcpModule = await loadMcpClientModule(context.get('loader'), baseUrl)
    }
    for (const [serverName, def] of Object.entries(owned.servers)) {
      const mode = state.policyOf(serverName)?.mode ?? 'dynamic'
      const existing = mounts.get(serverName)
      try {
        if (mode === 'eager' && existing === undefined) {
          mounts.set(serverName, mountMcpServer(context, mcpModule, serverName, def))
          mountErrors.delete(serverName)
        } else if (mode !== 'eager' && existing !== undefined) {
          existing.dispose()
          mounts.delete(serverName)
          mountErrors.delete(serverName)
        }
      } catch (error) {
        // 失败原因留在 diag 里：面板要能说「这行没挂上，原因是这个」。
        mountErrors.set(serverName, String(error))
        context.logger.warn(`${name}: 挂载托管 server 失败（${serverName}）：${String(error)}`)
      }
    }
    for (const [serverName, handle] of mounts) {
      if (owned.servers[serverName] === undefined) {
        handle.dispose()
        mounts.delete(serverName)
        mountErrors.delete(serverName)
      }
    }
    diag.mounted = [...mounts.keys()].sort((left, right) => left.localeCompare(right))
    refreshMountErrors()
  }

  /**
   * 从宿主的连接状态刷新「没连上」的托管 server。
   *
   * 挂载是异步的：`ctx.plugin` 不 await，`mcp-client` 的 apply 自己连接、自己重试。
   * 所以「连上没有」只能读它公布的状态（`connectionStatusOf(fiber)`），不能靠 catch——
   * catch 只覆盖同步错误（模块缺 apply 之类）。不读状态的话，一台起不来的 server
   * 在面板上和正常的一模一样。
   */
  const refreshMountErrors = (): void => {
    const face = mcpModule as
      | { connectionStatusOf?: (fiber: unknown) => { current(): unknown } | undefined }
      | null
    const statusOf = face?.connectionStatusOf
    // 拿不到状态接口（老宿主模块）时仍要把同步 catch 记下的失败导出去。
    if (typeof statusOf === 'function') {
      for (const [serverName, handle] of mounts) {
        try {
          const status = statusOf.call(mcpModule, handle.fiber)?.current() as
            | { state?: string; lastError?: string }
            | undefined
          if (status === undefined) continue
          // `connecting` 是正常过渡态；其余三种都意味着此刻没有可用连接。
          const broken =
            status.state === 'failed' ||
            status.state === 'waiting-credentials' ||
            status.state === 'reconnecting'
          if (broken) mountErrors.set(serverName, String(status.lastError ?? status.state))
          else mountErrors.delete(serverName)
        } catch {
          // 状态读不出来不影响挂载本身。
        }
      }
    }
    diag.mountErrors = Object.fromEntries([...mountErrors].sort(([left], [right]) => left.localeCompare(right)))
  }

  /**
   * 刷新自检快照。
   *
   * `rowsSeen` 是「发现的行数」（含托管行），与面板列出的行一致；不是名册行数。
   */
  const noteRows = () => {
    try {
      diag.rowsSeen = snapshot.read(null)?.rows.length ?? 0
    } catch {
      // 诊断失败不影响主路径。
    }
    diag.suppressed = [...suppressedServers(context.get('loader'))]
    flushDiag()
  }

  // 首次重算 → 闸门 → 快照：顺序不能反。
  // 闸门依赖策略缓存；快照要在闸门之后写，否则落盘的是「还没摘」的状态。
  void state.refresh()
    .then(() => gate.reconcile())
    .then(() => syncMounts())
    .then(() => {
      noteRows()
    })
    .catch((error) => {
      context.logger.warn(`${name}: 首次重算或闸门失败：${String(error)}`)
    })
  gate.attach()

  // 刻意不在 root ctx 上注册名册段。
  //
  // 两个原因：宿主在同一层内禁止同名段重复注册，root 段会让每个 agent 的段都撞上它；
  // 而 root 段只能按 default 求值，对「绑定 pack 里启用、default 里禁用」的行永远是空名册。
  diag.sectionRegistered = false

  // 按 agent 落地工作区策略。
  const hooks = installHooks({
    context: { get: (key) => context.get(key), on: (event, listener) => context.on(event, listener), logger: context.logger },
    pool,
    scan: () => scanOf(context),
    snapshot,
    // 每个 agent 落地后刷新自检快照，省得排查时还要用户手动点开面板。
    onSettled: () => noteRows(),
    enabled: isEnabled,
    // 按该 agent 的 cwd 求值，返回需要遮蔽的 server 名（dynamic/lazy 行）。
    shieldedServers: async (agent, cwd) => {
      // 域被关掉：不遮蔽任何 server（工具照常对模型可见）。
      if (!isEnabled()) return []
      // 用同一份快照：这里以前自己扫一遍 Loader，既重复又漏掉托管行。
      const view = await snapshot.refresh(cwd, agent)
      const servers: string[] = []
      // policies 与名册段、`mcp_load` 同出一份求值：这里只筛选，不重算。
      for (const [serverName, policy] of view.policies) {
        // 只放过「启用 + eager」：闸门对**其余全部**走 suppress（`gate.ts` 的 run），
        // 包括「禁用 + eager」——那些行会被摘掉，工具根本不存在。这里的遮蔽是**闸门失败**
        // 之后的兜底（loader 不可用、suppress 抛错时工具已经注册且没被摘），不是常规路径。
        // 本机 10 台全是 lazy，可收窄集里没有它们的工具，`deny` 恒空——只有「已挂载却没被
        // 摘掉」这种异常情形才会真的施加 restriction。别把它当成主要防线。
        if (policy.enabled && policy.mode === 'eager') continue
        servers.push(serverName)
      }
      return servers
    },
  })
  diag.hooksInstalled = true

  /**
   * 写后重算：策略重读 → per-agent 视图 → 闸门 → 挂载同步 → 自检快照。
   *
   * per-agent 视图不会自己更新：保存后必须重算，否则会话里还是旧名册。
   * 面板保存与 `/sp mcp` 共用这一条，两边的生效边界不会分叉。
   */
  const afterWrite = async (): Promise<void> => {
    await state.refresh()
    await hooks.reconcileAll()
    await gate.reconcile()
    await syncMounts()
    // 开关切换后按需工具要跟着增删：关掉时释放，重开时补注册（幂等）。
    await registerTools()
    noteRows()
  }

  // 命令入口：一条 `/sp` 汇聚四域，这里只交出本域的读写面（写后链与面板同一套）。
  const bind = bindDomain(context, afterWrite)
  // 必须等 agents 就绪再补：恢复的会话不会再收到 agent/created，
  // 而 apply 那一刻 agents 常常还没注册，直接 get 会拿到 undefined 然后静默放弃。
  context.inject(['agents'], () => {
    void hooks.bootstrap().catch((error) => {
      context.logger.warn(`${name}: 补落地失败：${String(error)}`)
    })
  })

  // 按需工具：取宿主导出后注册到全局工具表。
  //
  // **可重入**：域开关可能在运行中被切换，`reapply` 会再调一次。注册成功的三个
  // disposer 收集起来，关闭时逐个释放；重开时重新探测。这一条是 ADR-0023 里
  // 「MCP 按需工具只在装配时注册一次」那个局限的修法。
  let toolDisposers: Array<() => unknown> = []
  let adaptersReady: Awaited<ReturnType<typeof loadAdapters>> | null = null

  const releaseTools = (): void => {
    for (const dispose of toolDisposers.splice(0)) {
      try {
        dispose()
      } catch {
        // 释放失败只影响内存，下次重新注册会重建。
      }
    }
    diag.toolsRegistered = false
  }

  const registerTools = async (): Promise<void> => {
    if (!isEnabled()) {
      releaseTools()
      diag.toolsError = '域已关闭，按需工具未注册'
      return
    }
    if (diag.toolsRegistered) return
    try {
      if (adaptersReady === null) {
        const probe = await probeAdapters(context.get('loader'), baseUrl)
        diag.adapters = probe
        if (!probe.ok) {
          diag.toolsError = '宿主适配器不可用'
          context.logger.warn(`${name}: 宿主适配器不可用：${String(probe.error)}`)
          return
        }
        adaptersReady = await loadAdapters(context.get('loader'), baseUrl)
      }
      const adapters = adaptersReady
      const { load, unload, call } = createOnDemandTools({
        defineTool: adapters.defineTool,
        pool,
        resolveTarget: (targetName, callingAgent) => {
          // 有 agent 就按它绑定的 pack 求值；没有（理论上不会）退回 default。
          if (callingAgent !== null && typeof callingAgent === 'object') {
            const scope = hooks.scopeOf(callingAgent)
            if (scope !== null) return scope.inventory.target(targetName)
          }
          return state.target(targetName)
        },
        resolveFactory: async () => adapters.createMcpToolDefinition,
        logger: context.logger,
      })
      const tools = context.get('tools') as { register?(definition: unknown): () => unknown } | undefined
      if (tools === undefined || typeof tools.register !== 'function') {
        diag.toolsError = 'tools 服务不可用'
        context.logger.warn(`${name}: tools 服务不可用，按需工具未注册`)
        return
      }
      toolDisposers.push(tools.register(load), tools.register(unload), tools.register(call))
      diag.toolsRegistered = true
      diag.toolsError = null
    } catch (error) {
      diag.toolsError = String(error)
      context.logger.warn(`${name}: 注册按需工具失败：${String(error)}`)
    }
  }

  void registerTools()

  context.effect(() => () => {
    releaseTools()
    for (const handle of mounts.values()) handle.dispose()
    mounts.clear()
    gate.dispose()
    hooks.dispose()
    void pool.closeAll().catch(() => undefined)
  })

  context.inject(['connection'], () => {
    const face = readFetchFace(context)
    if (face === null) {
      context.logger.warn(`${name}: connection 服务在册但没有 fetch.register，路由未注册`)
      return
    }
    const routeCtx: RouteContext = { get: (key) => context.get(key), logger: context.logger, label: name }
    const deps: RouteDeps = { snapshot }
    const dispose = registerRoutes(
      face,
      ROUTES,
      {
        diag: async () => {
          // 实时重算：`noteRows` 只在启动与写入后跑，拿不到「现在」的闸门状态。
          try {
            await state.refresh()
            diag.rowsSeen = snapshot.read(null)?.rows.length ?? 0
            diag.suppressed = [...suppressedServers(context.get('loader'))]
          } catch {
            // 诊断失败不影响响应。
          }
          // 连接状态是异步到达的：每次读诊断都重采一次，面板打开就能看到「连不上」。
          refreshMountErrors()
          // 显式请求：无论内容是否变化都落一次盘（时间戳会刷新）。
          flushDiag({ force: true })
          return {
            ok: true,
            value: {
              ...diag,
              gate: gate.stats(),
              lastApplied: lastAppliedCommands(),
              poolSize: pool.size(),
              poolKeys: [...pool.keys()],
              baseUrl: baseUrl ?? null,
            },
          }
        },
        global: () => handleGlobal(routeCtx, deps),
        servers: (body) =>
          handleServers(routeCtx, body, {
            afterWrite: async () => {
              // 托管定义变了：策略与视图都要重读。
              snapshot.invalidate()
              await state.refresh()
              // 定义变了，已落地会话的视图与闸门都要重算：新增的 server 得能立刻
              // 出现在名册里、并按其模式决定挂不挂。
              await hooks.reconcileAll()
              await gate.reconcile()
              await syncMounts()
              noteRows()
            },
          }),
        workspace: (body) => handleWorkspace(routeCtx, body, deps),
        apply: (body) =>
          handleApply(routeCtx, body, {
            snapshot,
            afterWrite,
          }),
      },
      (path, error) => context.logger.warn(`${name}: 注册路由失败（${path}）：${String(error)}`),
    )
    context.effect(() => dispose)
  })

  context.logger.info(`${name}: applied（行发现 + 策略 + 名册段 + 按需加载）`)
  return {
    reapply: afterWrite,
    dispose: () => {
      for (const handle of mounts.values()) handle.dispose()
      mounts.clear()
      gate.dispose()
      hooks.dispose()
    },
    bind,
  }
}
