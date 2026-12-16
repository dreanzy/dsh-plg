/**
 * 官方 `mcp-manager` 与 Settings 的 Host 侧适配。
 *
 * 只通过服务的最小面读取清单、状态与定义，并通过 Settings 的路径写改官方
 * `mcp-manager` 命名空间的 `servers`。不维护第二份定义。
 */
import { rowKeyOf, type McpRow, type ToolLoading } from './types.js'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { spacePackPath } from '../../core/paths.js'

/** 官方 manager 视图的最小形状（`McpManagedServerView`）。 */
export interface OfficialManagerView {
  readonly name: string
  readonly configured?: boolean
  readonly status?: unknown
  readonly authorization?: unknown
}

/** 官方 `ctx.mcpManager` 的最小面。 */
export interface OfficialManagerFace {
  list(): readonly OfficialManagerView[]
  restart?(name: string): Promise<void>
}

/** 官方 Settings 描述符的最小形状。 */
export interface SettingsDescriptorFace {
  readonly ns: string
  readonly value?: unknown
  readonly user?: unknown
  readonly revision?: number
  readonly schema?: unknown
}

export type SettingsPathOp =
  | { readonly op: 'set'; readonly path: readonly string[]; readonly value: unknown }
  | { readonly op: 'unset'; readonly path: readonly string[] }

/** 官方 `ctx.settings` 的最小面。 */
export interface OfficialSettingsFace {
  describe(options?: unknown): readonly SettingsDescriptorFace[]
  mutate(ns: string, ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<void>
}

export interface GetService {
  get(name: string): unknown
  logger?: { info?(message: string): void }
}

/** 一次 MCP 定义操作的分阶段耗时（毫秒，保留两位小数）；用于定位面板保存/删除慢在哪一步。 */
export interface TimingEntry {
  readonly op: string
  readonly action?: string
  readonly server?: string
  readonly ok: boolean
  readonly totalMs: number
  readonly at: string
  readonly stages?: Readonly<Record<string, number>>
}

const TIMING_LIMIT = 40
const timingLog: TimingEntry[] = []

function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100
}

/** 最近的操作耗时快照（新→旧），供 `/api/mcp-pack/diag` 与面板运行期自检读取。 */
export function recentMcpTimings(limit = 20): readonly TimingEntry[] {
  return timingLog.slice(-Math.max(0, limit)).reverse()
}

/** 记录一条耗时：进内存环形缓冲，并尽力写入宿主 logger（信息级），不包含任何凭据值。 */
export function recordMcpTiming(ctx: GetService, entry: Omit<TimingEntry, 'at'>): TimingEntry {
  const timing: TimingEntry = { ...entry, at: new Date().toISOString() }
  timingLog.push(timing)
  if (timingLog.length > TIMING_LIMIT) timingLog.splice(0, timingLog.length - TIMING_LIMIT)
  try {
    ctx.logger?.info?.(`dsh-mcp-pack timing ${JSON.stringify(timing)}`)
  } catch {
    // logger 不可用只丢日志，不影响操作。
  }
  return timing
}

/** 官方服务器名的规则，与宿主一致。 */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/u

/** 面板可写的服务器定义。 */
export type ServerDefInput =
  | {
      readonly transport: 'stdio'
      readonly command: string
      readonly args: readonly string[]
      readonly env?: Readonly<Record<string, string>>
      readonly cwd?: string
    }
  | {
      readonly transport: 'streamable-http'
      readonly url: string
      readonly headers?: Readonly<Record<string, string>>
    }

/** 适配层错误：`kind` 让路由映射到信封错误码。 */
export class OfficialError extends Error {
  readonly kind: 'bad-request' | 'internal'
  constructor(kind: 'bad-request' | 'internal', message: string) {
    super(message)
    this.name = 'OfficialError'
    this.kind = kind
  }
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
  const face = raw as { describe?: unknown; mutate?: unknown }
  if (typeof face.describe !== 'function' || typeof face.mutate !== 'function') return null
  return raw as OfficialSettingsFace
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
  return config['toolLoading'] === 'eager' ? 'eager' : 'on-demand'
}

function configOf(config: Record<string, unknown>): Record<string, unknown> {
  // 只交出面板能展示/编辑的字段；OAuth、重连、超时等未知字段留在官方配置里。
  const keys = ['transport', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'enabled', 'toolLoading'] as const
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (!(key in config)) continue
    out[key] = key === 'env' || key === 'headers' ? stringRecord(config[key]) : config[key]
  }
  return out
}

/** 一次官方状态读取。 */
export interface OfficialSnapshot {
  readonly available: boolean
  readonly reason: string | null
  readonly managerAvailable: boolean
  readonly settingsAvailable: boolean
  readonly namespace: string | null
  readonly revision: number | null
  readonly rows: readonly McpRow[]
  /** 官方 `servers` 的有效配置（含继承层），原样对象。 */
  readonly settingsServers: Readonly<Record<string, unknown>>
  /** 用户层 `user.servers` 里真实存在的条目名：只有它们能经面板删除覆盖。 */
  readonly userOwned: ReadonlySet<string>
  readonly warnings: readonly string[]
}

