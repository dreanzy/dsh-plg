import type { Envelope, ErrorCode } from '../../core/index.js'
import { packViews as corePackViews, staleKeysOf } from '../../core/index.js'
import { HOST_PACKAGES } from './types.js'
import { candidateTools, defaultCatalogFeed, describeOfficialScopes, type CatalogFeed } from './catalog.js'
import { resolveSession, type Rank, type RouteContext, type SessionResolution } from '../../core/index.js'
import { effective, type EffectiveDiff, type EffectiveRow } from './effective.js'
import type { Support, ToolDefinitionLike, ToolsFace } from './hooks.js'
import { defaultPackOf } from './policy.js'
import { applyCommands, loadState, previewCommands, type PolicyState } from './store.js'
import {
  DEFAULT_PACK_ID,
  DEFAULT_PACK_NAME,
  type Bindings,
  type Catalog,
  type GroupRegistry,
  type Pack,
  type PackBook,
  type UiState,
} from './types.js'

/**
 * 面板路由的三条入口。
 *
 * 信封与同类面板一致（HTTP 恒 200，body 是 { ok, value } 或
 * { ok, error: { code, message } }），前端只认 code，非 2xx 会让它丢掉 body。
 *
 * 一条硬约束：**请求路径里不许同步扫描**。目录扫描要读整个 profile 的 node_modules，
 * 几百毫秒起；请求只读缓存，未就绪就挂后台扫描并置 pending，面板先显示一轮「识别中」。
 */

export type { Envelope, ErrorCode, RouteContext }


/**
 * 面板用的一行插件。求值结果由服务端算好，前端只负责渲染。
 *
 * 键是插件包名：一个 npm 包要么整体可用，要么整体不可用。
 */
export interface PluginRow {
  readonly pkg: string
  /** 官方包还是 profile 里的第三方包。 */
  readonly origin: 'profile' | 'official'
  /** 该插件在当前清单里实际存在的工具数。 */
  readonly tools: number
  /** 识别到的段数。 */
  readonly sections: number
  /** 工具 schema 的估算 token（getAll(scope) 定义投影长度 / 4）。 */
  readonly toolVolume: number
  /** 段字符数。 */
  readonly sectionChars: number
  /**
   * 归属到该插件的工具总数，不按当前可见性裁剪。
   *
   * `tools` 是「此刻看得见几个」，停用一生效就变 0；`owned` 是「这个插件一共有几个」。
   * 两者不同时面板显示 `可见/归属`，否则一个已经关干净的插件看起来像归属扫描又失败了。
   */
  readonly owned: number
  /** 段归属是否完整。不完整的部分留在孤儿里，面板标注「提示词占用未知」。 */
  readonly sectionKnown: boolean
  /** 关闭前需要二次确认：关掉它，模型基本失去工作能力，或本插件自己失效。 */
  readonly protected: boolean
  /** 所属分组 id；未分组为 `null`。 */
  readonly groupId: string | null
  /**
   * 生效值；目录残缺时为 `null`，面板据此显示「未生效」。
   *
   * 求值链只在宿主侧算这一次（见 effective.ts），前端不再重算。
   */
  readonly open: boolean | null
  /** 工作区绑定的 pack 里这一项的项级记录；未绑定或跟随为 `null`。 */
  readonly itemWorkspace: boolean | null
  /** `default` pack 里这一项的项级记录；跟随为 `null`。 */
  readonly itemGlobal: boolean | null
  /** 只按 default pack 求值的值。它与目录是否完整无关。 */
  readonly openGlobal: boolean
  /** default pack 里这一项所属组的组级记录；没有键为 `null`。 */
  readonly groupGlobal: boolean | null
  /** 工作区绑定的 pack 里这一项所属组的组级记录；没有键为 `null`。 */
  readonly groupWorkspace: boolean | null
  /** 跟随时会落到的值：选中 pack 的组级记录优先，否则 `openGlobal`。 */
  readonly landing: boolean
  /** 排序档位。四档的规则见 core 的 `rankOf`。 */
  readonly rank: Rank
  /** 做出决定的 pack id；落到内置缺省时是 `default`。 */
  readonly decidedBy: string
  readonly decidedVia: 'item' | 'group' | 'builtin'
  /**
   * 归属到该插件、复验仍可见且没有被执行守卫拦截的工具名。
   *
   * 关不掉的根因是宿主把同名工具注册在该 agent 自己的作用域里，掩码只作用于继承来的
   * 全局工具，而本会话又没装成 guard。用户以为已经关掉，实际工具仍可调用——必须标在行上。
   */
  readonly stuckTools: readonly string[]
  /**
   * 归属到该插件、掩码后仍可见、但实际调用会被执行守卫拒绝的工具名。
   *
   * 安全上已经拦住，只是 schema 仍在模型上下文里占位，必须与真正关不掉分开显示。
   */
  readonly guardedTools: readonly string[]
}

