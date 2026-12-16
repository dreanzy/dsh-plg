/** 求值链、cwd 归一、名册框架与落盘规则同其余包（见 ADR-0007 与 ADR-0016）。 */
export { normalizeCwd }
import { normalizeCwd, parseRoster, rankOf, readJson, type RosterConfig } from '../../core/index.js'
import {
  DEFAULT_PACK_ID,
  DEFAULT_PACK_NAME,
  EMPTY_BINDINGS,
  EMPTY_GROUPS,
  EMPTY_PACK,
  EMPTY_UI,
  type Bindings,
  type DecisionVia,
  type GroupDef,
  type GroupRegistry,
  type McpPack,
  type PackBook,
  type ParseResult,
  type ResolvedRow,
  type RowPolicy,
  type UiState,
} from './types.js'

/** 单个域的名字上限，只为防止文件被写成无界清单。写侧也按它拒绝，见 ops.ts。 */
export const MAX_NAMES = 2000

/** 字段值来自哪一轮：绑定的 pack、default pack，还是内置缺省。 */
type FieldSource = 'pack' | 'default' | 'builtin'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sortMap(map: Readonly<Record<string, boolean>>): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const key of Object.keys(map).sort()) {
    const value = map[key]
    // defineProperty 而不是赋值：`out['__proto__'] = value` 改的是原型，键在序列化时消失。
    if (value !== undefined) {
      Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true })
    }
  }
  return out
}

/**
 * 解析一张「名字 → 布尔」表（组级开关）。
 *
 * 不校验名字形状：表里记录的是用户的决定，组被临时删掉再建回来时决定要还在。
 */
function parseBoolMap(raw: unknown, label: string, warnings: string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (raw === undefined) return out
  if (!isRecord(raw)) {
    warnings.push(`${label} 不是对象，已忽略`)
    return out
  }
  const names = Object.keys(raw).sort()
  if (names.length > MAX_NAMES) {
    warnings.push(`${label} 超过 ${MAX_NAMES} 项，已只保留前 ${MAX_NAMES} 项`)
    names.length = MAX_NAMES
  }
  for (const name of names) {
    const value = raw[name]
    if (typeof value !== 'boolean') {
      warnings.push(`${label}.${name} 不是布尔值，已忽略`)
      continue
    }
    Object.defineProperty(out, name, { value, enumerable: true, writable: true, configurable: true })
  }
  return out
}

/**

/**
 * 解析一条行策略。只有 `enabled` 一个字段；加载方式与工具规则已迁回官方配置。
 * 未知键忽略不报错（一次性迁移负责清理旧字段）。
 */
function parseRow(rowKey: string, raw: unknown, warnings: string[]): RowPolicy | null {
  if (!isRecord(raw)) {
    warnings.push(`忽略 ${rowKey}：不是对象`)
    return null
  }
  const policy: { enabled?: boolean } = {}
  if ('enabled' in raw) {
    if (typeof raw['enabled'] === 'boolean') policy.enabled = raw['enabled']
    else warnings.push(`忽略 ${rowKey}.enabled：不是布尔值`)
  }
  return policy
}

function parseRows(raw: unknown, label: string, warnings: string[]): Record<string, RowPolicy> {
  const out: Record<string, RowPolicy> = {}
  if (raw === undefined) return out
  if (!isRecord(raw)) {
    warnings.push(`${label} 不是对象，已忽略`)
    return out
  }
  const keys = Object.keys(raw).sort()
  if (keys.length > MAX_NAMES) {
    warnings.push(`${label} 超过 ${MAX_NAMES} 行，已只保留前 ${MAX_NAMES} 行`)
    keys.length = MAX_NAMES
  }
  for (const rowKey of keys) {
    const parsed = parseRow(rowKey, raw[rowKey], warnings)
    if (parsed !== null && Object.keys(parsed).length > 0) {
      Object.defineProperty(out, rowKey, { value: parsed, enumerable: true, writable: true, configurable: true })
    }
  }
  return out
}