/** 纯读取：官方 manager 清单 + Settings 中 `servers` 的有效配置。 */
export function readOfficial(ctx: GetService): OfficialSnapshot {
  const manager = managerOf(ctx)
  const settings = settingsOf(ctx)
  const warnings: string[] = []
  const empty = {
    settingsServers: {} as Record<string, unknown>,
    userOwned: new Set<string>(),
  }
  if (manager === null) {
    return {
      available: false,
      reason: '官方 mcp-manager 不可用：需要安装并挂载 @deepseek-ai/dsh-mcp-manager（mcpManager 服务）',
      managerAvailable: false,
      settingsAvailable: settings !== null,
      namespace: null,
      revision: null,
      rows: [],
      ...empty,
      warnings,
    }
  }
  let namespace: SettingsDescriptorFace | null = null
  if (settings === null) {
    warnings.push('官方 settings 服务不可用：服务器定义只读，无法新增或修改')
  } else {
    try {
      const descriptions = settings.describe()
      namespace = findNamespace(Array.isArray(descriptions) ? descriptions : [])
      if (namespace === null) warnings.push('找不到官方 mcp-manager 的 Settings 命名空间：服务器定义只读，无法编辑')
    } catch (error) {
      warnings.push(`读取官方 Settings 失败：${String(error)}`)
    }
  }
  const settingsServers = isRecord(namespace?.value) && isRecord(namespace.value['servers']) ? namespace.value['servers'] : {}
  const userServers = isRecord(namespace?.user) && isRecord(namespace.user['servers']) ? namespace.user['servers'] : {}
  const userOwned = new Set(Object.keys(userServers))
  let views: readonly OfficialManagerView[]
  try {
    views = manager.list()
  } catch (error) {
    return {
      available: false,
      reason: `读取官方 mcp-manager 清单失败：${String(error)}`,
      managerAvailable: true,
      settingsAvailable: settings !== null,
      namespace: namespace?.ns ?? null,
      revision: typeof namespace?.revision === 'number' ? namespace.revision : null,
      rows: [],
      settingsServers,
      userOwned,
      warnings,
    }
  }
  const rows: McpRow[] = []
  const seen = new Set<string>()
  for (const view of Array.isArray(views) ? views : []) {
    if (!isRecord(view) || typeof view['name'] !== 'string' || view['name'] === '') continue
    const name = view['name']
    if (seen.has(name)) continue
    seen.add(name)
    const rawConfig = Object.hasOwn(settingsServers, name) ? settingsServers[name] : undefined
    const config = isRecord(rawConfig) ? rawConfig : undefined
    const removed = view['configured'] === false
    const source: McpRow['source'] = removed ? 'retained' : config === undefined ? 'registered' : 'settings'
    const parsed = config === undefined ? { transport: 'unknown' as const, definition: '' } : definitionOf(config)
    rows.push({
      rowKey: rowKeyOf(name),
      serverName: name,
      transport: parsed.transport,
      definition: parsed.definition,
      source,
      configured: view['configured'] !== false,
      editable: source === 'settings',
      removable: userOwned.has(name),
      officialEnabled: config === undefined ? true : config['enabled'] !== false,
      toolLoading: loadingOf(config),
      status: view['status'] ?? null,
      ...('authorization' in view && view['authorization'] !== undefined ? { authorization: view['authorization'] } : {}),
      config: config === undefined ? null : configOf(config),
    })
  }
  return {
    available: true,
    reason: null,
    managerAvailable: true,
    settingsAvailable: settings !== null,
    namespace: namespace?.ns ?? null,
    revision: typeof namespace?.revision === 'number' ? namespace.revision : null,
    rows,
    settingsServers,
    userOwned,
    warnings,
  }
}

/** 写操作需要的最小可用条件。 */
function writable(ctx: GetService): { settings: OfficialSettingsFace; snapshot: OfficialSnapshot; ns: string } {
  const settings = settingsOf(ctx)
  if (settings === null) throw new OfficialError('bad-request', '官方 settings 服务不可用，无法写入官方 mcp-manager 配置')
  const snapshot = readOfficial(ctx)
  if (!snapshot.managerAvailable) throw new OfficialError('bad-request', snapshot.reason ?? '官方 mcp-manager 不可用')
  if (snapshot.namespace === null) throw new OfficialError('bad-request', '找不到官方 mcp-manager 的 Settings 命名空间，无法写入')
  return { settings, snapshot, ns: snapshot.namespace }
}

function stringMap(value: unknown, label: string): Record<string, string> {
  if (value === undefined) return {}
  if (!isRecord(value)) throw new OfficialError('bad-request', `${label} 必须是字符串键值对象`)
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') throw new OfficialError('bad-request', `${label}.${key} 必须是字符串`)
    out[key] = item
  }
  return out
}

