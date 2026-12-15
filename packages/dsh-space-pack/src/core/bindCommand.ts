/**
 * 一条 `/sp`：按域把当前工作区绑到某张 pack。
 *
 * 四域各自的读写入口由 `BindDomain` 注入，core 只做解析、清单、`default` 解绑、
 * 写后复核与结果文本。取舍见 ADR-0025（取代 ADR-0022 的「一域一条命令」）。
 *
 * 刻意不认识各域条目形状（skill 的 items、mcp 的 rows、model 的 session/tiers）：
 * `view` 与 `apply` 由各域实现，core 只按字段用。
 */

import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { dirname } from 'node:path'
import { cwdFromAgent } from './cwd.js'
import { spacePackPath } from './paths.js'

/** 四个域的稳定 id，同时是命令的子命令名。 */
export type BindDomainId = 'mcp' | 'skill' | 'model' | 'plugin'

/**
 * 命令面诊断。
 *
 * TUI 的界面不显示插件命令的中间状态：handler 挂起时用户只看到「敲了没反应」，
 * 排查时无从下手。这里把每一步追加到 `$DSH_HOME/state/space-pack/logs/bind-command.log`——复现一次
 * 就有现场，不用让用户凭感觉描述。只在用户显式执行命令时写，不是热路径。
 */
function diagnose(message: string): void {
  try {
    const file = spacePackPath('state', 'logs', 'bind-command.log')
    mkdirSync(dirname(file), { recursive: true })
    try {
      if (statSync(file).size > 1_000_000) truncateSync(file, 0)
    } catch {
      // 文件还不存在：正常路径。
    }
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // 写不进去就算了，诊断不能影响命令本身。
  }
}

/** 内置 pack 的 id：绑到它等于解除绑定（与各包 `bind` op 的语义一致）。 */
const DEFAULT_PACK_ID = 'default'

/**
 * 清单里单个域最多列几项差异。
 *
 * 用户要「看得见差异项」而不是计数，但一个 pack 可能有十几项；列满会把一次输出
 * 撑成两屏，反而不如一眼扫完。超出部分折成「等 N 项」。
 */
const SUMMARY_LIMIT = 8

/** 一个候选 pack。 */
export interface BindChoice {
  readonly id: string
  readonly name: string
  readonly builtin: boolean
  /** 相对 `default` 的差异摘要（已按 `SUMMARY_LIMIT` 折叠）；空串表示与默认一致。 */
  readonly summary: string
}

/** 一次读取给出的绑定视图。各域自己拼，core 只按字段用。 */
export interface BindView {
  /** 该 cwd 的原始绑定 id；未绑定为 `null`。可能悬空。 */
  readonly binding: string | null
  /** 生效的 pack id；未绑定或悬空时是 `default`。 */
  readonly packId: string
  readonly choices: readonly BindChoice[]
}

/** 各域 `apply` 的结论。写失败一律走 `warnings`，不抛。 */
export interface BindOutcome {
  readonly warnings: readonly string[]
}

/** 一个域交给命令面的读写入口。 */
export interface BindDomain {
  readonly id: BindDomainId
  /** 成功后补一句（model 的「只对新会话生效」）。 */
  readonly note?: string
  readonly view: (cwd: string) => Promise<BindView>
  /** 写盘 + 各域自己的写后动作。失败不抛，只记 `warnings`。 */
  readonly apply: (cwd: string, packId: string | null) => Promise<BindOutcome>
}

/**
 * 补全树的活句柄。
 *
 * 命令面要能打到补全缓存（写完立刻可见），而树在 `apply` 的同步激活期注册、命令在
 * `commands` 注入之后注册——两者只通过这个句柄相遇。Web / headless 上树注册不上，
 * 句柄为 `null`，命令侧的调用因此天然 no-op（ADR-0031）。
 */
export interface CommandTreesHandle {
  /** 退订事件并注销树。 */
  readonly dispose: () => void
  /** 把「当前工作区」校准到 cwd：切会话后、或任何一次 `/sp` 执行时调用。 */
  readonly calibrate: (cwd: string) => void
  /** 绑定成功后，把写后回读的视图同步写进缓存。 */
  readonly patch: (cwd: string, id: BindDomainId, view: BindView) => void
}