function parseUi(raw: unknown, warnings: string[]): UiState {
  if (raw === undefined) return { ...EMPTY_UI }
  if (!isRecord(raw)) {
    warnings.push('ui 不是对象，已用缺省值')
    return { ...EMPTY_UI }
  }
  // 未知键（例如已废弃的 `showSidebarEntry`）原样忽略，不报警告。
  return {
    showChip: typeof raw['showChip'] === 'boolean' ? raw['showChip'] : true,
    defaultTab:
      raw['defaultTab'] === 'servers' ||
      raw['defaultTab'] === 'groups' ||
      raw['defaultTab'] === 'packs' ||
      raw['defaultTab'] === 'workspace'
        ? raw['defaultTab']
        : 'groups',
  }
}

function parsePack(id: string, raw: unknown, warnings: string[]): McpPack {
  if (!isRecord(raw)) {
    warnings.push(`packs.${id} 不是对象，已按空 pack 处理`)
    return { name: id, groups: {}, rows: {} }
  }
  const nameRaw = raw['name']
  const name = typeof nameRaw === 'string' && nameRaw.trim() !== '' ? nameRaw : id
  if (name !== nameRaw) warnings.push(`packs.${id}.name 缺失或不是非空字符串，已用 id 代替`)
  return {
    name,
    groups: parseBoolMap(raw['groups'], `packs.${id}.groups`, warnings),
    rows: parseRows(raw['rows'], `packs.${id}.rows`, warnings),
  }
}

/** `packs.json` 的解析结果：pack 名册与 `ui` 段同住一个文件。 */
export interface ParsedPacks {
  readonly book: PackBook
  readonly ui: UiState
}

/**
 * 解析 `packs.json`。
 *
 * `default` 缺席时补一个空 pack：它是求值链的终点，不能不存在。补的行为留一条
 * warning，因为正常写入路径永远会写出 `default`，缺席意味着文件被外部改坏。
 */
/** 名册框架的参数：求值链终点与上限仍是本包的口径（见 ADR-0016）。 */
const ROSTER: RosterConfig<McpPack> = {
  defaultPackId: DEFAULT_PACK_ID,
  defaultPackName: DEFAULT_PACK_NAME,
  emptyPack: EMPTY_PACK,
  maxNames: MAX_NAMES,
}

/** 读 `packs.json`：框架在 core，条目与 `ui` 段是本包的形状。 */
export function parsePacks(text: string | undefined): ParseResult<ParsedPacks> {
  return parseRoster(text, { parsePack, parseUi }, ROSTER)
}

/**
 * 解析 `workspaces.json`。绑定键在读取时归一，缺失即空表。
 *
 * 旧文件里的 `extra`（手动添加的路径）读时忽略、**不产生 warning**，下次写盘自然消失：
 * 那是一个已经删掉的能力，把它报成告警只会让用户去修一个无能为力的键。
 */
export function parseBindings(text: string | undefined): ParseResult<Bindings> {
  const warnings: string[] = []
  const raw = readJson(text, warnings)
  if (raw === null) return { value: EMPTY_BINDINGS, warnings }

  const bindings: Record<string, string> = {}
  const rawBindings = raw['bindings']
  if (rawBindings !== undefined) {
    if (!isRecord(rawBindings)) {
      warnings.push('bindings 不是对象，已忽略')
    } else {
      for (const key of Object.keys(rawBindings).sort()) {
        const value = rawBindings[key]
        if (typeof value !== 'string' || value === '') {
          warnings.push(`bindings.${key} 不是 pack id，已忽略`)
          continue
        }
        const normalized = normalizeCwd(key)
        if (normalized === null) {
          warnings.push('bindings 里有空路径，已忽略')
          continue
        }
        bindings[normalized] = value
      }
    }
  }

  return { value: { bindings }, warnings }
}

/**
 * 解析组定义。
 *
 * 成员搬进 `assignments`（行键为主键），查询「这一行属于哪个组」是 O(1)；
 * 反查「这一组有哪些行」扫一遍即可，几百行的量级不值得维护两份索引。
 * 指向未知分组的条目保留不删：组被临时删除再建回来时语义自动恢复。
 */
