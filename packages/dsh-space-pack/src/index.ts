/**
 * Space Pack：四个域的装配入口。
 *
 * 一条 entry 装四个域，整包同装同卸。域内部的装配逻辑留在各自目录；这里只做三件
 * 事：读域开关、按开关把四个域装配起来、注册域开关自己的读写路由。
 *
 * 路由与开关的分工（见 ADR-0023）：
 * - 四个域自己的 `/api/*-pack/*` 始终注册——它们是**配置面**，关掉的域仍要能配。
 * - 域开关的读写住在 `/api/space-pack/{settings,apply}`，它必须在四域都关掉时仍可用，
 *   否则关掉之后就再也打不开了。
 */

import {
  migrateLegacySpacePackHome,
  readFetchFace,
  registerCommandTrees,
  registerRoutes,
  registerSpaceCommand,
  resolveSession,
  type BindDomain,
  type BindDomainId,
  type CommandTreesSlot,
  type Envelope,
  type SpaceCommandSpec,
} from './core/index.js'
import type { DomainOptions } from './domain.js'
import * as mcp from './domains/mcp/index.js'
import * as model from './domains/model/index.js'
import * as plugin from './domains/plugin/index.js'
import * as skill from './domains/skill/index.js'
import { createGate } from './gate.js'
import { DOMAIN_IDS, type DomainId } from './settings.js'
import { summarize } from './summary.js'

/** 插件名，同时是 bundle patch 的 entry id。 */
export const name = 'space-pack'

/** 四个域硬依赖的并集：缺一个，对应的域自己降级，不拖垮整包装配。 */
export const inject = ['skills', 'agents', 'tools', 'loader'] as const

/** 只属于本包的入口：域开关。宿主按完整 pathname 匹配，`/api` 前缀不能省。 */
const ROUTES = {
  settings: '/api/space-pack/settings',
  apply: '/api/space-pack/apply',
  state: '/api/space-pack/state',
} as const

interface SpaceContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { info(message: string): void; warn(message: string): void }
}

function badRequest(message: string): Envelope<unknown> {
  return { ok: false, error: { code: 'bad-request', message } }
}

/** 域句柄的最小面：按当前开关重新落地，并交出一条命令用的读写面。 */
interface DomainHandle {
  reapply(): Promise<void>
  bind: BindDomain
}