/** 官方凭据服务（`@deepseek-ai/dsh-credentials-local` 提供）在本域用到的最小面。 */
export interface CredentialServiceFace {
  resolve(ref: string): Promise<{ readonly value: string } | undefined>
  describe(ref: string): Promise<{ readonly configured?: boolean; readonly source?: string; readonly writable?: boolean }>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

/** 面板保存时自动写入/更新/复用的凭据引用；只含引用名，不含值。 */
export interface CredentialChange {
  readonly ref: string
  readonly action: 'added' | 'updated' | 'reused'
}

export interface SaveServerResult {
  readonly revision: number | null
  readonly credentials: readonly CredentialChange[]
  /** 保存后实际写入的模板化定义（不含明文），供面板立即回填输入框。 */
  readonly fields: ServerDefInput
  readonly timing: TimingEntry
}

export interface RemoveServerResult {
  readonly revision: number | null
  readonly timing: TimingEntry
}

function credentialsOf(ctx: GetService): CredentialServiceFace | null {
  let raw: unknown
  try {
    raw = ctx.get('credentials')
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const face = raw as Record<string, unknown>
  for (const method of ['resolve', 'describe', 'set', 'unset']) {
    if (typeof face[method] !== 'function') return null
  }
  return raw as CredentialServiceFace
}

// 与 scripts/migrate-mcp-url-secrets.mjs 同口径：参数名按大小写/分隔符分词后匹配，避免误伤 monkey、author、design。
const SENSITIVE_WORDS = new Set([
  'token', 'apikey', 'key', 'secret', 'auth', 'password', 'passwd', 'pwd',
  'signature', 'sig', 'credential', 'credentials', 'authorization', 'oauth',
  'passphrase', 'accesskey', 'privatekey', 'secretkey', 'clientsecret', 'authtoken',
  'pass', 'cookie', 'bearer',
])
const SENSITIVE_WITH_NUMBER = /^(?:token|apikey|key|secret|auth|password|passwd|pwd|signature|sig|credential|accesskey|authtoken)\d+$/
const TEMPLATE_IN_TEXT = /\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g

function isSensitiveParamName(name: string): boolean {
  const tokens = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  return tokens.some((token) => SENSITIVE_WORDS.has(token) || SENSITIVE_WITH_NUMBER.test(token))
}

/**
 * 值本身是否像凭据：只对非敏感名称的 env/header/args 兜底，避免把 MODE=fast 这类普通值也存进凭据。
 * 规则面向常见 token/key 形态与长随机串；短小的普通值不会被误收。
 */
export function looksLikeSecretValue(raw: string): boolean {
  const value = raw.trim()
  if (value === '' || hasTemplate(value)) return false
  if (/^(?:Bearer|Basic|Token)\s+\S+$/i.test(value)) return true
  if (/^(?:sk|pk|rk|gh[pousr]_|github_pat_|glpat-|npm_|hf_|pypi-|pat_|xox[baprs]-|AKIA|AIza)[-_A-Za-z0-9]{8,}/.test(value)) return true
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return true
  if (/^[0-9a-fA-F]{24,}$/.test(value)) return true
  const compact = value.replace(/\s+/g, '')
  return compact.length >= 20 && /^[A-Za-z0-9_\-\.=+\/]+$/.test(compact) && /[A-Za-z]/.test(compact) && /\d/.test(compact)
}

function refPart(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '_')
}

function credentialTemplate(ref: string): string {
  return `\${credential:${ref}}`
}

function hasTemplate(value: string): boolean {
  return value.includes('${credential:')
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 已有配置里引用到的凭据名：重名冲突时，只有当前服务器已引用的基础名才允许原地更新（轮换）。 */
function templateRefsInConfig(config: unknown): Set<string> {
  const out = new Set<string>()
  if (!isRecord(config)) return out
  const collect = (value: unknown): void => {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(TEMPLATE_IN_TEXT)) {
      if (typeof match[1] === 'string') out.add(match[1])
    }
  }
  collect(config['url'])
  collect(config['command'])
  collect(config['cwd'])
  if (Array.isArray(config['args'])) config['args'].forEach(collect)
  if (isRecord(config['env'])) Object.values(config['env']).forEach(collect)
  if (isRecord(config['headers'])) Object.values(config['headers']).forEach(collect)
  return out
}

interface PlannedWrite {
  readonly ref: string
  readonly value: string
  readonly action: CredentialChange['action']
  readonly previous?: { readonly value: string; readonly source: string }
}

/**
 * 一次保存里的凭据规划：把明文值换成 `${credential:REF}`，并决定每个 ref 是新增、更新（轮换）还是复用。
 * 命名：`MCP_<SERVER>_<FIELD>_<KEY>`。基础名已被别的值占用时追加 `_2`、`_3`…。
 */
class CredentialPlanner {
  readonly planned = new Map<string, PlannedWrite>()

  constructor(
    readonly store: CredentialServiceFace,
    private readonly referenced: ReadonlySet<string>,
  ) {}