/** 一个 pack 的面板投影。 */
export interface PackView {
  readonly id: string
  readonly name: string
  readonly items: Readonly<Record<string, boolean>>
  readonly groups: Readonly<Record<string, boolean>>
  /** `default` 是内置 pack：不可删除、不可改名。 */
  readonly builtin: boolean
}

/**
 * 一个残留键。
 *
 * `kind` 决定清理时要发哪种命令：`item` 是 `packItem: null`，`group` 是
 * `packGroup: null`，`assignment` 是 `assign: null`。三者不能合并——它们的键
 * 空间不同（包名 vs 组 id），合并会让用户看到一串分不清是包还是组的名字。
 */
export interface StaleKey {
  /** 键本身：包名或组 id。 */
  readonly key: string
  readonly kind: 'item' | 'group' | 'assignment'
  /** 这个键出现在哪些 pack 里；`assignment` 是全局的，恒为空。 */
  readonly packs: readonly string[]
}

export interface PluginView {
  /** 全部 pack，`default` 排第一。 */
  readonly packs: readonly PackView[]
  readonly ui: UiState
  readonly groups: GroupRegistry
  /** 绑定表：键是规范化后的 cwd。 */
  readonly bindings: Bindings
  readonly plugins: readonly PluginRow[]
  /**
   * 过滤前识别到的官方插件数。
   *
   * 面板用它判断「归属扫描有没有定位到 app.asar」——拿过滤后的 `plugins` 数判断，
   * 关掉「显示官方插件」时会把正常情况误报成扫描失败。
   */
  readonly officialTotal: number
  readonly warnings: readonly string[]
  readonly support: Support
  /**
   * 策略里有、当前名册里没有的键。保留不删（卸载再装回来决定还在）。
   *
   * 保留 `outOfScope` 这个名字给旧客户端：它只是 `stale` 的键列表。
   */
  readonly outOfScope: readonly string[]
  /** 残留键的结构化形态：键、种类、出现在哪些 pack 里。 */
  readonly stale: readonly StaleKey[]
  /** 目录还没扫完。前端据此把空的归属显示成「识别中」而不是「未知」。 */
  readonly pending: boolean
  /** 选中 pack 相对 default 的差异。浏览器只渲染，不再自己算。 */
  readonly diff: readonly EffectiveDiff[]
  /** 每个分组的排序档位。 */
  readonly groupRanks: Readonly<Record<string, Rank>>
  /**
   * 已施加限制但复验仍可见的工具名（各 agent 的并集、排序）。
   *
   * 这是运行期事实，与工作区无关，所以两种视图都带。改前只有工作区视图有，而面板读的是
   * 全局视图，于是这个字段从来没被渲染过。
   */
  readonly stuck: readonly string[]
  /**
   * 已施加掩码后仍可见、但调用会被执行守卫拒绝的工具名（各 agent 并集、排序）。
   */
  readonly guarded: readonly string[]
  /**
   * 认不出归属的工具名。
   *
   * 它们照常可见、照常可用，只是任何插件开关都管不到——不提示的话，用户会以为关掉
   * 某个插件就省下了这些工具。
   */
  readonly orphanTools: readonly string[]
}

export interface WorkspaceView extends PluginView {
  readonly cwd: string
  /** 该 cwd 的原始绑定 id；未绑定为 `null`。可能悬空。 */
  readonly binding: string | null
  /** 生效的 pack id；未绑定或悬空时为 `default`。 */
  readonly packId: string
  readonly packName: string
  /** 该工作区是否有活的 Agent（没有时清单只有全局视图）。 */
  readonly live: boolean
}

