/** 官方 mcp-manager 的一台 MCP 服务器在本插件里的轻量视图。 */
export interface McpRow {
  /** 稳定键：`server:<serverName>`。策略、分组归属与工具规则都按它索引。 */
  readonly rowKey: string
  readonly serverName: string
  readonly transport: 'stdio' | 'streamable-http' | 'unknown'
  /** 人读摘要：stdio 给 command 与参数，http 给 url；未知时为空串。 */
  readonly definition: string
  /**
   * 来源：`settings` 是官方 Settings 的 `servers` 字典条目；`registered` 是插件或官方服务器行
   * `@deepseek-ai/dsh-mcp-manager/server` 注册（含停用/未启动的服务器行）；`retained` 是已移除但清理未完成的记录。
   */
  readonly source: 'settings' | 'registered' | 'retained'
  /** 官方 manager 视图的 `configured` 原值（含注册条目）；停用/未启动、不在 list() 里的服务器行为 false。 */
  readonly configured: boolean
  /** 官方全局启用意图：`servers` 字典条目取 `enabled`，服务器行取行自身 `disabled` 的取反。 */
  readonly officialEnabled: boolean
  /** 官方每台服务器的加载方式 `toolLoading`，缺省按官方默认 `eager`；没有配置快照时为 null。 */
  readonly toolLoading: ToolLoading | null
  /** 官方 manager 的实时状态原样对象（含 state）；停用或未启动、不在 list() 里的服务器行为 null。 */
  readonly status: unknown
  readonly authorization?: unknown
  /** 官方配置的只读快照（只含可展示字段）。 */
  readonly config: unknown
}

/** 本插件管理的 MCP 行键前缀。 */
export const ROW_KEY_PREFIX = 'server:'

/** 由 serverName 生成稳定行键。 */
export function rowKeyOf(serverName: string): string {
  return ROW_KEY_PREFIX + serverName
}

/** 加载方式，与官方 `toolLoading` 同词。 */
export type ToolLoading = 'eager' | 'on-demand'

/** 合法加载方式，顺序即 UI 顺序。 */
export const TOOL_LOADINGS: readonly ToolLoading[] = ['eager', 'on-demand']

/**
 * 一行的策略决定。键缺席即「跟随上一层」，`false` 是有效取值。
 *
 * 加载方式不是策略：它是官方每台服务器的 `toolLoading`。工具过滤规则与描述已废弃。
 */
export interface RowPolicy {
  readonly enabled?: boolean
}

/**
 * 一张具名策略表。
 *
 * 组级**只有**一个布尔开关。逐字段的决定只留在行级，且行级只有 `enabled`。
 */
export interface McpPack {
  readonly name: string
  /** 键是分组 id；只决定开/关。 */
  readonly groups: Readonly<Record<string, boolean>>
  /** 键是行键（`server:<name>`）。 */
  readonly rows: Readonly<Record<string, RowPolicy>>
}

/** `packs.json` 里的 pack 名册。`default` 是内置项，永远存在。 */
export interface PackBook {
  readonly packs: Readonly<Record<string, McpPack>>
}

/** 工作区绑定表。`bindings` 的键是 `normalizeCwd` 之后的 cwd。 */
export interface Bindings {
  readonly bindings: Readonly<Record<string, string>>
}

/** 设置页的四页，顺序固定。 */
export type SettingsTab = 'servers' | 'groups' | 'packs' | 'workspace'

/** 单机 UI 开关，落在 `packs.json` 的 `ui` 段。 */
export interface UiState {
  readonly showChip: boolean
  readonly defaultTab: SettingsTab
}

/** 分组身份。id 稳定，name 可改。 */
export interface GroupDef {
  readonly id: string
  readonly name: string
}

/** 组定义：跨工作区共享，不含任何开关决定。 */
export interface GroupRegistry {
  readonly groups: readonly GroupDef[]
  /** 行键 → 分组 id。没有条目的行即未分组。 */
  readonly assignments: Readonly<Record<string, string>>
}

