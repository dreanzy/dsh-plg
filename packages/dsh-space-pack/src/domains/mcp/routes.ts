import type { Envelope, ErrorCode } from '../../core/index.js'
import { performance } from 'node:perf_hooks'
import {
  packViews as corePackViews,
  resolveSession,
  staleKeysOf,
  type Rank,
  type RouteContext,
  type SessionResolution,
} from '../../core/index.js'
import { effective, type EffectiveDiff } from './effective.js'
import { OfficialError, patchServer, readOfficial, recordMcpTiming, removeServer, restartServer, saveServer, type CredentialChange, type GetService, type ServerDefInput, type TimingEntry } from './official.js'
import { defaultPackOf, rowEntryOf } from './policy.js'
import { applyCommands, groupsPath, loadState, packsPath, previewCommands, workspacesPath, type PolicyState } from './store.js'
import {
  DEFAULT_PACK_ID,
  DEFAULT_PACK_NAME,
  type Bindings,
  type GroupRegistry,
  type McpPack,
  type McpRow,
  type PackBook,
  type ResolvedRow,
  type RowPolicy,
  type SettingsTab,
  type UiState,
} from './types.js'

export type { Envelope, ErrorCode, RouteContext }

/** 面板读视图不需要外部依赖；官方状态在每次求值时现读。 */
export type RouteDeps = Record<string, never>

/** 一个 pack 的面板投影。 */
export interface PackView {
  readonly id: string
  readonly name: string
  readonly groups: Readonly<Record<string, boolean>>
  readonly rows: Readonly<Record<string, RowPolicy>>
  readonly builtin: boolean
}

/** 面板用的一行：官方服务器视图 + 策略求值结论 + 两个 pack 里的原始条目。 */
export interface RowView extends McpRow, ResolvedRow {
  readonly packEntry: RowPolicy | null
  readonly defaultEntry: RowPolicy | null
}

export interface StaleKey {
  readonly key: string
  readonly kind: 'item' | 'group' | 'assignment'
  readonly packs: readonly string[]
}

/** 官方服务在本轮的可用性，面板据此显示不可用提示。 */
export interface AvailabilityView {
  readonly ok: boolean
  readonly reason: string | null
  readonly manager: boolean
  readonly settings: boolean
  readonly namespace: string | null
}

export interface RowsView {
  readonly rows: readonly RowView[]
  readonly stale: readonly StaleKey[]
  /** 官方 manager 清单是否可用。false 时面板只提示不可用。 */
  readonly complete: boolean
  readonly warnings: readonly string[]
  readonly cwd: string | null
  readonly live: boolean
  readonly binding: string | null
  readonly packId: string
  readonly packName: string
  readonly packs: readonly PackView[]
  readonly ui: UiState
  readonly groups: GroupRegistry
  readonly bindings: Bindings
  readonly diff: readonly EffectiveDiff[]
  readonly groupRanks: Readonly<Record<string, Rank>>
  readonly paths: {
    readonly packs: string
    readonly groups: string
    readonly workspaces: string
  }
  readonly availability: AvailabilityView
  /** 官方 Settings 命名空间当前修订号；没有时可空。 */
  readonly revision: number | null
}

function readString(source: Record<string, unknown> | null, key: string): string | null {
  const value = source?.[key]
  return typeof value === 'string' && value !== '' ? value : null
}

function packViews(book: PackBook): PackView[] {
  const views = corePackViews<McpPack>(
    book.packs,
    { defaultPackId: DEFAULT_PACK_ID, defaultPackName: DEFAULT_PACK_NAME },
    (row) => row.name,
  )
  return views.map((view) => ({
    id: view.id,
    name: view.name,
    groups: view.row.groups,
    rows: view.row.rows,
    builtin: view.builtin,
  }))
}