/** 路由需要从 hooks 拿到的东西。 */
export interface RouteDeps {
  readonly reapply: () => Promise<void>
  readonly stuck: () => readonly string[]
  readonly guarded: () => readonly string[]
  readonly support: () => Support
  /** 目录来源。缺省走 catalog.ts；测试注入替身以观测「请求不扫描」。 */
  readonly catalog?: CatalogFeed
}

/** 官方包的判别口径：发布在 @deepseek-ai 作用域下的那些。 */
const OFFICIAL_SCOPE = '@deepseek-ai/'

/**
 * 受保护插件：关掉之后模型基本没法干活，或者本插件自己失效。
 *
 * 只做二次确认，不做禁止：纯聊天的工作区确实想把读写与执行都关掉。
 * 判定用包名精确匹配——这份名单是「删了就没法自救」的那几个，不该由配置改写。
 */
const PROTECTED_PACKAGES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-tool-fs',
  '@deepseek-ai/dsh-tool-pwsh',
  '@deepseek-ai/dsh-tool-bash',
  '@deepseek-ai/dsh-tool-executor-ptc',
  '@deepseek-ai/dsh-tool-executor-native',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-tools',
  '@dreanzy/dsh-plugin-pack',
])

/** 扫描失败后的退避：失败后立刻重试没有意义，空转会把 CPU 打满。 */
const RETRY_AFTER_MS = 60_000

/**
 * 每个 feed 一份扫描状态，而不是一个模块级全局。
 *
 * 这样注入的 feed（测试）与默认 feed（生产）互不串味；scanning 同时充当并发去重锁，
 * 两个请求同时进来只扫一次。
 */
interface ScanState {
  scanning: Promise<void> | null
  /** 上一次**发起**扫描的时间。成功但结果残缺时也要靠它限流。 */
  lastScanAt: number
  /** 最近一次看到残缺/缺失之后，是否已把完整目录通知给 hooks 重算。 */
  completeApplied: boolean
}

const scanStates = new WeakMap<CatalogFeed, ScanState>()

