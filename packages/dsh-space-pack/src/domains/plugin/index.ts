import { defaultCatalogFeed, loadCompleteCatalog, setProfileDirHint, type CatalogFeed } from './catalog.js'
import { readFetchFace, registerRoutes, type BindDomain } from '../../core/index.js'
import type { DomainOptions } from '../../domain.js'
import { bindDomain } from './command.js'
import { installHooks, type PluginContext } from './hooks.js'
import {
  handleApply,
  handleGlobal,
  handleWorkspace,
  type Envelope,
  type RouteContext,
  type RouteDeps,
} from './routes.js'

/** 插件名，同时是 bundle patch 的 entry id。 */
export const name = 'dsh-plugin-pack'

/**
 * 硬依赖只有 tools：工具掩码与体积实测都取不到替代。
 *
 * 刻意不注入 systemPrompt（段过滤走事件订阅，装不上就降级为「只关工具」）、
 * 不注入 agents（hooks 自己维护会话表就够了）、不注入 connection
 * （无连接服务的 profile 也必须能装配；路由阶段再可选嵌套注入）。
 */
export const inject = ['tools'] as const

/** 路由路径。宿主按完整 pathname 匹配，/api 前缀不能省。 */
const ROUTES = {
  global: '/api/plugin-pack/global',
  workspace: '/api/plugin-pack/workspace',
  apply: '/api/plugin-pack/apply',
} as const

export function apply(
  ctx: unknown,
  options: DomainOptions & { readonly catalog?: CatalogFeed } = {},
): ReturnType<typeof installHooks> & { bind: BindDomain } {
  const context = ctx as PluginContext & { inject(names: readonly string[], callback: () => void): unknown }
  const enabled = options.enabled ?? (() => true)
  // 生产用同一个 defaultCatalogFeed；测试注入替身后，预热、hooks 与路由读的是同一份目录。
  const catalog = options.catalog ?? defaultCatalogFeed
  const hooks = installHooks(context, { enabled, catalog })

  // 当前 profile 的目录：目录扫描只认它，否则会扫到别的 profile 装过的包。
  // 不放进 inject——`profileContext` 只在由 dsh 启动的 profile 里存在，声明成硬依赖
  // 会让测试与非 profile 启动直接起不来。取不到就退回全扫，目录会标记残缺。
  try {
    const profile = context.get('profileContext') as { dir?: unknown } | undefined
    const dir = typeof profile?.dir === 'string' ? profile.dir : null
    setProfileDirHint(dir)
    if (dir === null) {
      context.logger.warn(name + ': 宿主没有 profileContext，插件目录将退回扫描全部 profile')
    }
  } catch (error) {
    setProfileDirHint(null)
    context.logger.warn(name + ': 读取 profileContext 失败，插件目录将退回扫描全部 profile：' + String(error))
  }

  // 预热插件目录：面板第一次打开时缓存已经在盘上，不用先空一轮「识别中」。
  // 它只影响速度与归属展示，失败绝不能影响插件装配。
  const warmup = loadCompleteCatalog(catalog, { warn: (message) => context.logger.warn(message) })
    .catch((error: unknown) => {
      context.logger.warn(name + ': 预热插件目录失败：' + String(error))
      return null
    })

  // 重载后补一次施加：已有会话不会再收到 agent/created，不补的话它们会一直
  // 没有限制，直到用户重开会话。失败只降级，不影响插件加载。
  //
  // `agents` 就绪后，先用盘上已有的完整缓存施加一次；不能等 `warmup` 把几百个包
  // 重新扫完。实测冷启动重扫要几十秒到几分钟，这期间会话已经会发请求，等重扫
  // 结束才 bootstrap 会让已停用插件的工具先注入一轮（PTC 根尤其明显）。缓存缺失
  // 或残缺时这一步什么都不改，仍由 `warmup` 完成后的第二次 bootstrap 接手。
  const bootstrap = (): Promise<void> =>
    hooks.bootstrap().catch((error: unknown) => {
      context.logger.warn(name + ': 重载后补施加失败：' + String(error))
    })
  context.inject(['agents'], () => {
    let cached: ReturnType<CatalogFeed['read']> = null
    try {
      cached = catalog.read()
    } catch (error) {
      context.logger.warn(name + ': 读取插件目录缓存失败，等预热完成后再施加：' + String(error))
    }
    const cachedKey = cached !== null && cached.complete !== false ? cached.key : null
    if (cachedKey !== null) void bootstrap()

    void warmup.then((loaded) => {
      if (loaded === null) {
        context.logger.warn(name + ': 插件目录多次重扫仍不完整，跳过重载补施加；目录完整后由路由重算')
        return
      }
      // 预热验证了指纹没变：盘上缓存就是最终结论，早先那次已经施加过，不再 release 后重加一遍。
      if (cachedKey !== null && loaded.key === cachedKey) return
      return bootstrap()
    })
  })

  // 命令入口：一条 `/sp` 汇聚四域，这里只交出本域的读写面。
  const bind = bindDomain(context, hooks.reapply)

  context.inject(['connection'], () => {
    const face = readFetchFace(context)
    if (face === null) {
      context.logger.warn(name + ': connection 服务在册但没有 fetch.register，路由未注册（策略仍生效）')
      return
    }
    const routeCtx: RouteContext = { get: (key) => context.get(key), logger: context.logger, label: name }
    // 三条路由共用同一份 deps：reapply 让保存立即可见，stuck/guarded 与 support 供面板如实标注。
    const deps: RouteDeps = {
      reapply: hooks.reapply,
      stuck: hooks.stuck,
      guarded: hooks.guarded,
      support: hooks.support,
      ...(options.catalog === undefined ? {} : { catalog: options.catalog }),
    }
    const dispose = registerRoutes(
      face,
      ROUTES,
      {
        global: (body) => handleGlobal(routeCtx, body, deps).then((result) => result as Envelope<unknown>),
        workspace: (body) => handleWorkspace(routeCtx, body, deps).then((result) => result as Envelope<unknown>),
        apply: (body) => handleApply(routeCtx, body, deps).then((result) => result as Envelope<unknown>),
      },
      (path, error) => context.logger.warn(name + ': 注册路由失败（' + path + '）：' + String(error)),
    )
    context.effect(() => dispose)
  })

  context.logger.info(name + ': applied')
  return { ...hooks, bind }
}