  async template(base: string, value: string): Promise<string> {
    let suffix = 0
    for (;;) {
      const candidate = suffix === 0 ? base : `${base}_${suffix + 1}`
      const already = this.planned.get(candidate)
      if (already !== undefined) {
        if (already.value === value) return credentialTemplate(candidate)
        suffix += 1
        continue
      }
      let current: { readonly value: string } | undefined
      try {
        current = await this.store.resolve(candidate)
      } catch (error) {
        throw new OfficialError('bad-request', `读取官方凭据存储失败：${errorText(error)}`)
      }
      if (current === undefined) {
        this.planned.set(candidate, { ref: candidate, value, action: 'added' })
        return credentialTemplate(candidate)
      }
      if (current.value === value) {
        this.planned.set(candidate, { ref: candidate, value, action: 'reused' })
        return credentialTemplate(candidate)
      }
      if (suffix === 0 && this.referenced.has(base)) {
        let source = ''
        try {
          source = String((await this.store.describe(candidate))?.source ?? '')
        } catch (error) {
          throw new OfficialError('bad-request', `读取官方凭据状态失败：${errorText(error)}`)
        }
        this.planned.set(candidate, {
          ref: candidate,
          value,
          action: 'updated',
          previous: { value: current.value, source },
        })
        return credentialTemplate(candidate)
      }
      suffix += 1
    }
  }

  changes(): CredentialChange[] {
    return [...this.planned.values()].map(({ ref, action }) => ({ ref, action }))
  }

  writes(): PlannedWrite[] {
    return [...this.planned.values()].filter((write) => write.action !== 'reused')
  }
}

function decodeComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '))
  } catch {
    return raw
  }
}

/** 路径段转换：敏感关键字的后一段、`token=...` 形式或看起来像密钥的段；原编码保留。 */
async function convertPathToTemplates(
  path: string,
  serverName: string,
  segment: 'URL_PATH' | 'CWD' | 'COMMAND',
  plannerOf: () => CredentialPlanner,
): Promise<string> {
  if (path === '' || hasTemplate(path)) return path
  const parts = path.split(/([\\/]+)/)
  let previousDecoded = ''
  for (let index = 0; index < parts.length; index += 2) {
    const raw = parts[index] ?? ''
    if (raw === '') {
      previousDecoded = ''
      continue
    }
    const decoded = decodeComponent(raw)
    let replaced = false
    const eq = raw.indexOf('=')
    if (eq > 0) {
      const rawName = raw.slice(0, eq)
      const rawValue = raw.slice(eq + 1)
      if (rawValue !== '' && !hasTemplate(rawValue) && isSensitiveParamName(decodeComponent(rawName))) {
        parts[index] = `${rawName}=${await plannerOf().template(`MCP_${refPart(serverName)}_${segment}_${index + 1}`, rawValue)}`
        replaced = true
      }
    }
    // URL 路径里敏感关键字后的段（如 /token/<值>）一律算凭据；文件系统路径只在段本身像密钥时转换，避免误伤 token/runner.exe 这类普通目录名。
    const keywordLed = segment === 'URL_PATH' && isSensitiveParamName(previousDecoded)
    if (!replaced && (keywordLed || looksLikeSecretValue(decoded))) {
      parts[index] = await plannerOf().template(`MCP_${refPart(serverName)}_${segment}_${index + 1}`, raw)
    }
    previousDecoded = decoded
  }
  return parts.join('')
}

/** 把 URL 的 userinfo、路径段、query 敏感参数明文改成凭据模板；保留原始编码、顺序与 fragment。 */
async function convertUrlToTemplates(url: string, serverName: string, plannerOf: () => CredentialPlanner): Promise<string> {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/?#]*)([\s\S]*)$/.exec(url)
  if (scheme === null) return url
  let authority = scheme[2] ?? ''
  const at = authority.lastIndexOf('@')
  if (at > 0) {
    const userinfo = authority.slice(0, at)
    if (!hasTemplate(userinfo)) {
      const colon = userinfo.indexOf(':')
      const user = colon < 0 ? userinfo : userinfo.slice(0, colon)
      const password = colon < 0 ? '' : userinfo.slice(colon + 1)
      const parts: string[] = []
      if (user !== '') parts.push(await plannerOf().template(`MCP_${refPart(serverName)}_URL_USERNAME`, user))
      else parts.push('')
      if (colon >= 0) {
        parts.push(password === '' ? '' : await plannerOf().template(`MCP_${refPart(serverName)}_URL_PASSWORD`, password))
      }
      authority = parts.join(':') + authority.slice(at)
    }
  }
  const rest = scheme[3] ?? ''
  const tailAt = rest.search(/[?#]/)
  const pathRaw = tailAt < 0 ? rest : rest.slice(0, tailAt)
  const tail = tailAt < 0 ? '' : rest.slice(tailAt)
  const path = pathRaw === '' ? '' : await convertPathToTemplates(pathRaw, serverName, 'URL_PATH', plannerOf)
  const out = scheme[1] + authority + path + tail
  const hashAt = out.indexOf('#')
  const main = hashAt >= 0 ? out.slice(0, hashAt) : out
  const fragment = hashAt >= 0 ? out.slice(hashAt) : ''
  const queryAt = main.indexOf('?')
  if (queryAt < 0) return out
  const pairs = main.slice(queryAt + 1).split('&')
  let changed = false
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index] ?? ''
    const eq = pair.indexOf('=')
    if (eq < 0) continue
    const rawName = pair.slice(0, eq)
    const rawValue = pair.slice(eq + 1)
    if (rawValue === '' || hasTemplate(rawValue)) continue
    const name = decodeComponent(rawName)
    if (!isSensitiveParamName(name) && !looksLikeSecretValue(decodeComponent(rawValue))) continue
    pairs[index] = `${rawName}=${await plannerOf().template(`MCP_${refPart(serverName)}_URL_${refPart(name)}`, rawValue)}`
    changed = true
  }
  return changed ? main.slice(0, queryAt + 1) + pairs.join('&') + fragment : out
}