function scanStateOf(feed: CatalogFeed): ScanState {
  let state = scanStates.get(feed)
  if (state === undefined) {
    state = { scanning: null, lastScanAt: 0, completeApplied: true }
    scanStates.set(feed, state)
  }
  return state
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function readString(source: Record<string, unknown> | null, key: string): string | null {
  const value = source?.[key]
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * 取这一轮可用的目录。
 *
 * 只有读缓存是同步的；扫描用 void 挂到后台，请求立刻返回（面板最多先显示一轮「识别中」）。
 * 拿不到目录也不报错：归属只是展示信息，工具掩码那条路径在 hooks 里单独判断。
 */
async function currentCatalog(
  ctx: RouteContext,
  deps: RouteDeps,
): Promise<{ catalog: Catalog | null; pending: boolean }> {
  const feed = deps.catalog ?? defaultCatalogFeed
  const state = scanStateOf(feed)

  let catalog: Catalog | null = null
  try {
    catalog = feed.read()
  } catch (error) {
    ctx.logger.warn('dsh-plugin-pack: 读取插件目录缓存失败：' + String(error))
  }
  // 看到残缺或缺失就标记「还没把完整目录交给 hooks」；扫描成功完整后触发一次重算。
  if (catalog === null || catalog.complete === false) state.completeApplied = false

  // 残缺缓存也要重扫：有东西可用，但结果不可信。限流用「上次发起扫描的时间」，
  // 否则「扫描成功但结果残缺」会让每个面板请求都再扫一轮。
  // 只有明确的 `complete: false` 才算残缺；字段缺席（旧缓存、测试替身）按完整处理，
  // 与 `parseCatalog` 的缺省一致。
  if (
    (catalog === null || catalog.complete === false) &&
    state.scanning === null &&
    Date.now() - state.lastScanAt >= RETRY_AFTER_MS
  ) {
    state.lastScanAt = Date.now()
    const scanning = feed
      // 写盘失败不致命，但必须留痕：否则「面板一直识别中」没有任何线索。
      .load({ warn: (message) => ctx.logger.warn(message) })
      .then(async (loaded) => {
        if (loaded.complete === false || state.completeApplied) return
        state.completeApplied = true
        try {
          // hooks 只在会话创建与保存策略时重算；冷启动先恢复的会话要靠这一下补遮。
          await deps.reapply()
        } catch (error) {
          ctx.logger.warn('dsh-plugin-pack: 目录完整后重算失败：' + String(error))
        }
      })
      .catch((error: unknown) => {
        ctx.logger.warn('dsh-plugin-pack: 扫描插件目录失败：' + String(error))
      })
      .finally(() => {
        state.scanning = null
      })
    state.scanning = scanning
  }

  return { catalog, pending: (catalog === null || catalog.complete === false) && state.scanning !== null }
}

/** 工具 schema 的体积口径：模型可见的三字段（name/description/parameters）JSON 字符数除以 4 向上取整。 */
function volumeOf(definition: ToolDefinitionLike): number {
  try {
    return Math.ceil(JSON.stringify({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
    }).length / 4)
  } catch {
    // 定义里有循环引用或 BigInt 时 stringify 会抛。体积记 0 不影响正确性。
    return 0
  }
}

function tryNames(tools: ToolsFace | null, scope: unknown): Set<string> | null {
  if (tools === null) return null
  try {
    const names = new Set<string>()
    for (const definition of tools.getAll(scope)) {
      if (typeof definition?.name === 'string') names.add(definition.name)
    }
    return names
  } catch {
    return null
  }
}

function tryVolumes(tools: ToolsFace | null, scope: unknown): Map<string, number> | null {
  if (tools === null) return null
  try {
    const volumes = new Map<string, number>()
    for (const definition of tools.getAll(scope)) {
      if (typeof definition?.name !== 'string') continue
      volumes.set(definition.name, volumeOf(definition))
    }
    return volumes
  } catch {
    return null
  }
}

/**
 * 全部 pack，`default` 排第一，其余按名字（`localeCompare(…, 'zh')`）排序。
 *
 * `default` 不参与名字序：它是求值链终点，不是一张普通 pack，混进名字序里用户
 * 找「基线」得先扫一遍列表。重名按 id 兜底——`parsePack` 在 name 缺失时用 id
 * 代替，手改文件可能造出重名，没有兜底就不是全序。
 */
/** 排序与 `default` 的显示名在 core，这里只把值域映射成面板要的 `items` / `groups`。 */
function packViews(book: PackBook): PackView[] {
  const rows = corePackViews<Pack>(
    book.packs,
    { defaultPackId: DEFAULT_PACK_ID, defaultPackName: DEFAULT_PACK_NAME },
    (row) => row.name,
  )
  return rows.map((view) => ({
    id: view.id,
    name: view.name,
    items: view.row.items,
    groups: view.row.groups,
    builtin: view.builtin,
  }))
}


interface BuildInput {
  readonly loaded: PolicyState
  readonly catalog: Catalog | null
  readonly pending: boolean
  readonly tools: ToolsFace | null
  readonly scope: unknown
  readonly deps: RouteDeps
}

/**
 * 造面板视图。
 *
 * 工具数与体积取实测（getAll 带 scope），不是目录里的静态记录：
 * 目录是扫描那一刻的快照，而已卸载的插件的工具不该继续算在面板上。
 * 实测读不到时退回目录记录，并在 warnings 里说明——比显示 0 诚实。
 */
function buildPluginView(input: BuildInput): PluginView {
  const { loaded, catalog, pending, tools, scope, deps } = input
  const assignments = loaded.groups.assignments

  const names = tryNames(tools, scope)
  const volumes = tryVolumes(tools, scope)
  // 关不掉的名字是运行期事实，与目录是否就绪无关；按集合查，避免每行重扫一遍。
  const stuckSet = new Set(deps.stuck())
  const guardedSet = new Set(deps.guarded())

  const warnings = [...loaded.warnings]
  if (names === null && tools !== null) {
    warnings.push('当前工具清单不可用，插件行的工具数按扫描记录显示')
  }

  const plugins = [...(catalog?.plugins ?? [])].sort((left, right) =>
    left.pkg < right.pkg ? -1 : left.pkg > right.pkg ? 1 : 0,
  )

  // 求值用全量包名：面板是否列官方插件只影响列表，不该连带改变它们的开关。
  // 目录残缺时 `open` 为 `null`，行上显示「未生效」——比硬报开或关诚实。
  const answer = effective({
    policy: loaded,
    names: plugins.map((plugin) => plugin.pkg),
    // 全局视图的 `loadState(null)` 里 `pack` 本来就是 `null`，同一段代码对两种视图都对：
    // 没有绑定时链自然只剩 default 层。
    scope: 'workspace',
    complete: catalog !== null && catalog.complete !== false,
  })
  const answers = new Map<string, EffectiveRow>(answer.rows.map((row) => [row.name, row] as const))

  const showOfficial = loaded.ui.showOfficialPlugins === true
  const officialTotal = plugins.filter((plugin) => plugin.pkg.startsWith(OFFICIAL_SCOPE)).length
  // 一个官方包都没有时把试过的目录打出来：这条链断了，面板只会显示一堆残留键，
  // 而断点在哪（环境变量被改写？安装形态不认识？）只能靠这份清单定位。
  if (officialTotal === 0 && plugins.length > 0) {
    warnings.push('没识别到官方插件。试过的官方包目录：' + describeOfficialScopes().join('；'))
  }
  // 归属的两个来源必须同口径：hooks 按它算掩码，面板按它显示「N 工具」。
  const candidateExtras = catalog === null ? new Map<string, Set<string>>() : candidateTools(catalog)
  const rows: PluginRow[] = []
  for (const plugin of plugins) {
    // 官方插件只在面板层面过滤；求值始终用全量清单——否则拨一下「显示官方插件」
    // 就会连带改变它们的生效状态，而那个开关只该影响列表。
    if (!showOfficial && plugin.pkg.startsWith(OFFICIAL_SCOPE)) continue
    const candidates = candidateExtras.get(plugin.pkg)
    const contributed = candidates === undefined ? plugin.tools : [...plugin.tools, ...candidates]
    const present = names === null ? contributed : contributed.filter((name) => names.has(name))
    let toolVolume = plugin.toolVolume
    if (volumes !== null) {
      toolVolume = 0
      for (const name of present) toolVolume += volumes.get(name) ?? 0
    }
    const answer = answers.get(plugin.pkg)
    // 名字表就是这张目录，取不到只会是同一包名重复出现：求值那边只有一份答案。
    if (answer === undefined) continue
    rows.push({
      pkg: plugin.pkg,
      origin: plugin.pkg.startsWith(OFFICIAL_SCOPE) ? 'official' : 'profile',
      tools: present.length,
      owned: contributed.length,
      sections: plugin.sections.length,
      toolVolume,
      sectionChars: plugin.sectionChars,
      sectionKnown: plugin.sectionsKnown,
      protected: PROTECTED_PACKAGES.has(plugin.pkg),
      groupId: answer.groupId,
      open: answer.open,
      openGlobal: answer.openGlobal,
      itemWorkspace: answer.itemWorkspace,
      itemGlobal: answer.itemGlobal,
      groupGlobal: answer.groupGlobal,
      groupWorkspace: answer.groupWorkspace,
      landing: answer.landing,
      rank: answer.rank,
      decidedBy: answer.decidedBy,
      decidedVia: answer.decidedVia,
      stuckTools: contributed.filter((name) => stuckSet.has(name)),
      guardedTools: contributed.filter((name) => guardedSet.has(name)),
    })
  }

  // 残留键：策略里有、当前名册里没有。保留不删——卸载再装回来时决定还在。
  //
  // 两类名册分开算：
  // - 项级键与分组归属的键是**包名**，名册是目录里的包名；
  // - 组级键的键是**组 id**，名册是组注册表里的 id。
  // 混成一份会把组 id 当成包名报出来，用户看不懂那是什么。
  const known = new Set(plugins.map((plugin) => plugin.pkg))
  const itemPacks = new Map<string, string[]>()
  const groupPacks = new Map<string, string[]>()
  for (const [packId, pack] of Object.entries(loaded.packs.packs)) {
    for (const name of Object.keys(pack.items)) {
      const list = itemPacks.get(name)
      if (list === undefined) itemPacks.set(name, [packId])
      else list.push(packId)
    }
    for (const groupId of Object.keys(pack.groups)) {
      const list = groupPacks.get(groupId)
      if (list === undefined) groupPacks.set(groupId, [packId])
      else list.push(packId)
    }
  }

  const stale: StaleKey[] = []
  for (const name of staleKeysOf(itemPacks.keys(), known)) {
    // 宿主本体不进残留键：它们从来不是可开关的能力项。
    if (HOST_PACKAGES.has(name)) continue
    stale.push({ key: name, kind: 'item', packs: itemPacks.get(name) ?? [] })
  }
  for (const name of staleKeysOf(Object.keys(assignments), known)) {
    if (HOST_PACKAGES.has(name)) continue
    // 分组归属是全局的，不属于任何一张 pack。
    stale.push({ key: name, kind: 'assignment', packs: [] })
  }
  const groupIds = new Set(loaded.groups.groups.map((group) => group.id))
  for (const groupId of staleKeysOf(groupPacks.keys(), groupIds)) {
    stale.push({ key: groupId, kind: 'group', packs: groupPacks.get(groupId) ?? [] })
  }
  stale.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))

  return {
    packs: packViews(loaded.packs),
    ui: loaded.ui,
    groups: loaded.groups,
    bindings: loaded.bindings,
    plugins: rows,
    // 过滤前的官方插件数。面板用「扫描到几个官方包」判断归属扫描是否失败，
    // 不能拿过滤后的行数判断——关掉「显示官方插件」时会把自己骗成扫描失败。
    officialTotal,
    warnings,
    support: deps.support(),
    outOfScope: stale.map((entry) => entry.key),
    stale,
    pending,
    diff: answer.diff,
    groupRanks: answer.groupRanks,
    stuck: [...stuckSet].sort((left, right) => left.localeCompare(right)),
    guarded: [...guardedSet].sort((left, right) => left.localeCompare(right)),
    orphanTools: [...(catalog?.orphanTools ?? [])].sort((left, right) => left.localeCompare(right)),
  }
}

