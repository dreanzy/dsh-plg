import {
  assertNameFree,
  assertPackRoom,
  copyName,
  filesOf as filesOfTable,
  findPack,
  nextGroupId,
  nextPackId,
  parseCommands as parseCommandsTable,
  requireName,
  setKey,
  type OpSpec,
  type OpTable,
  type StoreFile,
} from '../../core/index.js'
import { MAX_NAMES } from './policy.js'
import { normalizeCwd } from './policy.js'
import {
  DEFAULT_PACK_ID,
  type Bindings,
  type Command,
  type GroupRegistry,
  type McpPack,
  type RowPatch,
  type RowPolicy,
  type SettingsTab,
  type UiState,
} from './types.js'

/**
 * 本包的命令定义。
 *
 * 骨架（`op` / `files` / `parse` 的调用约定）在 `src/core`；
 * 这里只把三个草稿类型绑到本包的形状上。`key` 已从 interface 删掉——它全仓零消费点，
 * 队列键由 core 的 `pendingKeyOf` 直接查表。
 */

/** 写 `packs.json`（含 ui 段）时的草稿。 */
export interface PacksDraft {
  packs: Record<string, McpPack>
  ui: UiState
}

/** 写 `groups.json` 时的草稿。 */
export interface GroupsDraft {
  groups: { id: string; name: string }[]
  assignments: Record<string, string>
}

/** 写 `workspaces.json` 时的草稿；`changed` 决定要不要真建文件。 */
export interface BindingsDraft {
  bindings: Record<string, string>
  changed: boolean
}

export type McpOpSpec = OpSpec<Command, PacksDraft, GroupsDraft, BindingsDraft>
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readNonEmpty(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value !== '' ? value : null
}

function readName(record: Record<string, unknown>): string | null {
  const name = record['name']
  return typeof name === 'string' && name.trim() !== '' ? name : null
}

function readTab(record: Record<string, unknown>): SettingsTab | null {
  const value = record['value']
  // 与 `SettingsTab` 逐字一致：漏一页时面板顶部那组单选发过来的值会被整批拒绝。
  if (value === 'servers' || value === 'groups' || value === 'packs' || value === 'workspace') return value
  return null
}

/** 读行级补丁：缺省的键不动，`null` 删键；出现未知类型就拒绝整批。 */
function readPatch(raw: unknown): RowPatch | string {
  const record = asRecord(raw)
  if (record === null) return 'patch 必须是对象'
  const patch: {
    enabled?: boolean | null
    mode?: RowPatch['mode']
    tools?: readonly string[] | null
    description?: string | null
  } = {}
  if ('enabled' in record) {
    const value = record['enabled']
    if (value !== null && typeof value !== 'boolean') return 'patch.enabled 必须是布尔或 null'
    patch.enabled = value
  }
  if ('mode' in record) {
    const value = record['mode']
    if (value !== null && value !== 'eager' && value !== 'dynamic' && value !== 'lazy') {
      return 'patch.mode 必须是合法模式或 null'
    }
    patch.mode = value
  }
  if ('tools' in record) {
    const value = record['tools']
    if (value !== null && !(Array.isArray(value) && value.every((item): item is string => typeof item === 'string'))) {
      return 'patch.tools 必须是字符串数组或 null'
    }
    patch.tools = value
  }
  if ('description' in record) {
    const value = record['description']
    if (value !== null && typeof value !== 'string') return 'patch.description 必须是字符串或 null'
    patch.description = value
  }
  return patch
}


/**
 * 把一份补丁落到一条行策略上。
 *
 * 「键不在补丁里」与「键是 `null`」是两件事：前者不动，后者删掉回跟随。
 * 四个字段全空等于跟随：整条删掉，别留下一个空对象冒充覆盖。
 */
function applyPatch(
  rows: Readonly<Record<string, RowPolicy>>,
  rowKey: string,
  patch: RowPatch,
): Record<string, RowPolicy> {
  const source = rows[rowKey]
  const next: { enabled?: boolean; mode?: RowPolicy['mode']; tools?: readonly string[]; description?: string } = {
    ...(source === undefined ? {} : source),
  }
  if ('enabled' in patch) {
    if (patch.enabled === null || patch.enabled === undefined) delete next.enabled
    else next.enabled = patch.enabled
  }
  if ('mode' in patch) {
    if (patch.mode === null || patch.mode === undefined) delete next.mode
    else next.mode = patch.mode
  }
  if ('tools' in patch) {
    if (patch.tools === null || patch.tools === undefined) delete next.tools
    else next.tools = patch.tools
  }
  if ('description' in patch) {
    if (patch.description === null || patch.description === undefined) delete next.description
    else next.description = patch.description
  }
  const out = { ...rows }
  if (Object.keys(next).length === 0) {
    delete out[rowKey]
  } else {
    Object.defineProperty(out, rowKey, { value: next, enumerable: true, writable: true, configurable: true })
  }
  return out
}