export function parseGroups(text: string | undefined): ParseResult<GroupRegistry> {
  const warnings: string[] = []
  const raw = readJson(text, warnings)
  if (raw === null) return { value: EMPTY_GROUPS, warnings }

  const groups: GroupDef[] = []
  const seen = new Set<string>()
  const rawGroups = raw['groups']
  if (rawGroups !== undefined) {
    if (!Array.isArray(rawGroups)) {
      warnings.push('groups 不是数组，已忽略')
    } else {
      for (const entry of rawGroups) {
        if (!isRecord(entry)) {
          warnings.push('groups 里有非对象元素，已忽略')
          continue
        }
        const id = entry['id']
        const name = entry['name']
        if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name === '') {
          warnings.push('groups 里有缺少 id 或 name 的元素，已忽略')
          continue
        }
        if (seen.has(id)) {
          warnings.push(`分组 id 重复（${id}），已忽略后来者`)
          continue
        }
        seen.add(id)
        groups.push({ id, name })
      }
    }
  }

  const assignments: Record<string, string> = {}
  const rawAssignments = raw['assignments']
  if (rawAssignments !== undefined) {
    if (!isRecord(rawAssignments)) {
      warnings.push('assignments 不是对象，已忽略')
    } else {
      for (const [rowKey, groupId] of Object.entries(rawAssignments)) {
        if (typeof groupId !== 'string' || groupId === '') {
          warnings.push(`assignments.${rowKey} 不是分组 id，已忽略`)
          continue
        }
        Object.defineProperty(assignments, rowKey, { value: groupId, enumerable: true, writable: true, configurable: true })
      }
    }
  }

  return { value: { groups, assignments }, warnings }
}

function serializeRecord(entries: Record<string, unknown>): string {
  return `${JSON.stringify(entries, null, 2)}\n`
}

function serializeRow(source: RowPolicy): RowPolicy {
  const row: { enabled?: boolean } = {}
  if (source.enabled !== undefined) row.enabled = source.enabled
  return row
}

/**
 * 序列化 `packs.json`。
 *
 * 键排序 + 两空格 + 结尾换行是硬要求：同一份策略必须序列化成同一串字节，
 * 否则每次保存都产生一次无意义的 git 差异。`ui` 段总是写全，`default` 总是在。
 */
export function serializePacks(packs: Readonly<Record<string, McpPack>>, ui: UiState): string {
  const out: Record<string, unknown> = { version: 1, ui: { ...ui } }
  const packEntries: Record<string, unknown> = {}
  for (const id of Object.keys(packs).sort()) {
    const pack = packs[id]
    if (pack === undefined) continue
    const entry: Record<string, unknown> = { name: id === DEFAULT_PACK_ID ? DEFAULT_PACK_NAME : pack.name }
    if (Object.keys(pack.rows).length > 0) {
      const rows: Record<string, RowPolicy> = {}
      for (const rowKey of Object.keys(pack.rows).sort()) {
        const row = pack.rows[rowKey]
        if (row === undefined) continue
        rows[rowKey] = serializeRow(row)
      }
      entry['rows'] = rows
    }
    if (Object.keys(pack.groups).length > 0) entry['groups'] = sortMap(pack.groups)
    packEntries[id] = entry
  }
  out['packs'] = packEntries
  return serializeRecord(out)
}

/** 序列化 `workspaces.json`：只写绑定，键排序。 */
export function serializeBindings(bindings: Bindings): string {
  const out: Record<string, string> = {}
  for (const key of Object.keys(bindings.bindings).sort()) {
    const packId = bindings.bindings[key]
    if (packId !== undefined) out[key] = packId
  }
  return serializeRecord({ version: 1, bindings: out })
}

export function serializeGroups(registry: GroupRegistry): string {
  const groups = [...registry.groups].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const assignments: Record<string, string> = {}
  for (const rowKey of Object.keys(registry.assignments).sort()) {
    const groupId = registry.assignments[rowKey]
    if (groupId !== undefined) assignments[rowKey] = groupId
  }
  return serializeRecord({ version: 1, groups, assignments })
}

/** 取名册里的 default。解析保证它存在，这里只是给类型收窄一个出口。 */
export function defaultPackOf(book: PackBook): McpPack {
  return book.packs[DEFAULT_PACK_ID] ?? EMPTY_PACK
}

/** 一行在某 pack 里的原始条目；没有条目即跟随。 */
export function rowEntryOf(pack: McpPack | null, rowKey: string): RowPolicy | null {
  if (pack === null) return null
  return pack.rows[rowKey] ?? null
}