function rootTools(ctx: RouteContext): ToolsFace | null {
  const tools = ctx.get('tools')
  if (typeof tools !== 'object' || tools === null) return null
  return tools as ToolsFace
}

/**
 * 挑一个活跃会话，拿它的 scope 读清单。
 *
 * 全局面板也必须带 scope：agent preset 挂载的工具注册在 preset 层，
 * getAll() 不传 scope 时只看得见根 ctx 的那几个，面板会缺掉一大截。
 * 没有任何活跃会话时退回全局层：清单偏少，但那是暂时状态，新建会话即恢复。
 */
function pickAgent(ctx: RouteContext): unknown {
  try {
    const agents = asRecord(ctx.get('agents'))
    const list = agents?.['list']
    if (typeof list !== 'function') return undefined
    const raw = (list as () => unknown).call(agents)
    if (!Array.isArray(raw)) return undefined
    return raw[0]
  } catch {
    return undefined
  }
}

/**
 * POST api/plugin-pack/global：{ sessionId? }。
 *
 * 带 sessionId 时用它那个 Agent 的 scope 读清单；解析不出来再退回「恰好排第一的
 * 那个会话」。全局面板也必须带 scope：agent preset 挂载的工具不在全局视图里。
 */
export async function handleGlobal(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  deps: RouteDeps,
  /** 试算或刚写完的策略状态；给出时视图按它渲染，但清单仍来自真实快照。 */
  policy?: PolicyState,
): Promise<Envelope<PluginView>> {
  try {
    const sessionId = readString(body, 'sessionId')
    const target = sessionId === null ? null : await resolveSession(ctx, sessionId).catch(() => null)
    const loaded = policy ?? (await loadState(null))
    const found = await currentCatalog(ctx, deps)
    return {
      ok: true,
      value: buildPluginView({
        loaded,
        catalog: found.catalog,
        pending: found.pending,
        tools: rootTools(ctx),
        scope: target !== null && target.live ? target.agent : pickAgent(ctx),
        deps,
      }),
    }
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: '读取全局插件策略失败：' + String(error) } }
  }
}

