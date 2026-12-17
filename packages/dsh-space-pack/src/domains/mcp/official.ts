/**
 * 官方 `mcp-manager`、Settings 与 configEditor 的 Host 侧只读适配。
 *
 * 只读取官方清单、状态、`servers` 字典与官方服务器行；服务器定义的增删改由
 * 官方「插件 → 连接器」页负责，本域不写官方配置，也不维护第二份定义。
 */
import { rowKeyOf, type McpRow, type ToolLoading } from './types.js'

/** 官方 manager 视图的最小形状（`McpManagedServerView`）。 */
export interface OfficialManagerView {
  readonly name: string
  readonly configured: boolean
  readonly status: unknown
  readonly authorization?: unknown
}

/** 官方 `ctx.mcpManager` 的最小面。 */
export interface OfficialManagerFace {
  list(): readonly OfficialManagerView[]
}

/** 官方 Settings 描述符的最小形状。 */
export interface SettingsDescriptorFace {
  readonly ns: string
  readonly value?: unknown
  readonly schema?: unknown
}

/** 官方 `ctx.settings` 的最小面：本域只读描述符，不写官方配置。 */
export interface OfficialSettingsFace {
  describe(options?: unknown): readonly SettingsDescriptorFace[]
}

/** 官方服务器行（`@deepseek-ai/dsh-mcp-manager/server`）的插件名。 */
const SERVER_ROW_NAME = '@deepseek-ai/dsh-mcp-manager/server'

/** 官方 configEditor 一项配置里本域需要的字段。 */
export interface ConfigEditorEntryFace {
  readonly options: {
    readonly name?: unknown
    readonly id?: unknown
    readonly config?: unknown
  }
  /** loader 计算出的停用态（行自身或父组停用）；`!!js` 表达式求值可能抛错。 */
  readonly disabled?: unknown
}

/** 官方 `ctx.configEditor.configuration()` 的返回项。 */
export interface ConfigEditorRowFace {
  readonly entry: ConfigEditorEntryFace
  readonly inherited?: unknown
  readonly override?: unknown
  readonly inserted?: unknown
}

/** 官方 `ctx.configEditor` 的最小面。 */
export interface ConfigEditorFace {
  configuration(): readonly ConfigEditorRowFace[]
}