async function buildView(
  ctx: RouteContext,
  cwd: string | null,
  live: boolean,
  policyOverride?: PolicyState,
): Promise<Envelope<RowsView>> {
  const official = readOfficial(ctx as unknown as GetService)
  const loaded = policyOverride ?? (await loadState(cwd))
  const state = loaded
  const defaultPack: McpPack = defaultPackOf(state.packs)
  const evaluated = effective({ policy: state, rows: official.rows, complete: official.available })
  const rows: RowView[] = []
  for (const [index, row] of official.rows.entries()) {
    const resolved = evaluated.rows[index]
    if (resolved === undefined) continue
    rows.push({
      ...row,
      ...resolved,
      packEntry: rowEntryOf(state.pack, row.rowKey),
      defaultEntry: rowEntryOf(defaultPack, row.rowKey),
    })
  }
  const known = new Set(official.rows.map((row) => row.rowKey))
  const rowPacks = new Map<string, string[]>()
  const groupPacks = new Map<string, string[]>()
  for (const [packId, pack] of Object.entries(state.packs.packs)) {
    for (const rowKey of Object.keys(pack.rows)) {
      const list = rowPacks.get(rowKey)
      if (list === undefined) rowPacks.set(rowKey, [packId])
      else list.push(packId)
    }
    for (const groupId of Object.keys(pack.groups)) {
      const list = groupPacks.get(groupId)
      if (list === undefined) groupPacks.set(groupId, [packId])
      else list.push(packId)
    }
  }
  const stale: StaleKey[] = []
  for (const rowKey of staleKeysOf(rowPacks.keys(), known)) {
    stale.push({ key: rowKey, kind: 'item', packs: rowPacks.get(rowKey) ?? [] })
  }
  for (const rowKey of staleKeysOf(Object.keys(state.groups.assignments), known)) {
    stale.push({ key: rowKey, kind: 'assignment', packs: [] })
  }
  const groupIds = new Set(state.groups.groups.map((group) => group.id))
  for (const groupId of staleKeysOf(groupPacks.keys(), groupIds)) {
    stale.push({ key: groupId, kind: 'group', packs: groupPacks.get(groupId) ?? [] })
  }
  stale.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))

  return {
    ok: true,
    value: {
      rows,
      complete: official.available,
      warnings: [...new Set([...state.warnings, ...official.warnings])],
      stale,
      cwd,
      live,
      binding: state.binding,
      packId: state.packId,
      packName: state.pack?.name ?? defaultPack.name,
      packs: packViews(state.packs),
      ui: state.ui,
      groups: state.groups,
      bindings: state.bindings,
      diff: evaluated.diff,
      groupRanks: evaluated.groupRanks,
      paths: { packs: packsPath(), groups: groupsPath(), workspaces: workspacesPath() },
      availability: {
        ok: official.available,
        reason: official.reason,
        manager: official.managerAvailable,
        settings: official.settingsAvailable,
        namespace: official.namespace,
      },
      revision: official.revision,
    },
  }
}

/** 全局视图：只按 default 求值，不需要会话。 */
export async function handleGlobal(ctx: RouteContext, _deps: RouteDeps = {}, policy?: PolicyState): Promise<Envelope<RowsView>> {
  try {
    return await buildView(ctx, null, false, policy)
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: `读取全局策略失败：${String(error)}` } }
  }
}

/** 工作区视图：按 `{ sessionId }` 解析 cwd 后，用该目录绑定的 pack 求值。 */
export async function handleWorkspace(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  _deps?: RouteDeps,
): Promise<Envelope<RowsView>> {
  const sessionId = body === null ? null : readString(body, 'sessionId')
  if (sessionId === null) return { ok: false, error: { code: 'bad-request', message: '缺少 sessionId' } }
  const session = await resolveSession(ctx, sessionId)
  if (session === null) return { ok: false, error: { code: 'unknown-session', message: `无法解析会话：${sessionId}` } }
  try {
    return await buildView(ctx, session.cwd, session.live)
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: `读取策略失败：${String(error)}` } }
  }
}

import { parseCommands } from './ops.js'
export { parseCommands }

/** 最近一次 `/apply` 实际收到的命令。诊断用。 */
let lastApplied: readonly unknown[] = []
export function lastAppliedCommands(): readonly unknown[] {
  return lastApplied
}

export interface ApplyHooks {
  readonly afterWrite?: () => Promise<void>
}

/**
 * `POST api/mcp-pack/apply`：`{ sessionId?, commands, dryRun? }`。
 * `dryRun: true` 只在内存里应用并返回同样的视图，不写盘、不触发重算。
 */
export async function handleApply(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  hooks: ApplyHooks,
): Promise<Envelope<RowsView>> {
  const parsed = parseCommands(body?.['commands'])
  if (!parsed.ok) return { ok: false, error: { code: 'bad-request', message: parsed.message } }
  const dryRun = body?.['dryRun'] === true
  if (!dryRun) lastApplied = parsed.commands
  const sessionId = body === null ? null : readString(body, 'sessionId')
  let session: SessionResolution | null = null
  if (sessionId !== null) {
    session = await resolveSession(ctx, sessionId)
    if (session === null) return { ok: false, error: { code: 'unknown-session', message: `无法解析会话：${sessionId}` } }
  }
  const applied = dryRun
    ? await previewCommands(session?.cwd ?? null, parsed.commands)
    : await applyCommands(session?.cwd ?? null, parsed.commands)
  if (!dryRun && hooks.afterWrite !== undefined) {
    try {
      await hooks.afterWrite()
    } catch (error) {
      ctx.logger.warn(`dsh-mcp-pack: 写入后刷新失败：${String(error)}`)
    }
  }
  try {
    const view = await buildView(ctx, session?.cwd ?? null, session?.live ?? false, dryRun ? applied : undefined)
    if (!view.ok) return view
    return { ok: true, value: { ...view.value, warnings: [...new Set([...applied.warnings, ...view.value.warnings])] } }
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: `读取策略失败：${String(error)}` } }
  }
}