async function buildWorkspaceView(
  ctx: RouteContext,
  session: SessionResolution,
  deps: RouteDeps,
  /** 试算或刚写完的策略状态；用法同 `handleGlobal` 的同名参数。 */
  policy?: PolicyState,
): Promise<Envelope<WorkspaceView>> {
  const { cwd } = session
  const agent = session.live ? session.agent : undefined
  const { live } = session
  const loaded = policy ?? (await loadState(cwd))
  const found = await currentCatalog(ctx, deps)
  const base = buildPluginView({
    loaded,
    catalog: found.catalog,
    pending: found.pending,
    tools: rootTools(ctx),
    scope: agent,
    deps,
  })
  const defaultPack = defaultPackOf(loaded.packs)
  return {
    ok: true,
    value: {
      ...base,
      cwd,
      binding: loaded.binding,
      packId: loaded.packId,
      packName: loaded.pack?.name ?? defaultPack.name,
      live,
    },
  }
}

/** POST api/plugin-pack/workspace：{ sessionId }。 */
export async function handleWorkspace(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  deps: RouteDeps,
): Promise<Envelope<WorkspaceView>> {
  try {
    const sessionId = readString(body, 'sessionId')
    if (sessionId === null) {
      // 缺字段是入参不合法，不是「会话不存在」：给了 sessionId 却解析不到才报
      // `unknown-session`。四域同一操作必须给同一个 code，判据见 core/routes.ts。
      return { ok: false, error: { code: 'bad-request', message: '工作区请求需要 sessionId' } }
    }
    const resolved = await resolveSession(ctx, sessionId)
    if (resolved === null) {
      return { ok: false, error: { code: 'unknown-session', message: '未找到会话：' + sessionId } }
    }
    return await buildWorkspaceView(ctx, resolved, deps)
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: '读取工作区插件策略失败：' + String(error) } }
  }
}