export interface GetService {
  get(name: string): unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function managerOf(ctx: GetService): OfficialManagerFace | null {
  let raw: unknown
  try {
    raw = ctx.get('mcpManager')
  } catch {
    return null
  }
  if (raw === null || (typeof raw !== 'object' && typeof raw !== 'function')) return null
  if (typeof (raw as { list?: unknown }).list !== 'function') return null
  return raw as unknown as OfficialManagerFace
}

export function settingsOf(ctx: GetService): OfficialSettingsFace | null {
  let raw: unknown
  try {
    raw = ctx.get('settings')
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  if (typeof (raw as { describe?: unknown }).describe !== 'function') return null
  return raw as OfficialSettingsFace
}

export function configEditorOf(ctx: GetService): ConfigEditorFace | null {
  let raw: unknown
  try {
    raw = ctx.get('configEditor')
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  if (typeof (raw as { configuration?: unknown }).configuration !== 'function') return null
  return raw as ConfigEditorFace
}

/** 找一个 `value.servers` 是字典的命名空间；优先官方默认 entry id。 */
export function findNamespace(descriptions: readonly SettingsDescriptorFace[]): SettingsDescriptorFace | null {
  const usable = descriptions.filter((descriptor) => isRecord(descriptor.value) && isRecord(descriptor.value['servers']))
  const direct = usable.find((descriptor) => descriptor.ns === 'mcp-manager')
  if (direct !== undefined) return direct
  return usable.find((descriptor) => {
    try {
      const schema = JSON.stringify(descriptor.schema ?? '')
      return schema.includes('toolLoading') && schema.includes('servers')
    } catch {
      return false
    }
  }) ?? null
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) if (typeof item === 'string') out[key] = item
  return out
}

function definitionOf(config: Record<string, unknown>): { transport: McpRow['transport']; definition: string } {
  if (config['transport'] === 'stdio') {
    const command = typeof config['command'] === 'string' ? config['command'] : ''
    const parts = [command, ...strings(config['args'])].filter((item) => item !== '')
    return { transport: 'stdio', definition: parts.join(' ') }
  }
  if (config['transport'] === 'streamable-http') {
    return { transport: 'streamable-http', definition: typeof config['url'] === 'string' ? config['url'] : '' }
  }
  return { transport: 'unknown', definition: '' }
}

function loadingOf(config: Record<string, unknown> | undefined): ToolLoading | null {
  if (config === undefined) return null
  // 官方 schema 缺省 eager；只显式写 on-demand 才是按需加载。
  return config['toolLoading'] === 'on-demand' ? 'on-demand' : 'eager'
}

function configOf(config: Record<string, unknown>): Record<string, unknown> {
  // 只交出面板能展示的字段；OAuth、重连、超时等未知字段留在官方配置里。
  const keys = ['transport', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'enabled', 'toolLoading'] as const
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (!(key in config)) continue
    out[key] = key === 'env' || key === 'headers' ? stringRecord(config[key]) : config[key]
  }
  return out
}

/** 服务器行的只读配置快照：同 `configOf` 的键集；行没有 `enabled`，映射官方全局开关。 */
function rowConfigOf(config: Record<string, unknown>, officialEnabled: boolean): Record<string, unknown> {
  return { ...configOf(config), enabled: officialEnabled }
}

/** 官方配置里的一台服务器行：服务器名、行配置与行停用态。 */
interface OfficialServerRow {
  readonly serverName: string
  readonly config: Record<string, unknown>
  readonly disabled: boolean
}

function isRowDisabled(entry: Record<string, unknown>): boolean {
  try {
    // 行自身或父组停用时为 true；`!!js` 表达式求值抛错时官方视作「开着但未运行」，不当停用。
    return entry['disabled'] === true
  } catch {
    return false
  }
}

/**
 * 读官方配置里全部服务器行（含停用、未启动与启动失败的行），按配置顺序。
 * 读不到 configEditor 或读取抛错时只知名册退化为 `mcpManager.list()` 的条目，并留一条可读提示。
 */
function readServerRows(ctx: GetService, warnings: string[]): OfficialServerRow[] {
  const editor = configEditorOf(ctx)
  if (editor === null) {
    warnings.push('官方 configEditor 不可用：停用或未启动的服务器行不在只读清单里')
    return []
  }
  let rows: unknown
  try {
    rows = editor.configuration()
  } catch (error) {
    warnings.push(`读取官方 configEditor 服务器行失败：${String(error)}`)
    return []
  }
  if (!Array.isArray(rows)) {
    warnings.push('官方 configEditor 不可用：停用或未启动的服务器行不在只读清单里')
    return []
  }
  const out: OfficialServerRow[] = []
  for (const row of rows) {
    if (!isRecord(row)) continue
    const entry = row['entry']
    if (!isRecord(entry)) continue
    const options = entry['options']
    if (!isRecord(options) || options['name'] !== SERVER_ROW_NAME) continue
    const config = options['config']
    if (!isRecord(config)) continue
    const serverName = config['serverName']
    if (typeof serverName !== 'string' || serverName === '') continue
    out.push({ serverName, config, disabled: isRowDisabled(entry) })
  }
  return out
}

/** 一次官方状态读取。 */
export interface OfficialSnapshot {
  readonly available: boolean
  readonly reason: string | null
  readonly managerAvailable: boolean
  readonly rows: readonly McpRow[]
  readonly warnings: readonly string[]
}

/**
 * 纯读取：官方 manager 清单 + Settings 中 `servers` 的有效配置 + configEditor 里全部官方服务器行。
 * 名册先按 `mcpManager.list()` 的顺序，再把不在 list() 里的服务器行按配置顺序补后。
 */
export function readOfficial(ctx: GetService): OfficialSnapshot {
  const manager = managerOf(ctx)
  const warnings: string[] = []
  if (manager === null) {
    return {
      available: false,
      reason: '官方 mcp-manager 不可用：需要安装并挂载 @deepseek-ai/dsh-mcp-manager（mcpManager 服务）',
      managerAvailable: false,
      rows: [],
      warnings,
    }
  }
  const settings = settingsOf(ctx)
  let namespace: SettingsDescriptorFace | null = null
  if (settings === null) {
    warnings.push('官方 settings 服务不可用：读不到 servers 字典，字典里的服务器配置无法展示')
  } else {
    try {
      const descriptions = settings.describe()
      namespace = findNamespace(Array.isArray(descriptions) ? descriptions : [])
      if (namespace === null) warnings.push('找不到官方 mcp-manager 的 Settings 命名空间：读不到 servers 字典')
    } catch (error) {
      warnings.push(`读取官方 Settings 失败：${String(error)}`)
    }
  }
  const settingsServers = isRecord(namespace?.value) && isRecord(namespace.value['servers']) ? namespace.value['servers'] : {}
  let views: readonly OfficialManagerView[]
  try {
    views = manager.list()
  } catch (error) {
    return {
      available: false,
      reason: `读取官方 mcp-manager 清单失败：${String(error)}`,
      managerAvailable: true,
      rows: [],
      warnings,
    }
  }
  const serverRows = readServerRows(ctx, warnings)
  const serverRowByName = new Map<string, OfficialServerRow>()
  for (const row of serverRows) if (!serverRowByName.has(row.serverName)) serverRowByName.set(row.serverName, row)
  const rows: McpRow[] = []
  const seen = new Set<string>()
  for (const view of Array.isArray(views) ? views : []) {
    if (!isRecord(view) || typeof view['name'] !== 'string' || view['name'] === '') continue
    const name = view['name']
    if (seen.has(name)) continue
    seen.add(name)
    const rawConfig = Object.hasOwn(settingsServers, name) ? settingsServers[name] : undefined
    const dictConfig = isRecord(rawConfig) ? rawConfig : undefined
    const removed = view['configured'] === false
    const serverRow = removed ? undefined : serverRowByName.get(name)
    let source: McpRow['source']
    let config: Record<string, unknown> | undefined
    let officialEnabled: boolean
    let viewConfig: unknown
    if (removed) {
      // 已移除但清理未完成：沿用旧行为，只从字典取展示配置，不认行配置。
      source = 'retained'
      config = dictConfig
      officialEnabled = config === undefined ? true : config['enabled'] !== false
      viewConfig = config === undefined ? null : configOf(config)
    } else if (dictConfig !== undefined) {
      source = 'settings'
      config = dictConfig
      officialEnabled = config['enabled'] !== false
      viewConfig = configOf(config)
    } else if (serverRow !== undefined) {
      source = 'registered'
      config = serverRow.config
      officialEnabled = !serverRow.disabled
      viewConfig = rowConfigOf(config, officialEnabled)
    } else {
      source = 'registered'
      config = undefined
      officialEnabled = true
      viewConfig = null
    }
    const parsed = config === undefined ? { transport: 'unknown' as const, definition: '' } : definitionOf(config)
    rows.push({
      rowKey: rowKeyOf(name),
      serverName: name,
      transport: parsed.transport,
      definition: parsed.definition,
      source,
      configured: view['configured'] !== false,
      officialEnabled,
      toolLoading: loadingOf(config),
      status: view['status'] ?? null,
      ...('authorization' in view && view['authorization'] !== undefined ? { authorization: view['authorization'] } : {}),
      config: viewConfig,
    })
  }
  for (const [name, serverRow] of serverRowByName) {
    if (seen.has(name)) continue
    seen.add(name)
    const parsed = definitionOf(serverRow.config)
    const officialEnabled = !serverRow.disabled
    rows.push({
      rowKey: rowKeyOf(name),
      serverName: name,
      transport: parsed.transport,
      definition: parsed.definition,
      source: 'registered',
      configured: false,
      officialEnabled,
      toolLoading: loadingOf(serverRow.config),
      status: null,
      config: rowConfigOf(serverRow.config, officialEnabled),
    })
  }
  return {
    available: true,
    reason: null,
    managerAvailable: true,
    rows,
    warnings,
  }
}