/** env / headers：只转敏感名称（如 AUTHORIZATION、API_KEY）或值看起来像密钥的项，普通 MODE=fast 保持明文。 */
async function convertMapToTemplates(
  values: Readonly<Record<string, string>>,
  serverName: string,
  segment: 'ENV' | 'HEADER',
  label: string,
  plannerOf: () => CredentialPlanner,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === '' || hasTemplate(value) || (!isSensitiveParamName(key) && !looksLikeSecretValue(value))) {
      out[key] = value
      continue
    }
    const part = refPart(key)
    if (part === '') throw new OfficialError('bad-request', `${label} 名称为空`)
    out[key] = await plannerOf().template(`MCP_${refPart(serverName)}_${segment}_${part}`, value)
  }
  return out
}

/** stdio 参数里的 `--token=值`、`--token 值`、`KEY=值`、URL 参数与看起来像密钥的裸值。 */
async function convertArgsToTemplates(
  args: readonly string[],
  serverName: string,
  plannerOf: () => CredentialPlanner,
): Promise<string[]> {
  const out = [...args]
  let previousFlag: string | null = null
  for (let index = 0; index < out.length; index += 1) {
    const arg = out[index] ?? ''
    if (arg === '' || hasTemplate(arg)) {
      previousFlag = null
      continue
    }
    if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(arg)) {
      out[index] = await convertUrlToTemplates(arg, serverName, plannerOf)
      previousFlag = null
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 0) {
      const rawName = arg.slice(0, eq)
      const value = arg.slice(eq + 1)
      const name = rawName.replace(/^-+/, '')
      if (value !== '' && !hasTemplate(value) && (isSensitiveParamName(name) || looksLikeSecretValue(value))) {
        const part = refPart(name) === '' ? `ARG_${index + 1}` : refPart(name)
        out[index] = `${rawName}=${await plannerOf().template(`MCP_${refPart(serverName)}_ARG_${part}`, value)}`
      }
      previousFlag = null
      continue
    }
    if (/^--?[A-Za-z]/.test(arg)) {
      const name = arg.replace(/^-+/, '')
      previousFlag = isSensitiveParamName(name) ? name : null
      continue
    }
    if (previousFlag !== null) {
      out[index] = await plannerOf().template(`MCP_${refPart(serverName)}_ARG_${refPart(previousFlag)}`, arg)
      previousFlag = null
      continue
    }
    previousFlag = null
    if (looksLikeSecretValue(arg)) {
      out[index] = await plannerOf().template(`MCP_${refPart(serverName)}_ARG_${index + 1}`, arg)
    }
  }
  return out
}

/** 回滚本轮已写入的凭据；返回第一条错误文本，全部成功时返回 null。 */
async function rollbackCredentials(store: CredentialServiceFace, applied: readonly PlannedWrite[]): Promise<string | null> {
  let failure: string | null = null
  for (const write of [...applied].reverse()) {
    try {
      if (write.action === 'updated' && write.previous !== undefined && write.previous.source === 'file') {
        await store.set(write.ref, write.previous.value)
      } else {
        await store.unset(write.ref)
      }
    } catch (error) {
      if (failure === null) failure = errorText(error)
    }
  }
  return failure
}

type ManagedCredentials = Record<string, string[]>

function managedCredentialsPath(): string {
  return spacePackPath('state', 'mcp', 'managed-credentials.json')
}

/** 记录哪些 ref 是面板自动凭据改写生成的（按服务器归属）；只存名字，不存值。 */
async function readManagedCredentials(): Promise<ManagedCredentials> {
  try {
    const parsed: unknown = JSON.parse(await readFile(managedCredentialsPath(), 'utf8'))
    if (!isRecord(parsed) || !isRecord(parsed['servers'])) return {}
    const out: ManagedCredentials = {}
    for (const [server, refs] of Object.entries(parsed['servers'])) {
      if (!Array.isArray(refs)) continue
      const names = refs.filter((ref): ref is string => typeof ref === 'string' && ref !== '')
      if (names.length > 0) out[server] = [...new Set(names)]
    }
    return out
  } catch {
    return {}
  }
}

async function writeManagedCredentials(managed: ManagedCredentials): Promise<void> {
  const servers: ManagedCredentials = {}
  for (const server of Object.keys(managed).sort()) {
    const refs = [...new Set(managed[server] ?? [])].filter((ref) => ref !== '').sort()
    if (refs.length > 0) servers[server] = refs
  }
  await writeFileAtomic(managedCredentialsPath(), JSON.stringify({ version: 1, servers }, null, 2) + '\n', { mode: 0o600, dirMode: 0o700 })
}