import { parseCommands } from './ops.js'
export { parseCommands }

export async function handleApply(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  deps: RouteDeps,
): Promise<Envelope<WorkspaceView | PluginView>> {
  try {
    const parsed = parseCommands(body?.['commands'])
    if (!parsed.ok) return { ok: false, error: { code: 'bad-request', message: parsed.message } }
    const dryRun = body?.['dryRun'] === true

    // `bind` 自带 cwd，所以写入本身不再依赖会话；sessionId 只决定回哪种视图。
    const sessionId = readString(body, 'sessionId')
    let target: SessionResolution | null = null
    if (sessionId !== null) {
      try {
        target = await resolveSession(ctx, sessionId)
      } catch {
        // 会话解析失败不影响写入：bind 操作带自己的 cwd。
      }
    }

    // 写侧不抛：失败说明在返回状态的 warnings 里。
    const state = dryRun
      ? await previewCommands(target?.cwd ?? null, parsed.commands)
      : await applyCommands(target?.cwd ?? null, parsed.commands)
    if (!dryRun) {
      // 策略写入不产生宿主事件，这条显式调用是「同一会话内改策略立刻生效」的唯一来源。
      // 失败只降级，不能让写成功的保存报错。
      try {
        await deps.reapply()
      } catch (error) {
        ctx.logger.warn('dsh-plugin-pack: 保存后重新施加失败（策略已写入）：' + String(error))
      }
    }

    // 写入失败仍返回 ok：`error.code` 只留给命令解析失败与未知会话。
    // 面板要的是「最新状态 + 为什么没写进去」，报错信封反而会把状态一起丢掉。
    if (target === null) return await handleGlobal(ctx, body, deps, state)
    return await buildWorkspaceView(ctx, target, deps, state)
  } catch (error) {
    // 写入路径已经不会走到这里，只剩视图侧的意外（读盘、目录扫描）。
    return { ok: false, error: { code: 'internal', message: '读取插件策略失败：' + String(error) } }
  }
}