/**
 * 深拷贝一张 pack。
 *
 * 行策略只复制 `enabled`：`mode` / `tools` / `description` 是全局属性，只按 `default`
 * 求值（见 ADR 0033），带进副本只会留下一堆永远不生效、也再写不进去的记录。
 * 只带 `enabled` 的行才有意义——三个全局属性全空等于跟随，不是一份决定。
 */
function clonePack(pack: McpPack): McpPack {
  const rows: Record<string, RowPolicy> = {}
  for (const [rowKey, policy] of Object.entries(pack.rows)) {
    if (policy.enabled === undefined) continue
    rows[rowKey] = { enabled: policy.enabled }
  }
  return { name: pack.name, groups: { ...pack.groups }, rows }
}


/** 分组名只是从命令里取一个字段，校验与 pack 名共用同一条（见 draft 的 requireName）。 */
function groupNameOf(command: Extract<Command, { op: 'createGroup' | 'renameGroup' }>): string {
  return requireName(command.name, '分组')
}

/**
 * 非默认 pack 里设值了三项全局属性，返回那项的键。
 *
 * `mode` / `tools` / `description` 只按 `default` 求值（见 `policy.ts` 的 `pickField`），
 * 别的 pack 里写了也不生效——落盘却不生效果是最难自诊断的一类问题，所以直接拒。
 * `null` 不算设值：删托管定义时要用全 `null` 的补丁清掉各 pack 里的残留键（见
 * `routes.ts` 的 `CLEAR_PATCH`），拦掉它残留键就再也清不掉。
 */
function localGlobalOf(packId: string, patch: RowPatch): string | null {
  if (packId === DEFAULT_PACK_ID) return null
  for (const key of ['mode', 'tools', 'description'] as const) {
    if (patch[key] !== undefined && patch[key] !== null) return key
  }
  return null
}

const PACK_ROW: McpOpSpec = {
  op: 'packRow',
  files: ['packs'],
  parse(record) {
    const packId = readNonEmpty(record, 'packId')
    if (packId === null) return 'packId 必须是非空字符串'
    const rowKey = readNonEmpty(record, 'rowKey')
    if (rowKey === null) return 'rowKey 必须是非空字符串'
    const patch = readPatch(record['patch'])
    if (typeof patch === 'string') return patch
    const forbidden = localGlobalOf(packId, patch)
    if (forbidden !== null) {
      return `pack.${packId} 不能设置 ${forbidden}：加载方式、工具规则与描述是全局属性，只在默认 pack 里设置`
    }
    return { op: 'packRow', packId, rowKey, patch }
  },
  applyPacks(draft, command) {
    if (command.op !== 'packRow') return
    const pack = findPack(draft.packs, command.packId)
    draft.packs[command.packId] = { ...pack, rows: applyPatch(pack.rows, command.rowKey, command.patch) }
  },
}

const PACK_GROUP: McpOpSpec = {
  op: 'packGroup',
  files: ['packs'],
  parse(record) {
    const packId = readNonEmpty(record, 'packId')
    if (packId === null) return 'packId 必须是非空字符串'
    const groupId = readNonEmpty(record, 'groupId')
    if (groupId === null) return 'groupId 必须是非空字符串'
    const value = record['value']
    if (value !== null && typeof value !== 'boolean') return 'value 必须是布尔或 null'
    return { op: 'packGroup', packId, groupId, value }
  },
  applyPacks(draft, command) {
    if (command.op !== 'packGroup') return
    const pack = findPack(draft.packs, command.packId)
    draft.packs[command.packId] = { ...pack, groups: setKey(pack.groups, command.groupId, command.value) }
  },
}

const CREATE_PACK: McpOpSpec = {
  op: 'createPack',
  files: ['packs'],
  parse(record) {
    const name = readName(record)
    if (name === null) return 'name 必须是非空字符串'
    return { op: 'createPack', name }
  },
  applyPacks(draft, command) {
    if (command.op !== 'createPack') return
    const name = requireName(command.name)
    assertNameFree(draft.packs, name)
    assertPackRoom(draft.packs, MAX_NAMES)
    const id = nextPackId(draft.packs)
    draft.packs[id] = { name, groups: {}, rows: {} }
  },
}

/**
 * 复制一张 pack。
 *
 * 必须是一条命令而不是「客户端先 createPack 再 putPack」：新 id 由服务端生成，
 * 客户端拼不出要写进后续命令的那个值。一条命令也保证副本要么完整存在、要么完全不存在。
 */