function templateRefsInServers(servers: Readonly<Record<string, unknown>>): Set<string> {
  const out = new Set<string>()
  for (const config of Object.values(servers)) {
    for (const ref of templateRefsInConfig(config)) out.add(ref)
  }
  return out
}

/**
 * 清理不再被任何 MCP 服务器配置引用的受管凭据。
 * 只处理：之前由面板自动改写登记过的 ref，以及调用方显式认领的候选（删除时旧配置里符合本服务器自动命名的 ref）。
 * 仍被任意服务器配置引用的 ref 永不删除；unset 失败时保留登记，后续保存/删除再试。返回值是被回收的引用名。
 */
async function sweepManagedCredentials(
  ctx: GetService,
  store: CredentialServiceFace,
  claim?: { readonly serverName: string; readonly refs: readonly string[] },
  servers?: Readonly<Record<string, unknown>>,
): Promise<string[]> {
  const managed = await readManagedCredentials()
  let dirty = false
  if (claim !== undefined) {
    const owned = managed[claim.serverName] ?? []
    for (const ref of claim.refs) {
      if (!owned.includes(ref)) {
        owned.push(ref)
        dirty = true
      }
    }
    if (owned.length > 0) managed[claim.serverName] = owned
  }
  // 调用方通常刚完成 Settings 写入，直接传入写入后的有效 servers 映射，省掉一次昂贵的 settings.describe()。
  const referenced = templateRefsInServers(servers ?? readOfficial(ctx).settingsServers)
  const removed: string[] = []
  for (const server of [...Object.keys(managed)]) {
    const keep: string[] = []
    for (const ref of managed[server] ?? []) {
      if (referenced.has(ref)) {
        keep.push(ref)
        continue
      }
      try {
        await store.unset(ref)
        removed.push(ref)
        dirty = true
      } catch {
        keep.push(ref)
      }
    }
    if (keep.length === 0) {
      if (server in managed) {
        delete managed[server]
        dirty = true
      }
    } else {
      managed[server] = keep
    }
  }
  if (dirty) {
    try {
      await writeManagedCredentials(managed)
    } catch {
      // 登记写失败只影响后续回收，不影响本次已保存的配置。
    }
  }
  return removed
}

/** 校验并规范化面板提交的定义。 */
export function parseServerDefInput(raw: unknown): ServerDefInput {
  if (!isRecord(raw)) throw new OfficialError('bad-request', '缺少服务器定义 def')
  if (raw['transport'] === 'stdio') {
    const command = typeof raw['command'] === 'string' ? raw['command'].trim() : ''
    if (command === '') throw new OfficialError('bad-request', 'stdio 需要非空的 command')
    if (raw['args'] !== undefined && !Array.isArray(raw['args'])) throw new OfficialError('bad-request', 'args 必须是字符串数组')
    const args = strings(raw['args'])
    if (raw['cwd'] !== undefined && typeof raw['cwd'] !== 'string') throw new OfficialError('bad-request', 'cwd 必须是字符串')
    return { transport: 'stdio', command, args, env: stringMap(raw['env'], 'env'), cwd: raw['cwd'] ?? '' }
  }
  if (raw['transport'] === 'streamable-http') {
    const url = typeof raw['url'] === 'string' ? raw['url'].trim() : ''
    if (url === '') throw new OfficialError('bad-request', 'streamable-http 需要非空的 url')
    return { transport: 'streamable-http', url, headers: stringMap(raw['headers'], 'headers') }
  }
  throw new OfficialError('bad-request', 'transport 必须是 stdio 或 streamable-http')
}

function loadingInput(raw: unknown): ToolLoading | undefined {
  if (raw === undefined) return undefined
  if (raw === 'eager' || raw === 'on-demand') return raw
  throw new OfficialError('bad-request', 'toolLoading 必须是 eager 或 on-demand')
}

function serverNameOf(raw: unknown): string {
  if (typeof raw !== 'string' || !SERVER_NAME_PATTERN.test(raw)) {
    throw new OfficialError('bad-request', 'serverName 必须是 1-32 位字母、数字、下划线或短横线')
  }
  return raw
}

function revisionInput(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new OfficialError('bad-request', 'expectedRevision 必须是数字')
  return raw
}

/**
 * 新增或整体保存一台服务器；保留未展示的官方字段。
 * 表单里的明文 key/token 自动写入官方凭据存储并改写为 `${credential:REF}`；先写凭据、后写官方 Settings，后者失败则回滚凭据。
 */