/** 行级补丁：缺省的键表示「不动」，`null` 表示「删掉这条键，回到跟随」。 */
export interface RowPatch {
  readonly enabled?: boolean | null
}

/**
 * 一次策略变更的意图。
 *
 * `null` 一律表示「删掉这条键，回到跟随」；`packId: null` 表示解除绑定。
 */
export type Command =
  | { readonly op: 'packRow'; readonly packId: string; readonly rowKey: string; readonly patch: RowPatch }
  | { readonly op: 'packGroup'; readonly packId: string; readonly groupId: string; readonly value: boolean | null }
  | { readonly op: 'createPack'; readonly name: string }
  | { readonly op: 'duplicatePack'; readonly packId: string; readonly name?: string }
  | { readonly op: 'renamePack'; readonly packId: string; readonly name: string }
  | { readonly op: 'deletePack'; readonly packId: string }
  | { readonly op: 'bind'; readonly cwd: string; readonly packId: string | null }
  | { readonly op: 'assign'; readonly rowKey: string; readonly groupId: string | null }
  | { readonly op: 'createGroup'; readonly name: string }
  | { readonly op: 'renameGroup'; readonly groupId: string; readonly name: string }
  | { readonly op: 'deleteGroup'; readonly groupId: string }
  | { readonly op: 'showChip'; readonly value: boolean }
  | { readonly op: 'defaultTab'; readonly value: SettingsTab }

/** 解析结果：坏数据永不抛错，降级成空策略并附一条可读的说明。 */
export interface ParseResult<T> {
  readonly value: T
  readonly warnings: readonly string[]
}

/** 内置 pack 的 id。 */
export const DEFAULT_PACK_ID = 'default'

/** 内置 pack 的固定显示名。 */
export const DEFAULT_PACK_NAME = '默认'

export const EMPTY_PACK: McpPack = { name: DEFAULT_PACK_NAME, groups: {}, rows: {} }
export const EMPTY_BINDINGS: Bindings = { bindings: {} }
export const EMPTY_UI: UiState = { showChip: true, defaultTab: 'groups' }
export const EMPTY_GROUPS: GroupRegistry = { groups: [], assignments: {} }

import type { Rank } from '../../core/index.js'

/** 生效值来自 pack 的哪一级：行级记录、组级记录，还是两层都没有记录。 */
export type DecisionVia = 'item' | 'group' | 'builtin'

/** 一行求值后的完整结果。 */
export interface ResolvedRow {
  readonly rowKey: string
  /** 该行的分组 id；未分组、或指向已删分组的悬空引用，为 null。 */
  readonly groupId: string | null
  /** 生效值。 */
  readonly open: boolean
  /** 只按 default pack 求值的值：面板在任意 pack 页显示「跟随」落点时用它。 */
  readonly openGlobal: boolean
  /** 绑定 pack 里这一行的项级记录；未绑定或没有记录为 null（跟随）。 */
  readonly itemWorkspace: boolean | null
  /** default pack 里这一行的项级记录；没有记录为 null（跟随到内置缺省）。 */
  readonly itemGlobal: boolean | null
  /** default pack 里这一行所属组的组级记录；没有记录为 null。 */
  readonly groupGlobal: boolean | null
  /** 绑定 pack 里这一行所属组的组级记录；未绑定或没有记录为 null。 */
  readonly groupWorkspace: boolean | null
  /** 跟随时会落到的值：绑定 pack 的组级记录优先，否则 `openGlobal`。 */
  readonly landing: boolean
  /** 排序档位。 */
  readonly rank: Rank
  /** 做出决定的 pack id；落到内置缺省时是 `default`。 */
  readonly decidedBy: string
  /** 生效值来自 pack 的哪一级。 */
  readonly decidedVia: DecisionVia
}