const DUPLICATE_PACK: McpOpSpec = {
  op: 'duplicatePack',
  files: ['packs'],
  parse(record) {
    const packId = readNonEmpty(record, 'packId')
    if (packId === null) return 'packId 必须是非空字符串'
    // name 可省：省了由服务端按「原名 + 序号」生成，面板走的就是这条路。
    if (!Object.hasOwn(record, 'name')) return { op: 'duplicatePack', packId }
    const name = readName(record)
    if (name === null) return 'name 必须是非空字符串'
    return { op: 'duplicatePack', packId, name }
  },
  applyPacks(draft, command) {
    if (command.op !== 'duplicatePack') return
    const source = findPack(draft.packs, command.packId)
    assertPackRoom(draft.packs, MAX_NAMES)
    const given = command.name === undefined ? '' : requireName(command.name)
    if (given !== '') assertNameFree(draft.packs, given)
    const id = nextPackId(draft.packs)
    const copy = clonePack(source)
    draft.packs[id] = { ...copy, name: given === '' ? copyName(draft.packs, source.name) : given }
  },
}

const RENAME_PACK: McpOpSpec = {
  op: 'renamePack',
  files: ['packs'],
  parse(record) {
    const packId = readNonEmpty(record, 'packId')
    if (packId === null) return 'packId 必须是非空字符串'
    const name = readName(record)
    if (name === null) return 'name 必须是非空字符串'
    return { op: 'renamePack', packId, name }
  },
  applyPacks(draft, command) {
    if (command.op !== 'renamePack') return
    if (command.packId === DEFAULT_PACK_ID) throw new Error('默认 pack 不可改名')
    const pack = findPack(draft.packs, command.packId)
    const name = requireName(command.name)
    assertNameFree(draft.packs, name, command.packId)
    draft.packs[command.packId] = { ...pack, name }
  },
}

const DELETE_PACK: McpOpSpec = {
  op: 'deletePack',
  files: ['packs', 'bindings'],
  parse(record) {
    const packId = readNonEmpty(record, 'packId')
    if (packId === null) return 'packId 必须是非空字符串'
    return { op: 'deletePack', packId }
  },
  applyPacks(draft, command) {
    if (command.op !== 'deletePack') return
    if (command.packId === DEFAULT_PACK_ID) throw new Error('默认 pack 不可删除')
    findPack(draft.packs, command.packId)
    delete draft.packs[command.packId]
  },
  applyBindings(draft, command) {
    if (command.op !== 'deletePack') return
    for (const [key, packId] of Object.entries(draft.bindings)) {
      if (packId === command.packId) {
        delete draft.bindings[key]
        draft.changed = true
      }
    }
  },
}

const BIND: McpOpSpec = {
  op: 'bind',
  files: ['bindings'],
  parse(record) {
    const cwd = readNonEmpty(record, 'cwd')
    if (cwd === null || cwd.trim() === '') return 'cwd 必须是非空字符串'
    const packId = record['packId']
    if (packId !== null && (typeof packId !== 'string' || packId === '')) {
      return 'packId 必须是 pack id 或 null'
    }
    return { op: 'bind', cwd, packId }
  },
  applyBindings(draft, command, knownPacks) {
    if (command.op !== 'bind') return
    const key = normalizeCwd(command.cwd)
    if (key === null) throw new Error('绑定的工作目录不能为空')
    if (command.packId === null || command.packId === DEFAULT_PACK_ID) {
      if (draft.bindings[key] !== undefined) {
        delete draft.bindings[key]
        draft.changed = true
      }
      return
    }
    if (!knownPacks.has(command.packId)) throw new Error(`未知 pack：${command.packId}`)
    if (draft.bindings[key] !== command.packId) {
      draft.bindings[key] = command.packId
      draft.changed = true
    }
  },
}

const ASSIGN: McpOpSpec = {
  op: 'assign',
  files: ['groups'],
  parse(record) {
    const rowKey = readNonEmpty(record, 'rowKey')
    if (rowKey === null) return 'rowKey 必须是非空字符串'
    const groupId = record['groupId']
    if (groupId !== null && (typeof groupId !== 'string' || groupId === '')) {
      return 'groupId 必须是分组 id 或 null'
    }
    return { op: 'assign', rowKey, groupId }
  },
  applyGroups(draft, command) {
    if (command.op !== 'assign') return
    if (command.groupId === null) {
      delete draft.assignments[command.rowKey]
      return
    }
    if (!draft.groups.some((group) => group.id === command.groupId)) {
      throw new Error(`未知分组：${command.groupId}`)
    }
    draft.assignments[command.rowKey] = command.groupId
  },
}