/** 句柄容器：树先注册、命令后注册，命令拿到的必须是容器而不是当时的快照。 */
export interface CommandTreesSlot {
  current: CommandTreesHandle | null
}

/** 一条命令的装配规格。 */
export interface SpaceCommandSpec {
  readonly ctx: unknown
  /** 命令名，小写、不含斜杠：`sp`。 */
  readonly command: string
  /** 进 `/` 菜单的一行说明。 */
  readonly description: string
  /** 输入框占位提示：`<域> [pack 名]`。 */
  readonly hint: string
  readonly domains: readonly BindDomain[]
  /** 域开关。命令常驻，可用性在执行时判（ADR-0025）。 */
  readonly enabled: (id: BindDomainId) => boolean
  /** 补全树句柄；装配层在树注册后填进这个容器。 */
  readonly trees: CommandTreesSlot
}

/** 命令结果。形状与 `dsh-commands` 的 `CommandResult` 相同。 */
export interface BindCommandResult {
  readonly kind: 'success' | 'error'
  readonly text: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * 取一个服务。`ctx.get` 对取不到的**已声明**服务会抛错，不是返回 `undefined`，
 * 所以这里必须包 try/catch。
 */
function serviceOf(ctx: unknown, name: string): Record<string, unknown> | null {
  const context = asRecord(ctx)
  const get = context?.['get']
  if (typeof get !== 'function') return null
  try {
    return asRecord((get as (key: string) => unknown).call(context, name))
  } catch {
    return null
  }
}

/** 取一个活跃 Agent，用来读「当前工作区」。 */
function activeAgentOf(ctx: unknown): unknown {
  const agents = serviceOf(ctx, 'agents')
  const list = agents?.['list']
  if (typeof list !== 'function') return undefined
  try {
    const out = (list as () => unknown).call(agents)
    return Array.isArray(out) ? out[0] : undefined
  } catch {
    return undefined
  }
}

/** 按会话 id 取活跃 Agent。取不到返回 `undefined`（事件可能早于注册）。 */
function agentById(ctx: unknown, sessionId: string): unknown {
  const agents = serviceOf(ctx, 'agents')
  const get = agents?.['get']
  if (typeof get !== 'function') return undefined
  try {
    return (get as (id: string) => unknown).call(agents, sessionId)
  } catch {
    return undefined
  }
}

function error(text: string): BindCommandResult {
  return { kind: 'error', text }
}

/** 把候选名压成一行：`关闭 alpha、beta、gamma 等 5 项`。 */
export function summarizeNames(label: string, names: readonly string[], limit = 8): string {
  if (names.length === 0) return ''
  const head = names.slice(0, limit).join('、')
  return names.length > limit ? `${label} ${head} 等 ${String(names.length)} 项` : `${label} ${head}`
}

function labelOf(choice: BindChoice): string {
  return choice.builtin ? DEFAULT_PACK_ID : choice.name
}

/** DST 补全的词法白名单；不在里面的字符不会出现在子项候选里。 */
const COMPLETION_TOKEN = /^[a-z0-9_.:@/-]+$/iu

/**
 * 补全里显示的名字：非法字符统一换成 `_`。
 *
 * DST 对子项候选跑 `isArgumentCompletionToken`（`/^[a-z0-9_.:@\/-]+$/iu`），不匹配
 * 的候选被它直接丢掉——`ut0|wc`、`agy+ds`、中文名都会消失。这里把非法字符换成
 * `_` 让名字先出现在候选里，命令解析再按别名兜底匹配回原名（见 `matchChoice`）。
 * 连续多个非法字符折叠成一个 `_`，避免 `a||b` 变成 `a__b` 这种噪音（虽然它合法）。
 */
export function completionName(label: string): string {
  return COMPLETION_TOKEN.test(label) ? label : label.replace(/[^a-z0-9_.:@/-]+/giu, '_')
}

/**
 * 清单顺序：当前、`default`、其余按名字。
 *
 * `default` 排第二而不是最后：它是「解绑」这一动作，用户常直接切回去，放在当前项旁边
 * 顺手；其余按名字（`localeCompare(…, 'zh')`）。
 */
function orderedChoices(view: BindView): BindChoice[] {
  const current = view.choices.filter((choice) => !choice.builtin && choice.id === view.packId)
  const builtin = view.choices.filter((choice) => choice.builtin)
  const rest = view.choices
    .filter((choice) => !choice.builtin && choice.id !== view.packId)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return [...current, ...builtin, ...rest]
}

/** 一行副标题：当前 / 默认标记 + 差异摘要。 */
function describeChoice(choice: BindChoice, view: BindView): string {
  const parts: string[] = []
  if (!choice.builtin && choice.id === view.packId) parts.push('当前')
  if (choice.builtin) parts.push('默认')
  if (choice.summary !== '') parts.push(choice.summary)
  return parts.join(' · ')
}

/**
 * 总览与补全里「当前」那一格。
 *
 * 未绑定与绑到 `default` 是同一件事（服务端把 bind default 当解绑），两者都显示成
 * 「默认」——原先未绑定显示「未绑定」，用户要先知道「未绑定 = 按默认跑」才能读懂，
 * 而同一个状态在 pack 清单里本来就标着「默认」。
 */
function currentLabel(view: BindView): string {
  const choice = view.choices.find((entry) => !entry.builtin && entry.id === view.packId)
  if (choice !== undefined) return choice.name
  return '默认'
}

/** 总览里当前 pack 的差异摘要。 */
function currentSummary(view: BindView): string {
  const choice = view.choices.find((entry) => !entry.builtin && entry.id === view.packId)
  return choice?.summary ?? ''
}

interface Invocation {
  readonly agent: unknown
  readonly rawInput: string
  readonly signal: AbortSignal | undefined
}

function invocationOf(raw: unknown): Invocation {
  const record = asRecord(raw)
  const signal = record?.['signal']
  return {
    agent: record?.['agent'],
    rawInput: typeof record?.['rawInput'] === 'string' ? record['rawInput'] : '',
    signal:
      typeof signal === 'object' && signal !== null && typeof (signal as { aborted?: unknown }).aborted === 'boolean'
        ? (signal as AbortSignal)
        : undefined,
  }
}

/** 按第一个空白切出域名；余下整串（可能含空格）作为 pack 名。 */
function parseInput(raw: string): { readonly domain: string; readonly rest: string } {
  const text = raw.trim()
  const at = text.search(/\s/u)
  if (at < 0) return { domain: text, rest: '' }
  return { domain: text.slice(0, at), rest: text.slice(at + 1).trim() }
}

/**
 * 注册 `/sp`。
 *
 * 宿主没有 `commands` 服务、或注册抛错时返回 `null`：那是「没有命令面」，不是故障，
 * 调用方只 warn（与 `connection` 的处理一致）。
 */
export function registerSpaceCommand(spec: SpaceCommandSpec): (() => void) | null {
  const commands = serviceOf(spec.ctx, 'commands')
  const register = commands?.['register']
  if (typeof register !== 'function') return null

  try {
    const dispose = (register as (definition: unknown) => unknown).call(commands, {
      name: spec.command,
      description: spec.description,
      input: { hint: spec.hint },
      handler: async (invocation: unknown) => run(spec, invocation),
    })
    diagnose(`register ${spec.command} ${typeof dispose === 'function' ? 'ok' : 'no-disposer'}`)
    return typeof dispose === 'function' ? (dispose as () => void) : null
  } catch (thrown) {
    diagnose(`register ${spec.command} failed: ${String(thrown)}`)
    return null
  }
}

async function run(spec: SpaceCommandSpec, raw: unknown): Promise<BindCommandResult> {
  const invocation = invocationOf(raw)
  diagnose(`enter ${spec.command} input=${JSON.stringify(invocation.rawInput)}`)
  try {
    const result = await handle(spec, invocation)
    diagnose(`settle ${spec.command} ${result.kind}: ${result.text.slice(0, 160)}`)
    return result
  } catch (thrown) {
    diagnose(`throw ${spec.command}: ${String(thrown)}`)
    return error(`Space Pack 命令失败，未改动：${String(thrown)}`)
  }
}

async function handle(spec: SpaceCommandSpec, invocation: Invocation): Promise<BindCommandResult> {
  // 工作区一律取 header.cwd：绑定键、面板 chip 与模型侧求值读的都是它。
  const cwd = cwdFromAgent(invocation.agent)
  if (cwd === null) return error('读不到会话所属工作区，Space Pack 绑定未改动')
  // 任何一次执行都校准补全树：DST 的 `children` 收不到会话，命令的 agent 是唯一
  // 准确的工作区信号（ADR-0031）。Web 上没有树，这里是 no-op。
  spec.trees?.current?.calibrate(cwd)

  const raw = invocation.rawInput.trim()
  if (raw === '') return overview(spec, cwd)

  const { domain, rest } = parseInput(raw)
  const target = spec.domains.find((entry) => entry.id === domain)
  if (target === undefined) {
    return error(`没有名为 \`${domain}\` 的域；可用：${spec.domains.map((entry) => entry.id).join('、')}`)
  }
  if (!spec.enabled(target.id)) {
    return error(`${target.id} 域已关闭，未改动；在「设置 → Space Pack」开启该域后再试`)
  }

  let view: BindView
  try {
    view = await target.view(cwd)
  } catch (thrown) {
    return error(`读取 ${target.id} 名册失败，未改动：${String(thrown)}`)
  }

  if (rest === '') return listDomain(spec, cwd, target, view)
  return bind(spec, cwd, target, view, rest)
}

/** 无参：四域现状。 */
async function overview(spec: SpaceCommandSpec, cwd: string): Promise<BindCommandResult> {
  const rows = await Promise.all(
    spec.domains.map(async (domain) => {
      if (!spec.enabled(domain.id)) return { id: domain.id, state: 'closed' as const }
      try {
        return { id: domain.id, state: 'ok' as const, view: await domain.view(cwd) }
      } catch {
        return { id: domain.id, state: 'failed' as const }
      }
    }),
  )
  const lines = rows.map((row) => {
    if (row.state === 'closed') return `  ${row.id.padEnd(7)}域已关闭`
    if (row.state === 'failed') return `  ${row.id.padEnd(7)}读取失败`
    const summary = currentSummary(row.view)
    const head = `  ${row.id.padEnd(7)}${currentLabel(row.view)}`
    return summary === '' ? head : `${head}  ${summary}`
  })
  return {
    kind: 'success',
    text: [
      `工作区：${cwd}`,
      ...lines,
      '',
      `用 /${spec.command} <域> <pack 名> 绑定，/${spec.command} <域> default 解绑。`,
    ].join('\n'),
  }
}

/** 带域名不带走 pack：列该域清单。 */
function listDomain(
  spec: SpaceCommandSpec,
  cwd: string,
  domain: BindDomain,
  view: BindView,
): BindCommandResult {
  const ordered = orderedChoices(view)
  const lines = ordered.map((choice, index) => {
    const note = describeChoice(choice, view)
    return `${String(index + 1)}. ${labelOf(choice)}${note === '' ? '' : `（${note}）`}`
  })
  return {
    kind: 'success',
    text: [
      `${cwd} 的 ${domain.id} pack：`,
      ...lines,
      `用 /${spec.command} ${domain.id} <名字> 绑定，/${spec.command} ${domain.id} default 解绑。`,
    ].join('\n'),
  }
}

/**
 * 按用户敲的名字找 pack：id → 原名 → 补全别名。
 *
 * 三步的顺序是语义的一部分：原名永远优先，`a-b` 存在时不会被 `a|b` 的别名抢走；
 * 别名只服务补全点选插入的那一版名字。
 */
function matchChoice(
  view: BindView,
  typed: string,
): { readonly choice?: BindChoice; readonly ambiguous?: readonly BindChoice[] } {
  const byId = view.choices.filter((choice) => choice.id === typed)
  if (byId.length === 1) return { choice: byId[0] as BindChoice }
  if (byId.length > 1) return { ambiguous: byId }

  const byName = view.choices.filter((choice) => choice.name === typed)
  if (byName.length === 1) return { choice: byName[0] as BindChoice }
  if (byName.length > 1) return { ambiguous: byName }

  // 别名只认「本身就是合法补全词」的输入：否则一个中文 pack 名的别名 `_` 会被任意
  // 含中文的输入撞上，把「没有这个名字」变成莫名其妙的歧义报错。
  if (!COMPLETION_TOKEN.test(typed)) return {}
  const alias = completionName(typed).toLowerCase()
  const byAlias = view.choices.filter((choice) => completionName(labelOf(choice)).toLowerCase() === alias)
  if (byAlias.length === 1) return { choice: byAlias[0] as BindChoice }
  if (byAlias.length > 1) return { ambiguous: byAlias }
  return {}
}

/** 按用户敲的名字绑定。 */
async function bind(
  spec: SpaceCommandSpec,
  cwd: string,
  domain: BindDomain,
  view: BindView,
  typed: string,
): Promise<BindCommandResult> {
  if (typed === DEFAULT_PACK_ID) return bindTo(spec, domain, cwd, null, DEFAULT_PACK_ID)

  const matched = matchChoice(view, typed)
  if (matched.ambiguous !== undefined) {
    const ids = matched.ambiguous.map((choice) => choice.id).join(', ')
    return error(`有多个 ${domain.id} pack 匹配 \`${typed}\`（${ids}），请改用 id 指定`)
  }
  if (matched.choice === undefined) {
    return error(`没有名为 \`${typed}\` 的 ${domain.id} pack；用 /${spec.command} ${domain.id} 看清单`)
  }
  const choice = matched.choice
  return bindTo(spec, domain, cwd, choice.builtin ? null : choice.id, labelOf(choice))
}

/**
 * 写盘并复核。
 *
 * 复核是必须的：各包的 `applyCommands` **永不抛**，写失败只进 warnings，不回读就分不清
 * 「写成了」与「写失败了但命令返回成功」。判据是绑定表里那一格真的等于期望值。
 */
async function bindTo(
  spec: SpaceCommandSpec,
  domain: BindDomain,
  cwd: string,
  packId: string | null,
  display: string,
): Promise<BindCommandResult> {
  let outcome: BindOutcome
  try {
    outcome = await domain.apply(cwd, packId)
  } catch (thrown) {
    return error(`${domain.id} 绑定未写入：${String(thrown)}`)
  }

  let after: BindView | null = null
  try {
    after = await domain.view(cwd)
  } catch {
    // 回读失败不影响「写成功没有」这个结论的依据——但也就无从复核，按失败处理。
    after = null
  }
  if (after === null || after.binding !== packId) {
    const reason = outcome.warnings[0] ?? '写入后回读不一致'
    return error(`${domain.id} 绑定未写入：${reason}`)
  }

  // 写后回读的视图就是要显示的东西：直接塞进补全缓存，不必等 TTL 重读（ADR-0031）。
  spec.trees?.current?.patch(cwd, domain.id, after)

  const head =
    packId === null
      ? `已解除 ${cwd} 的 ${domain.id} 绑定，改按默认求值`
      : `已把 ${cwd} 绑定到 ${display}（${domain.id}）`
  return {
    kind: 'success',
    text: domain.note === undefined ? head : `${head}\n${domain.note}`,
  }
}

/**
 * 一个补全节点。形状与 DST 的 `CommandCompletionNode` 一致：DST 只读 name 与
 * description，其余字段它自己会补。刻意不 import 那个类型——它是第三方接口
 * （见 docs/dsh-api-watch.md 的 command-trees 条目）。
 */
interface CompletionNode {
  readonly name: string
  readonly description: string
}

/**
 * 给 DST 注册 `/` 菜单的子命令树：域 → pack 名。
 *
 * 探测不到 `tuiCommandTrees`（Web、headless、旧版 TUI）时返回 `null`，命令照常可用，
 * 只是没有补全。DST 的 `children` 是同步的，读盘来不及，所以这里维护一份异步缓存；
 * **缓存什么时候更新**是这棵树的核心（ADR-0031）：
 *
 * 1. 绑定成功后命令面调 `patch` 同步写入——用户切完 pack 立刻可见；
 * 2. 切会话后 `tui/session-switched` 校准工作区并重读（`agents.list()` 是注册序，
 *    拿不到前台会话，必须靠这个事件）；
 * 3. 其余情况按 5 秒 TTL 惰性重读，只兜「外部改动」（设置页、手工改文件）。
 *
 * `children` 每个渲染帧都会被调（草稿以 `/` 开头时每次渲染都重算候选），所以它只
 * 读内存：不读盘、不写日志。
 */
export function registerCommandTrees(spec: SpaceCommandSpec): CommandTreesHandle | null {
  diagnose(`trees enter ${spec.command}`)
  const service = serviceOf(spec.ctx, 'tuiCommandTrees')
  const register = service?.['register']
  diagnose(`trees probe service=${service === null ? 'null' : typeof service} register=${typeof register}`)
  if (typeof register !== 'function') return null

  /** 域名 → 该域视图；`null` 表示还没读到。 */
  let cache: Map<BindDomainId, BindView> | null = null
  /** 缓存属于哪个工作区。换会话时它变，缓存随之作废。 */
  let cacheCwd: string | null = null
  /**
   * `cacheCwd` 是**信号**给的（命令 / 事件），还是冷启动时按 `list()[0]` 猜的。
   *
   * 猜来的主必须能被后来的事件推翻：重启恢复多个会话时 `list()[0]` 是最早创建的那个，
   * 不是前台。
   */
  let cwdConfirmed = false
  let refreshedAt = 0
  let refreshing = false
  let pending = false
  /**
   * 缓存的世代号：换工作区（`setCwd`）与显式打补丁（`patch`）都加一。
   *
   * `refresh` 要逐个 `await domain.view(cwd)`，期间可能换工作区。没有它时，那一轮
   * 回来仍然执行 `cache = next` —— **上一个工作区的数据被写进当前工作区的缓存**，
   * 补全里显示别人的 pack 名，直到下一次 TTL 重读（最长 5 秒）。
   * 两份快照都有同形的比对（`epochs.get(key) === epoch`），这里原先没有。
   */
  let cacheEpoch = 0

  /** 菜单每次检索都会调 `children`，缓存超过这个年龄才重读，避免连着敲键就扫盘。 */
  const CACHE_TTL_MS = 5_000

  /** 换工作区即作废缓存；同一工作区不动（数据还有效，重读只会让画面闪一下）。 */
  const setCwd = (cwd: string): void => {
    if (cacheCwd === cwd) return
    cacheCwd = cwd
    cache = null
    refreshedAt = 0
    // 在飞的那一轮属于旧工作区，回来时不许写回。
    cacheEpoch += 1
  }

  const refresh = async (): Promise<void> => {
    if (refreshing) {
      pending = true
      return
    }
    refreshing = true
    // 定下这一轮属于哪一代：任何 `setCwd` / `patch` 都会让它作废。
    const epoch = cacheEpoch
    try {
      // 命令校准过的工作区优先；没校准过（冷启动）才退回活跃 agent。
      const cwd = cacheCwd ?? cwdFromAgent(activeAgentOf(spec.ctx))
      diagnose(`trees refresh cwd=${String(cwd)}`)
      if (cwd === null) return
      // 一开始读就把归属定下来：并发到达的 agent 事件据此判断「缓存已有主」。
      cacheCwd = cwd
      const next = new Map<BindDomainId, BindView>()
      for (const domain of spec.domains) {
        if (!spec.enabled(domain.id)) continue
        try {
          next.set(domain.id, await domain.view(cwd))
        } catch {
          // 一个域读不到不影响其余域。
        }
      }
      // 读盘期间换过工作区、或缓存被显式打过补丁：这一份是旧的，不能写回。
      // `cacheCwd` 此时已经指向新工作区，所以也不能顺手回滚它。
      if (epoch !== cacheEpoch) return
      cache = next
      refreshedAt = Date.now()
    } catch {
      // 一次读失败不该让 `void refresh()` 变成未处理的 rejection。
    } finally {
      refreshing = false
      if (pending) {
        pending = false
        void refresh()
      }
    }
  }

  /**
   * 校准当前工作区。
   *
   * 同一工作区只让下一次检索重读一次：命令执行本身可能只是在看清单，不该打断画面。
   */
  const calibrate = (cwd: string): void => {
    cwdConfirmed = true
    if (cacheCwd === cwd && cache !== null) {
      refreshedAt = 0
      return
    }
    setCwd(cwd)
    void refresh()
  }

  /**
   * 绑定成功后写入刚回读的视图。
   *
   * 缓存还不是这个工作区的（多会话、冷启动）就只能重读：宁可这一帧旧，也不把别人的
   * 工作区数据塞进来。
   */
  const patch = (cwd: string, id: BindDomainId, view: BindView): void => {
    if (cacheCwd !== cwd || cache === null) {
      setCwd(cwd)
      void refresh()
      return
    }
    cache.set(id, view)
    // 视图是刚写盘并回读的，等于此刻刚读过：年龄归零，别让 TTL 立刻又判过期。
    refreshedAt = Date.now()
    // 在飞的那一轮读到的是写盘之前的数据，比这份旧：回来时不许覆盖。
    cacheEpoch += 1
  }

  /** 切会话（DST 的 `tui/session-switched`）：当前工作区跟着换。 */
  const sessionSwitched = (event: unknown): void => {
    const sessionId = asRecord(event)?.['sessionId']
    if (typeof sessionId !== 'string' || sessionId === '') return
    const cwd = cwdFromAgent(agentById(spec.ctx, sessionId))
    if (cwd !== null) calibrate(cwd)
  }

  /**
   * 会话出现（`agent/created`）：**只用于冷启动**。
   *
   * 启动顺序是「装配插件 → 恢复/创建会话」，`apply` 期与 `inject` 回调跑的时候
   * `agents.list()` 还是空的，缓存因此一直没主，用户重启后第一次敲 `/` 只能拿到空
   * 候选（要等下一次检索触发的后台重读）。这个事件是用户敲键之前唯一到达的信号。
   *
   * 只在主还没被信号确认时采用：子代理创建也会触发它，而它们的 cwd 可能不同；
   * 主一旦由命令或 `session-switched` 确认，就不再改。反过来，冷启动按 `list()[0]`
   * 猜出来的主不算确认——猜错的正是它。
   */
  const agentCreated = (event: unknown): void => {
    if (cwdConfirmed) return
    const cwd = cwdFromAgent(asRecord(event)?.['agent'])
    if (cwd !== null) calibrate(cwd)
  }

  const children = (path: readonly string[]): readonly CompletionNode[] => {
    // 每个渲染帧都会走到这里：缓存过期就顺手补一次，别在这里写日志或读盘。
    if (Date.now() - refreshedAt > CACHE_TTL_MS) void refresh()
    const snapshot = cache
    if (snapshot === null) return []
    if (path.length <= 1) {
      return spec.domains.map((domain) => {
        if (!spec.enabled(domain.id)) return { name: domain.id, description: '域已关闭' }
        const view = snapshot.get(domain.id)
        if (view === undefined) return { name: domain.id, description: `${domain.id} pack` }
        return { name: domain.id, description: `当前：${currentLabel(view)}` }
      })
    }
    // pack 名是叶子：DST 在尾随空格时会把已选完的名字也送进来问下一层，这里必须回空，
    // 否则它会认为还能继续补全，Tab 就把同一个名字再追加一遍（实测）。
    if (path.length !== 2) return []
    const id = path[1] as BindDomainId
    const view = snapshot.get(id)
    if (view === undefined) return []
    const entries = orderedChoices(view).map((choice) => ({ choice, label: labelOf(choice) }))
    // 撞名判定：同一别名对应多条 pack，或某条别名被另一条的原名占着。两种都不列举——
    // 点选插入的名字必须唯一解析得回一张 pack，宁可让用户手打原名。
    const originals = new Set(entries.map((entry) => entry.label.toLowerCase()))
    const originalCounts = new Map<string, number>()
    const counts = new Map<string, number>()
    for (const entry of entries) {
      const label = entry.label.toLowerCase()
      originalCounts.set(label, (originalCounts.get(label) ?? 0) + 1)
      const alias = completionName(entry.label).toLowerCase()
      counts.set(alias, (counts.get(alias) ?? 0) + 1)
    }
    const nodes: CompletionNode[] = []
    for (const entry of entries) {
      const alias = completionName(entry.label)
      const lower = alias.toLowerCase()
      const replaced = lower !== entry.label.toLowerCase()
      if (replaced) {
        // 换过的名字要独占：撞车、或被另一条的合法原名占着，都不列举。
        if ((counts.get(lower) ?? 0) > 1) continue
        if (originals.has(lower)) continue
      } else if ((originalCounts.get(lower) ?? 0) > 1) {
        // 原名本身重名（数据问题）：两个同名候选选谁都说不清。
        continue
      }
      // 换完只剩符号的名字（纯中文 pack 名 → `_`）不列举：点选了也认不出是哪一张。
      if (!/[a-z0-9]/iu.test(lower)) continue
      // 前缀过滤由 DST 自己做（`matchingCompletionToken`），这里返回全集。
      nodes.push({ name: alias, description: describeChoice(entry.choice, view) || '与默认一致' })
    }
    return nodes
  }

  try {
    const disposeTree = (register as (provider: unknown) => unknown).call(service, {
      root: spec.command,
      children,
    })
    diagnose(`trees register ${spec.command} ok`)

    /** 订阅一个宿主事件；订阅不上只失去一条校准信号，不影响树本身。 */
    const offs: (() => void)[] = []
    const subscribe = (name: string, listener: (payload: unknown) => void): void => {
      const on = asRecord(spec.ctx)?.['on']
      if (typeof on !== 'function') return
      try {
        const off = (on as (event: string, callback: (payload: unknown) => void) => unknown).call(
          spec.ctx,
          name,
          listener,
        )
        if (typeof off === 'function') offs.push(off as () => void)
      } catch {
        // 订阅不上就只靠校准与 TTL。
      }
    }
    // DST 只给这一个「前台会话换了」的信号（`agents.list()` 是注册序，拿不到前台）。
    subscribe('tui/session-switched', sessionSwitched)
    // 冷启动时用它填第一次候选；用户敲键之前只有这里会来。
    subscribe('agent/created', agentCreated)

    // 注册后拉一次候选；失败只是没有补全。
    void refresh()
    // apply 那一刻 agents 常常还没注册，这一次刷新会空跑。等它可用再补一次，
    // 否则用户第一次按 Tab 只能拿到空候选（要等 TTL 过期才会有值）。
    const inject = asRecord(spec.ctx)?.['inject']
    if (typeof inject === 'function') {
      try {
        ;(inject as (names: readonly string[], callback: () => void) => unknown).call(spec.ctx, ['agents'], () => {
          void refresh()
        })
      } catch {
        // 注入不上就只靠 TTL 刷新。
      }
    }
    return {
      dispose: () => {
        for (const off of offs) {
          try {
            off()
          } catch {
            // 退订失败不影响释放注册。
          }
        }
        try {
          if (typeof disposeTree === 'function') (disposeTree as () => void)()
        } catch {
          // 同上。
        }
      },
      calibrate,
      patch,
    }
  } catch (thrown) {
    diagnose(`trees register ${spec.command} failed: ${String(thrown)}`)
    return null
  }
}