/** 官方服务器定义的写操作结果。 */
export interface ServersWriteView {
  readonly revision: number | null
  /** `save` 时表单明文凭据自动写入/更新/复用的引用名。 */
  readonly credentials?: readonly CredentialChange[]
  /** `save` 后实际保存的模板化定义（不含明文），供面板回填输入框。 */
  readonly fields?: ServerDefInput
  /** 本次操作的分阶段耗时：handler 是官方定义处理，route 含 afterWrite（重算/诊断刷新）。 */
  readonly timing?: { readonly handler?: TimingEntry; readonly route: TimingEntry }
}

/**
 * `POST api/mcp-pack/servers`：官方 mcp-manager 配置的增删改、全局开关与重启。
 * 定义写入走官方 Settings（带修订冲突检查）；策略开关仍走 `/apply`。
 */
export async function handleServers(
  ctx: RouteContext,
  body: Record<string, unknown> | null,
  hooks: { readonly afterWrite?: () => Promise<void> } = {},
): Promise<Envelope<ServersWriteView>> {
  const op = body === null ? null : readString(body, 'op')
  if (op !== 'save' && op !== 'patch' && op !== 'remove' && op !== 'restart') {
    return { ok: false, error: { code: 'bad-request', message: `不认识的 op：${String(op)}` } }
  }
  const routeStartedAt = performance.now()
  const raw = (body ?? {}) as Record<string, unknown>
  const serverName = typeof raw['name'] === 'string' ? raw['name'] : undefined
  try {
    let revision: number | null = null
    let credentials: readonly CredentialChange[] | undefined
    let fields: ServerDefInput | undefined
    let handlerTiming: TimingEntry | undefined
    if (op === 'save') {
      const saved = await saveServer(ctx as unknown as GetService, raw)
      revision = saved.revision
      credentials = saved.credentials
      fields = saved.fields
      handlerTiming = saved.timing
    } else if (op === 'patch') revision = await patchServer(ctx as unknown as GetService, raw)
    else if (op === 'remove') {
      const removed = await removeServer(ctx as unknown as GetService, raw)
      revision = removed.revision
      handlerTiming = removed.timing
    }
    else await restartServer(ctx as unknown as GetService, raw)
    const handlerDone = performance.now()
    if (hooks.afterWrite !== undefined) {
      try {
        await hooks.afterWrite()
      } catch (error) {
        ctx.logger.warn(`dsh-mcp-pack: 官方定义写入后刷新失败：${String(error)}`)
      }
    }
    const routeDone = performance.now()
    const routeTiming = recordMcpTiming(ctx as unknown as GetService, {
      op: 'servers-route',
      action: op,
      ...(serverName === undefined ? {} : { server: serverName }),
      ok: true,
      totalMs: Math.round((routeDone - routeStartedAt) * 100) / 100,
      stages: {
        handlerMs: Math.round((handlerDone - routeStartedAt) * 100) / 100,
        afterWriteMs: Math.round((routeDone - handlerDone) * 100) / 100,
      },
    })
    const timing = { ...(handlerTiming === undefined ? {} : { handler: handlerTiming }), route: routeTiming }
    return {
      ok: true,
      value: credentials === undefined ? { revision, timing } : { revision, credentials, fields, timing },
    }
  } catch (error) {
    recordMcpTiming(ctx as unknown as GetService, {
      op: 'servers-route',
      action: op,
      ...(serverName === undefined ? {} : { server: serverName }),
      ok: false,
      totalMs: Math.round((performance.now() - routeStartedAt) * 100) / 100,
    })
    if (error instanceof OfficialError) {
      return { ok: false, error: { code: error.kind === 'bad-request' ? 'bad-request' : 'internal', message: error.message } }
    }
    return { ok: false, error: { code: 'internal', message: `官方服务器操作失败：${String(error)}` } }
  }
}