const CREATE_GROUP: McpOpSpec = {
  op: 'createGroup',
  files: ['groups'],
  parse(record) {
    const name = readName(record)
    if (name === null) return 'name 必须是非空字符串'
    return { op: 'createGroup', name }
  },
  applyGroups(draft, command) {
    if (command.op !== 'createGroup') return
    const name = groupNameOf(command)
    if (draft.groups.some((group) => group.name === name)) throw new Error(`分组名已存在：${name}`)
    draft.groups.push({ id: nextGroupId(draft.groups), name })
  },
}

const RENAME_GROUP: McpOpSpec = {
  op: 'renameGroup',
  files: ['groups'],
  parse(record) {
    const name = readName(record)
    if (name === null) return 'name 必须是非空字符串'
    const groupId = readNonEmpty(record, 'groupId')
    if (groupId === null) return 'groupId 必须是非空字符串'
    return { op: 'renameGroup', groupId, name }
  },
  applyGroups(draft, command) {
    if (command.op !== 'renameGroup') return
    const name = groupNameOf(command)
    if (!draft.groups.some((group) => group.id === command.groupId)) {
      throw new Error(`未知分组：${command.groupId}`)
    }
    if (draft.groups.some((group) => group.id !== command.groupId && group.name === name)) {
      throw new Error(`分组名已存在：${name}`)
    }
    draft.groups = draft.groups.map((group) => (group.id === command.groupId ? { id: group.id, name } : group))
  },
}

const DELETE_GROUP: McpOpSpec = {
  op: 'deleteGroup',
  files: ['packs', 'groups'],
  parse(record) {
    const groupId = readNonEmpty(record, 'groupId')
    if (groupId === null) return 'groupId 必须是非空字符串'
    return { op: 'deleteGroup', groupId }
  },
  applyPacks(draft, command) {
    if (command.op !== 'deleteGroup') return
    for (const [id, pack] of Object.entries(draft.packs)) {
      if (pack.groups[command.groupId] === undefined) continue
      draft.packs[id] = { ...pack, groups: setKey(pack.groups, command.groupId, null) }
    }
  },
  applyGroups(draft, command) {
    if (command.op !== 'deleteGroup') return
    if (!draft.groups.some((group) => group.id === command.groupId)) {
      throw new Error(`未知分组：${command.groupId}`)
    }
    draft.groups = draft.groups.filter((group) => group.id !== command.groupId)
    for (const [rowKey, groupId] of Object.entries(draft.assignments)) {
      if (groupId === command.groupId) delete draft.assignments[rowKey]
    }
  },
}

const SHOW_CHIP: McpOpSpec = {
  op: 'showChip',
  files: ['packs'],
  parse(record) {
    const value = record['value']
    if (typeof value !== 'boolean') return 'value 必须是布尔'
    return { op: 'showChip', value }
  },
  applyPacks(draft, command) {
    if (command.op !== 'showChip') return
    draft.ui = { ...draft.ui, showChip: command.value }
  },
}

const DEFAULT_TAB: McpOpSpec = {
  op: 'defaultTab',
  files: ['packs'],
  parse(record) {
    const value = readTab(record)
    if (value === null) return 'value 必须是 groups、packs 或 workspace'
    return { op: 'defaultTab', value }
  },
  applyPacks(draft, command) {
    if (command.op !== 'defaultTab') return
    draft.ui = { ...draft.ui, defaultTab: command.value }
  },
}

/** op → 定义。加一个 op 只改这里与 `types.ts` 的 union。 */
export const OPS: OpTable<Command, PacksDraft, GroupsDraft, BindingsDraft> = {
  packRow: PACK_ROW,
  packGroup: PACK_GROUP,
  createPack: CREATE_PACK,
  duplicatePack: DUPLICATE_PACK,
  renamePack: RENAME_PACK,
  deletePack: DELETE_PACK,
  bind: BIND,
  assign: ASSIGN,
  createGroup: CREATE_GROUP,
  renameGroup: RENAME_GROUP,
  deleteGroup: DELETE_GROUP,
  showChip: SHOW_CHIP,
  defaultTab: DEFAULT_TAB,
}

/**
 * 校验入站意图。宁可拒绝整批，也不要半懂地写一半。
 *
 * 骨架在 `src/core`：数组检查、空批检查、条数上限、逐条查表、
 * 错误消息拼下标。这里只把本包的表传进去。
 */
export function parseCommands(
  raw: unknown,
): { readonly ok: true; readonly commands: readonly Command[] } | { readonly ok: false; readonly message: string } {
  return parseCommandsTable(raw, OPS)
}

/** 这批命令会碰到哪些文件。事务边界由此决定。 */
export function filesOf(commands: readonly Command[]): ReadonlySet<StoreFile> {
  return filesOfTable(commands, OPS)
}