export function apply(ctx: unknown): void {
  const context = ctx as SpaceContext
  // 新路径写读发生之前先把旧目录复制进来；迁移失败就拒绝半迁移启动，旧文件原样保留。
  let migration: ReturnType<typeof migrateLegacySpacePackHome>
  try {
    migration = migrateLegacySpacePackHome()
  } catch (error) {
    context.logger.warn(`${name}: ${String(error)}`)
    throw error
  }
  if (migration.status === 'migrated') {
    if (migration.copied.length > 0) {
      context.logger.info(`${name}: 已从旧目录迁移 ${migration.copied.length} 个文件到 dshPath 分类目录`)
    }
    if (migration.conflicts.length > 0) {
      context.logger.warn(`${name}: 新路径已有不同内容，保留新文件不覆盖：${migration.conflicts.join('、')}`)
    }
  }
  const gate = createGate()
  for (const warning of gate.warnings()) context.logger.warn(`${name}: ${warning}`)

  const enabled = (id: DomainId) => (): boolean => gate.enabled(id)
  const options: Record<DomainId, DomainOptions> = {
    model: { enabled: enabled('model') },
    skill: { enabled: enabled('skill') },
    mcp: { enabled: enabled('mcp') },
    plugin: { enabled: enabled('plugin') },
  }

  const handles: DomainHandle[] = [
    model.apply(context, options.model),
    skill.apply(context, options.skill),
    mcp.apply(context, options.mcp),
    plugin.apply(context, options.plugin),
  ]

  /** 开关变了之后按同样的顺序重新落地。一个域失败不影响其余。 */
  const reapplyAll = async (): Promise<void> => {
    for (const handle of handles) {
      try {
        await handle.reapply()
      } catch (error) {
        context.logger.warn(`${name}: 重新落地失败：${String(error)}`)
      }
    }
  }

  // 一条 `/sp` 收拢四域：域名做参数，域开关在执行时判（ADR-0025）。
  //
  // 补全树的句柄走容器：树在下面同步注册，命令在 `commands` 注入之后才注册，命令面
  // 要能打到树的缓存（绑定成功立刻可见，见 ADR-0031）。Web/headless 上树注册不上，
  // 容器一直是 `null`，命令侧的调用天然 no-op。
  const trees: CommandTreesSlot = { current: null }
  const spec: SpaceCommandSpec = {
    ctx: context,
    command: 'sp',
    description: '按域绑定工作区 pack',
    hint: '<域> <pack 名>',
    domains: handles.map((handle) => handle.bind),
    enabled: (id: BindDomainId) => gate.enabled(id),
    trees,
  }

  // 补全树必须在这里注册，不能搬进 inject 回调。
  //
  // DST 的 `tuiCommandTrees.register` 走 `requirePluginCaller` → `assertLiveContext`，
  // 靠 AsyncLocalStorage 认「还在激活期」；inject 的回调是依赖就绪之后才执行的，那时
  // 这个上下文已经没了，注册会抛 "requires a live Cordis activation context"（实测）。
  // 树只依赖 tuiCommandTrees、不依赖 commands，所以不必等注入。
  trees.current = registerCommandTrees(spec)
  if (trees.current !== null) {
    const handle = trees.current
    context.effect(() => handle.dispose)
  }

  // 没有命令服务时静默跳过——那是「没有命令面」，不是故障，与 connection 一致。
  context.inject(['commands'], () => {
    const dispose = registerSpaceCommand(spec)
    if (dispose === null) {
      context.logger.warn(`${name}: commands 服务在册但没有 register，/sp 未注册`)
      return
    }
    context.effect(() => dispose)
  })

  context.inject(['connection'], () => {
    const face = readFetchFace(context)
    if (face === null) {
      context.logger.warn(`${name}: connection 服务在册但没有 fetch.register，域开关路由未注册`)
      return
    }
    const dispose = registerRoutes(
      face,
      ROUTES,
      {
        settings: async () => {
          // 每次读都重读盘：设置文件可能被手工改过，缓存只服务装配那一刻。
          gate.refresh()
          return {
            ok: true,
            value: { settings: gate.settings(), warnings: [...gate.warnings()] },
          } satisfies Envelope<unknown>
        },
        state: async (body) => {
          const sessionId = body === null || typeof body['sessionId'] !== 'string' ? '' : body['sessionId']
          if (sessionId === '') return badRequest('需要 sessionId')
          const resolved = await resolveSession(
            { get: (key) => context.get(key), logger: context.logger, label: name },
            sessionId,
          )
          if (resolved === null) {
            return { ok: false, error: { code: 'unknown-session', message: '未知会话：' + sessionId } } satisfies Envelope<unknown>
          }
          const domains = await summarize(resolved.cwd, (id) => gate.enabled(id))
          return { ok: true, value: { domains, settings: gate.settings() } } satisfies Envelope<unknown>
        },
        apply: async (body) => {
          const raw = body === null ? null : body['domains']
          if (raw !== null && raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
            return badRequest('domains 必须是对象')
          }
          const patch: Partial<Record<DomainId, boolean>> = {}
          for (const id of DOMAIN_IDS) {
            if (raw === null || raw === undefined) continue
            const value = (raw as Record<string, unknown>)[id]
            if (value === undefined) continue
            if (typeof value !== 'boolean') return badRequest(`domains.${id} 必须是布尔值`)
            patch[id] = value
          }
          const result = await gate.set(patch)
          if (result.warnings.length > 0) return badRequest(result.warnings.join('；'))
          await reapplyAll()
          return { ok: true, value: { settings: result.settings } } satisfies Envelope<unknown>
        },
      },
      (path, error) => context.logger.warn(`${name}: 注册路由失败（${path}）：${String(error)}`),
    )
    context.effect(() => dispose)
  })

  context.logger.info(`${name}: applied（四域 + 域开关）`)
}