export async function saveServer(ctx: GetService, input: Record<string, unknown>): Promise<SaveServerResult> {
  const startedAt = performance.now()
  let mark = startedAt
  const stages: Record<string, number> = {}
  const lap = (stage: string): void => {
    const now = performance.now()
    stages[stage] = roundMs(now - mark)
    mark = now
  }
  const name = serverNameOf(input['name'])
  const rawDef = parseServerDefInput(input['def'])
  const loading = loadingInput(input['toolLoading'])
  const officialEnabled = input['officialEnabled']
  if (officialEnabled !== undefined && typeof officialEnabled !== 'boolean') {
    throw new OfficialError('bad-request', 'officialEnabled 必须是布尔')
  }
  const expectedRevision = revisionInput(input['expectedRevision'])
  const { settings, snapshot, ns } = writable(ctx)
  const registered = snapshot.rows.find((row) => row.serverName === name && row.source === 'registered')
  if (registered !== undefined || (snapshot.rows.some((row) => row.serverName === name && row.source === 'retained'))) {
    throw new OfficialError('bad-request', `"${name}" 已由官方 manager 的注册条目占用，换一个名字`)
  }
  const existingRaw = Object.hasOwn(snapshot.settingsServers, name) ? snapshot.settingsServers[name] : undefined
  const base: Record<string, unknown> = isRecord(existingRaw) ? { ...existingRaw } : {}
  lap('precheck')
  let planner: CredentialPlanner | null = null
  const currentPlanner = (): CredentialPlanner | null => planner
  const plannerOf = (): CredentialPlanner => {
    if (planner !== null) return planner
    const store = credentialsOf(ctx)
    if (store === null) {
      throw new OfficialError(
        'bad-request',
        '官方凭据服务不可用（未挂载 credentials provider），无法把表单里的 key/token 自动写入凭据存储；请挂载 @deepseek-ai/dsh-credentials-local，或改用 ${credential:REF} 模板引用已有凭据',
      )
    }
    planner = new CredentialPlanner(store, templateRefsInConfig(existingRaw))
    return planner
  }
  const def: ServerDefInput = rawDef.transport === 'stdio'
    ? {
        transport: 'stdio',
        command: await convertPathToTemplates(rawDef.command, name, 'COMMAND', plannerOf),
        args: await convertArgsToTemplates(rawDef.args, name, plannerOf),
        env: await convertMapToTemplates(rawDef.env ?? {}, name, 'ENV', '环境变量', plannerOf),
        cwd: await convertPathToTemplates(rawDef.cwd ?? '', name, 'CWD', plannerOf),
      }
    : {
        transport: 'streamable-http',
        url: await convertUrlToTemplates(rawDef.url, name, plannerOf),
        headers: await convertMapToTemplates(rawDef.headers ?? {}, name, 'HEADER', '请求头', plannerOf),
      }
  lap('planCredentials')
  const next: Record<string, unknown> = { ...base, transport: def.transport }
  if (def.transport === 'stdio') {
    delete next['url']
    delete next['headers']
    next['command'] = def.command
    next['args'] = [...def.args]
    next['env'] = { ...(def.env ?? {}) }
    next['cwd'] = def.cwd ?? ''
  } else {
    delete next['command']
    delete next['args']
    delete next['env']
    delete next['cwd']
    next['url'] = def.url
    next['headers'] = { ...(def.headers ?? {}) }
  }
  if (loading !== undefined) next['toolLoading'] = loading
  if (officialEnabled !== undefined) next['enabled'] = officialEnabled
  else if (next['enabled'] === undefined) next['enabled'] = true
  const usedPlanner = currentPlanner()
  const writes = usedPlanner?.writes() ?? []
  const store = usedPlanner?.store
  const applied: PlannedWrite[] = []
  if (writes.length > 0 && store !== undefined) {
    try {
      for (const write of writes) {
        await store.set(write.ref, write.value)
        applied.push(write)
      }
    } catch (error) {
      const failure = await rollbackCredentials(store, applied)
      throw new OfficialError(
        'bad-request',
        `写入官方凭据存储失败：${errorText(error)}${failure === null ? '；已回滚本次写入' : `；回滚失败：${failure}`}`,
      )
    }
  }
  lap('writeCredentials')
  try {
    await settings.mutate(ns, [{ op: 'set', path: ['servers', name], value: next }], expectedRevision)
  } catch (error) {
    const failure = store === undefined ? null : await rollbackCredentials(store, applied)
    const wrapped = writeError(error)
    if (failure !== null) throw new OfficialError('bad-request', `${wrapped.message}；凭据回滚失败，请检查 .credentials.yaml：${failure}`)
    throw wrapped
  }
  lap('writeSettings')
  const updatedServers: Record<string, unknown> = { ...snapshot.settingsServers, [name]: next }
  const cleanupStore = store ?? credentialsOf(ctx)
  const cleanupTask = cleanupStore === null ? Promise.resolve() : (async () => {
    const ownedNow = writes.map((write) => write.ref)
    try {
      await sweepManagedCredentials(
        ctx,
        cleanupStore,
        ownedNow.length > 0 ? { serverName: name, refs: ownedNow } : undefined,
        updatedServers,
      )
    } catch {
      // 凭据回收是清理动作，失败不回滚已经成功的保存。
    }
  })()
  await cleanupTask
  lap('cleanupCredentials')
  const revision = readOfficial(ctx).revision
  lap('readBack')
  const timing = recordMcpTiming(ctx, { op: 'save-server', server: name, ok: true, totalMs: roundMs(performance.now() - startedAt), stages })
  return { revision, credentials: usedPlanner?.changes() ?? [], fields: def, timing }
}