/**
 * 某个行键的分组 id；未分组为 `undefined`。
 *
 * 指向注册表里已不存在的分组时同样返回 `undefined`：悬空 id 只可能来自手改文件
 * （删除分组时 store 会清掉成员），若照旧去 `pack.groups` 取值，一个早已删掉的
 * 组还能靠遗留开关决定行是否可见，面板标签与真实值也会相反。
 */
export function groupOf(registry: GroupRegistry, rowKey: string): string | undefined {
  const groupId = registry.assignments[rowKey]
  if (groupId === undefined || groupId === '') return undefined
  for (const group of registry.groups) {
    if (group.id === groupId) return groupId
  }
  return undefined
}

/** 一个字段的决定：值、做出决定的那一层。 */
interface FieldPick<T> {
  readonly value: T | undefined
  readonly source: FieldSource
}

/** `enabled` 的决定还多一项：落在行级还是组级。面板要靠它说清「为什么是开」。 */
interface EnabledPick extends FieldPick<boolean> {
  readonly via: DecisionVia
}

/** pack 里的组级显式值；没有键或没有组返回 `null`（跟随）。 */
function groupValueOf(pack: McpPack | null, groupId: string | null): boolean | null {
  if (pack === null || groupId === null || !Object.hasOwn(pack.groups, groupId)) return null
  return pack.groups[groupId] ?? null
}

/**
 * `enabled` 的求值：行级 → 组级 → 上一层的行级 → 上一层的组级 → 开。
 *
 * 组级只出现在 `enabled` 这一条链上：它没有 mode/tools/description 可给。
 * 用 `!== undefined` 而不是 `||`：`false` 是「明令关」，必须原样保留。
 */
function pickEnabled(
  rowKey: string,
  pack: McpPack | null,
  defaultPack: McpPack,
  groupId: string | undefined,
): EnabledPick {
  if (pack !== null) {
    const own = pack.rows[rowKey]?.enabled
    if (own !== undefined) return { value: own, source: 'pack', via: 'item' }
    if (groupId !== undefined) {
      const byGroup = pack.groups[groupId]
      if (byGroup !== undefined) return { value: byGroup, source: 'pack', via: 'group' }
    }
  }
  const top = defaultPack.rows[rowKey]?.enabled
  if (top !== undefined) return { value: top, source: 'default', via: 'item' }
  if (groupId !== undefined) {
    const byGroup = defaultPack.groups[groupId]
    if (byGroup !== undefined) return { value: byGroup, source: 'default', via: 'group' }
  }
  return { value: undefined, source: 'builtin', via: 'builtin' }
}

/**
 * 求值一行的 `enabled`：行级 → 组级 → 上一层的行级 → 上一层的组级 → 开。
 *
 * `groups` 默认空注册表：没有分组信息时组级两环自然跳过。
 * `packId` 只用于标注决定来自哪张 pack。
 */
export function resolveRow(
  rowKey: string,
  pack: McpPack | null,
  packId: string,
  defaultPack: McpPack,
  groups: GroupRegistry = EMPTY_GROUPS,
): ResolvedRow {
  const groupId = groupOf(groups, rowKey) ?? null
  const enabled = pickEnabled(rowKey, pack, defaultPack, groupId ?? undefined)
  const global = pickEnabled(rowKey, null, defaultPack, groupId ?? undefined)

  const itemWorkspace = pack?.rows[rowKey]?.enabled ?? null
  const itemGlobal = defaultPack.rows[rowKey]?.enabled ?? null
  const groupWorkspace = groupValueOf(pack, groupId)
  const groupGlobal = groupValueOf(defaultPack, groupId)
  const landing = groupWorkspace ?? (global.value ?? true)
  return {
    rowKey,
    groupId,
    open: enabled.value ?? true,
    openGlobal: global.value ?? true,
    itemWorkspace,
    itemGlobal,
    groupGlobal,
    groupWorkspace,
    landing,
    rank: rankOf(itemWorkspace, pack === null, landing),
    decidedBy: enabled.source === 'pack' ? packId : DEFAULT_PACK_ID,
    decidedVia: enabled.via,
  }
}