/** 只改官方全局启用意图或加载方式。 */
export async function patchServer(ctx: GetService, input: Record<string, unknown>): Promise<number | null> {
  const name = serverNameOf(input['name'])
  const patch = input['patch']
  if (!isRecord(patch)) throw new OfficialError('bad-request', '缺少 patch 对象')
  for (const key of Object.keys(patch)) {
    if (key !== 'officialEnabled' && key !== 'toolLoading') {
      throw new OfficialError('bad-request', `patch.${key} 不支持；只可改 officialEnabled 或 toolLoading`)
    }
  }
  const officialEnabled = patch['officialEnabled']
  if (officialEnabled !== undefined && typeof officialEnabled !== 'boolean') {
    throw new OfficialError('bad-request', 'patch.officialEnabled 必须是布尔')
  }
  const loading = loadingInput(patch['toolLoading'])
  if (officialEnabled === undefined && loading === undefined) throw new OfficialError('bad-request', 'patch 为空')
  const expectedRevision = revisionInput(input['expectedRevision'])
  const { settings, snapshot, ns } = writable(ctx)
  const existingRaw = Object.hasOwn(snapshot.settingsServers, name) ? snapshot.settingsServers[name] : undefined
  if (!isRecord(existingRaw) || !snapshot.rows.some((row) => row.serverName === name && row.editable)) {
    throw new OfficialError('bad-request', `"${name}" 不是可在官方 Settings 中编辑的服务器`)
  }
  const next: Record<string, unknown> = { ...existingRaw }
  if (officialEnabled !== undefined) next['enabled'] = officialEnabled
  if (loading !== undefined) next['toolLoading'] = loading
  try {
    await settings.mutate(ns, [{ op: 'set', path: ['servers', name], value: next }], expectedRevision)
  } catch (error) {
    throw writeError(error)
  }
  return readOfficial(ctx).revision
}

/** 删除用户层覆盖；继承来的条目只能全局停用。 */
export async function removeServer(ctx: GetService, input: Record<string, unknown>): Promise<RemoveServerResult> {
  const startedAt = performance.now()
  let mark = startedAt
  const stages: Record<string, number> = {}
  const lap = (stage: string): void => {
    const now = performance.now()
    stages[stage] = roundMs(now - mark)
    mark = now
  }
  const name = serverNameOf(input['name'])
  const expectedRevision = revisionInput(input['expectedRevision'])
  const { settings, snapshot, ns } = writable(ctx)
  if (!Object.hasOwn(snapshot.settingsServers, name) || !snapshot.rows.some((row) => row.serverName === name && row.editable)) {
    throw new OfficialError('bad-request', `官方 Settings 里没有名为 "${name}" 的服务器`)
  }
  if (!snapshot.userOwned.has(name)) {
    throw new OfficialError('bad-request', `"${name}" 继承自组合的下层配置，不能删除；可把官方全局开关关掉`)
  }
  lap('precheck')
  try {
    await settings.mutate(ns, [{ op: 'unset', path: ['servers', name] }], expectedRevision)
  } catch (error) {
    throw writeError(error)
  }
  lap('writeSettings')
  // 删除成功后回收该服务器的自动凭据：受管登记过的，以及旧配置里符合本服务器自动命名（MCP_<SERVER>_…）的 ref；
  // 仍被其它服务器配置引用的不删。清理失败不影响删除结果。
  const store = credentialsOf(ctx)
  const remainingServers: Record<string, unknown> = { ...snapshot.settingsServers }
  delete remainingServers[name]
  const cleanupTask = store === null ? Promise.resolve() : (async () => {
    try {
      const legacy = [...templateRefsInConfig(snapshot.settingsServers[name])].filter((ref) => ref.startsWith(`MCP_${refPart(name)}_`))
      await sweepManagedCredentials(ctx, store, legacy.length > 0 ? { serverName: name, refs: legacy } : undefined, remainingServers)
    } catch {
      // 留作孤儿凭据，后续保存/删除时再清理。
    }
  })()
  await cleanupTask
  lap('cleanupCredentials')
  const revision = readOfficial(ctx).revision
  lap('readBack')
  const timing = recordMcpTiming(ctx, { op: 'remove-server', server: name, ok: true, totalMs: roundMs(performance.now() - startedAt), stages })
  return { revision, timing }
}

/** 让官方 manager 重启一台服务器。 */
export async function restartServer(ctx: GetService, input: Record<string, unknown>): Promise<void> {
  const name = serverNameOf(input['name'])
  const manager = managerOf(ctx)
  if (manager === null) throw new OfficialError('bad-request', '官方 mcp-manager 不可用')
  if (typeof manager.restart !== 'function') throw new OfficialError('bad-request', '当前官方 mcp-manager 不支持 restart')
  try {
    await manager.restart(name)
  } catch (error) {
    throw new OfficialError('bad-request', String(error instanceof Error ? error.message : error))
  }
}

/** Settings / manager 拒绝写入时：冲突与校验都归为可读的 bad-request。 */
function writeError(error: unknown): OfficialError {
  const message = error instanceof Error ? error.message : String(error)
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : ''
  if (code === 'SETTINGS_CONFLICT' || /changed since it was read|No configurable plugin entry|not volatile|Config /.test(message)) {
    return new OfficialError('bad-request', message)
  }
  return new OfficialError('bad-request', `官方 mcp-manager 配置写入失败：${message}`)
}
