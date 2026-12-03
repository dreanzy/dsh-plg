/**
 * 工作区绑定命令的骨架。
 *
 * 四个 pack 插件各注册一条斜杠命令（\`/pack-skill\` 等），行为只差领域名与读写入口：
 * 解析输入、没有输入时弹选择面板、\`default\` 解绑、写完后复核是否真的落盘、拼结果文本。
 * 这些是同一个问题的四份副本，所以住在这里（见 ADR-0022）。
 *
 * 刻意不碰各包的 store 与命令协议：`view` 与 `apply` 由各包注入，core 不认识 pack 的
 * 条目形状（skill 的 items、mcp 的 rows），也不替它们决定写后要做什么。
 */

import { appendFileSync, mkdirSync, statSync, truncateSync, watch } from 'node:fs'
import { dirname } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { cwdFromAgent } from './cwd.js'

/**
 * 命令面诊断。
 *
 * TUI 的界面不显示插件命令的中间状态：handler 挂起时用户只看到「敲了没反应」，
 * 排查时无从下手。这里把每一步追加到 `$DSH_HOME/logs/bind-command.log`——复现一次
 * 就有现场，不用让用户凭感觉描述。只在用户显式执行命令时写，不是热路径。
 */
function diagnose(message: string): void {
  try {
    const file = dshHomePath('logs', 'bind-command.log')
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

/** 面板里的一个候选。 */
export interface BindChoice {
  readonly id: string
  readonly name: string
  readonly builtin: boolean
  /** 一行说明，给人看：当前 / 默认 / 覆盖条数。空字符串不显示副标题。 */
  readonly note: string
}

/** 一次读取给出的绑定视图。各包自己拼，core 只按字段用。 */
export interface BindView {
  /** 该 cwd 的原始绑定 id；未绑定为 `null`。可能悬空。 */
  readonly binding: string | null
  /** 生效的 pack id；未绑定或悬空时是 `default`。 */
  readonly packId: string
  readonly choices: readonly BindChoice[]
}

/** 各包 `apply` 的结论。写失败一律走 `warnings`，不抛。 */
export interface BindOutcome {
  readonly warnings: readonly string[]
}

/** 一条绑定命令的定义。 */
export interface BindCommandSpec {
  /** 宿主 ctx。 */
  readonly ctx: unknown
  /** 领域短名，只用于文本：`skill` / `plugin` / `mcp` / `model`。 */
  readonly domain: string
  /** 命令名，小写、不含斜杠：`pack-skill`。 */
  readonly command: string
  /** 面板块与文本里用的领域名。 */
  readonly title: string
  /** 进 `/\` 菜单的一行说明。 */
  readonly description: string
  /** 成功后再补一句（例如 model 的「只对新会话生效」）。 */
  readonly note?: string
  /** 单次提问的等待上限；缺省 20 秒。测试用它把超时压到毫秒级。 */
  readonly askTimeoutMs?: number
  /**
   * 当前生效 pack 的显示名，用于在命令描述后补一句「（当前：X）」。
   *
   * 描述是注册时的静态字段，而 pack 名随工作区变，所以换会话时会重注册一次。
   * 返回 `null` 表示没有可说的（未绑定 / 取不到会话），描述保持原样。
   */
  readonly current?: () => Promise<string | null>
  /**
   * 订阅「绑定表被外部改动」，用于面板保存后也刷新描述。
   *
   * 返回释放函数。没提供就不订阅，描述只在会话变化与命令成功时刷新。
   */
  readonly watch?: (notify: () => void) => () => void
  readonly view: (cwd: string) => Promise<BindView>
  /** 写盘 + 各包自己的写后动作。失败不抛，只记 `warnings`。 */
  readonly apply: (cwd: string, packId: string | null) => Promise<BindOutcome>
}

/** 命令结果。形状与 `dsh-commands` 的 `CommandResult` 相同。 */
export interface BindCommandResult {
  readonly kind: 'success' | 'error'
  readonly text: string
}

/**
 * 把一组键名压成一行副标题：`关闭 alpha、beta、gamma 等 5 项`。
 *
 * 面板的顺序与「有几个」能让人比较 pack，但看不出「关了什么」；只列计数时用户仍要
 * 一个个去面板里翻。名字列表给前三个，其余折成计数。键名本身由各包决定（skill 是
 * 名字、mcp 是行键），所以只做拼接，不做解释。
 */
export function summarizeNames(label: string, names: readonly string[]): string {
  if (names.length === 0) return ''
  const head = names.slice(0, 3).join('、')
  return names.length > 3 ? `${label} ${head} 等 ${String(names.length)} 项` : `${label} ${head}`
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

/**
 * 监听绑定表所在目录，变化时回调。
 *
 * 面板保存、手改文件都走这条路：命令自己的绑定会在成功后主动刷新，但 Web 面板改的
 * 绑定不会惊动命令，只能靠看门。看的是**目录**而不是文件：原子写先落临时文件再 rename，
 * 只看文件名会漏掉 rename 事件。事件密集（一次保存多个事件），所以做 200ms 去抖。
 *
 * 目录还不存在（从没保存过）时 `watch` 抛错，返回一个空释放函数：功能照常，只是这次
 * 会话里描述不会自己变。
 */
export function watchWorkspaceFile(dir: string, name: string, notify: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      notify()
    }, 200)
    timer.unref()
  }
  let watcher: ReturnType<typeof watch> | undefined
  try {
    watcher = watch(dir, { persistent: false }, (_event, filename) => {
      // 同目录还住着诊断文件与插件目录缓存，它们频繁改写；只认绑定表自己的事件。
      // 原子写会先落临时名再 rename，所以按前缀匹配而不是相等。
      if (typeof filename === 'string' && !filename.startsWith(name)) return
      fire()
    })
  } catch {
    return () => {}
  }
  return () => {
    if (timer !== undefined) clearTimeout(timer)
    try {
      watcher?.close()
    } catch {
      // 关闭失败不影响释放。
    }
  }
}

/**
 * 取一个活跃 Agent，用来读「当前工作区」。
 *
 * 命令是全局注册的，描述也只能写一个值；TUI 里同时只有一个会话在用，取第一个即可。
 * 没有 agents 服务（headless）时返回 `undefined`，调用方据此保持静态描述。
 */
export function activeAgentOf(ctx: unknown): unknown {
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

function error(text: string): BindCommandResult {
  return { kind: 'error', text }
}

/**
 * 注册一条绑定命令。
 *
 * 宿主没有 `commands` 服务、或注册抛错时返回 `null`：那是「没有命令面」，不是故障，
 * 调用方只 warn（与 `connection` 的处理一致）。
 */
export function registerBindCommand(spec: BindCommandSpec): (() => void) | null {
  const commands = serviceOf(spec.ctx, 'commands')
  const register = commands?.['register']
  if (typeof register !== 'function') return null

  const registerWith = (description: string): (() => unknown) | null => {
    try {
      const dispose = (register as (definition: unknown) => unknown).call(commands, {
        name: spec.command,
        description,
          handler: async (invocation: unknown) => {
          const result = await run(spec, invocation)
          // 绑定成功了：描述里的「当前：X」必须跟着变，否则菜单一直显示旧 pack 名。
          if (result.kind === 'success') void refresh()
          return result
        },
      })
      return typeof dispose === 'function' ? (dispose as () => unknown) : null
    } catch {
      return null
    }
  }

  let shown = spec.description
  let dispose = registerWith(shown)
  if (dispose === null) return null

  /**
   * 把「当前生效的 pack」写进命令描述。
   *
   * 描述是注册时的静态字段，而 pack 名随工作区变——所以换会话时重注册一次；TUI 每次
   * 打开 `/` 菜单都会重新 list，重注册后的描述立刻可见。失败一律保留旧描述：
   * 命令消失比描述过时更难解释。
   */
  let refreshing = false
  let refreshPending = false
  async function refresh(): Promise<void> {
    if (spec.current === undefined) return
    // 事件源有三处（会话变化、命令成功、文件看门），同一 tick 里可能来好几次。
    // 串行化：跑着就记一个待跑标记，收尾再跑一次，既不并发重注册，也不丢最后一次。
    if (refreshing) {
      refreshPending = true
      return
    }
    refreshing = true
    try {
      await refreshOnce()
    } finally {
      refreshing = false
      if (refreshPending) {
        refreshPending = false
        void refresh()
      }
    }
  }

  async function refreshOnce(): Promise<void> {
    if (spec.current === undefined) return
    let name: string | null
    try {
      name = await spec.current()
    } catch {
      return
    }
    diagnose('refresh ' + spec.command + ' current=' + String(name))
    const next = name === null ? spec.description : `${spec.description}（当前：${name}）`
    if (next === shown) return
    const previous = shown
    if (dispose !== null) {
      try {
        dispose()
      } catch {
        // 旧注册释放不掉时不要注册新的：同层重名会抛，命令反而消失。
        return
      }
    }
    dispose = null
    const created = registerWith(next)
    if (created === null) {
      dispose = registerWith(previous)
      shown = dispose === null ? '' : previous
      return
    }
    diagnose('refresh ' + spec.command + ' reregistered')
    dispose = created
    shown = next
  }

  const offs: Array<() => void> = []
  for (const event of ['agent/created', 'agent/disposed']) {
    const on = asRecord(spec.ctx)?.['on']
    if (typeof on !== 'function') continue
    try {
      const off = (on as (name: string, listener: () => void) => unknown).call(spec.ctx, event, () => {
        void refresh()
      })
      if (typeof off === 'function') offs.push(off as () => void)
    } catch {
      // 监听不上就只在启动时刷新一次。
    }
  }

  const stopWatch = spec.watch === undefined ? null : spec.watch(() => {
    void refresh()
  })

  void refresh()

  return () => {
    if (stopWatch !== null) {
      try {
        stopWatch()
      } catch {
        // 退订失败不影响释放注册。
      }
    }
    for (const off of offs.splice(0)) {
      try {
        off()
      } catch {
        // 退订失败不影响释放注册。
      }
    }
    if (dispose !== null) {
      try {
        dispose()
      } catch {
        // 同上。
      }
      dispose = null
    }
  }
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

async function run(spec: BindCommandSpec, raw: unknown): Promise<BindCommandResult> {
  const invocation = invocationOf(raw)
  diagnose(`enter ${spec.command} input=${JSON.stringify(invocation.rawInput)}`)
  try {
    const result = await handle(spec, invocation)
    diagnose(`settle ${spec.command} ${result.kind}: ${result.text.slice(0, 160)}`)
    return result
  } catch (thrown) {
    diagnose(`throw ${spec.command}: ${String(thrown)}`)
    return error(`${spec.title} 绑定命令失败，未改动：${String(thrown)}`)
  }
}

async function handle(spec: BindCommandSpec, invocation: Invocation): Promise<BindCommandResult> {
  // 工作区一律取 header.cwd：绑定键、面板 chip 与模型侧求值读的都是它。
  const cwd = cwdFromAgent(invocation.agent)
  diagnose(`cwd=${String(cwd)} agent=${String((invocation.agent as { id?: unknown } | undefined)?.id)}`)
  if (cwd === null) return error(`读不到会话所属工作区，${spec.title} 绑定未改动`)

  let view: BindView
  const viewStart = Date.now()
  try {
    view = await spec.view(cwd)
    diagnose(`view ${String(Date.now() - viewStart)}ms`)
  } catch (thrown) {
    return error(`读取 ${spec.title} 名册失败，未改动：${String(thrown)}`)
  }

  const typed = invocation.rawInput.trim()
  if (typed === '') return choose(spec, invocation, cwd, view)
  return bind(spec, cwd, view, typed)
}

/**
 * 给面板选项起一个能当答案值用的标签。
 *
 * 正常情况就是 pack 名；手改文件可能造出重名（`parsePack` 在 name 缺失时用 id 顶替），
 * 那时加上 id 消歧——面板的 label 是答案值，两个选项同标签等于答了也没法区分。
 */
function labelsOf(choices: readonly BindChoice[]): Map<string, BindChoice> {
  const byName = new Map<string, number>()
  for (const choice of choices) {
    const label = choice.builtin ? DEFAULT_PACK_ID : choice.name
    byName.set(label, (byName.get(label) ?? 0) + 1)
  }
  const out = new Map<string, BindChoice>()
  for (const choice of choices) {
    const base = choice.builtin ? DEFAULT_PACK_ID : choice.name
    const duplicated = (byName.get(base) ?? 0) > 1
    out.set(duplicated ? `${base} (${choice.id})` : base, choice)
  }
  return out
}

/**
 * 面板顺序：当前、`default`、其余按名字。
 *
 * `default` 排第二而不是最后：它是「解绑」这一动作，用户常直接切回去，放在当前项旁边
 * 顺手；其余按名字（`localeCompare(…, 'zh')`），与面板 `packViews` 逐字一致。
 */
function orderedChoices(view: BindView): BindChoice[] {
  const current = view.choices.filter((choice) => !choice.builtin && choice.id === view.packId)
  const builtin = view.choices.filter((choice) => choice.builtin)
  const rest = view.choices
    .filter((choice) => !choice.builtin && choice.id !== view.packId)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return [...current, ...builtin, ...rest]
}

async function choose(
  spec: BindCommandSpec,
  invocation: Invocation,
  cwd: string,
  view: BindView,
): Promise<BindCommandResult> {
  const ordered = orderedChoices(view)
  const labels = labelsOf(ordered)
  const answer = await askChoice(spec, invocation, cwd, labels)
  if (answer.kind === 'cancelled') return error(`已取消，${spec.title} 绑定未改动`)
  if (answer.kind === 'unavailable') return listOnly(spec, cwd, view)
  const choice = labels.get(answer.label)
  if (choice === undefined) return error(`没有名为 \`${answer.label}\` 的 ${spec.title} pack`)
  return bindTo(spec, cwd, choice.builtin ? null : choice.id, choice.builtin ? DEFAULT_PACK_ID : choice.name)
}

type AskOutcome = { readonly kind: 'answer'; readonly label: string } | { readonly kind: 'cancelled' } | { readonly kind: 'unavailable' }

/**
 * 弹原生选择面板。
 *
 * 没有 `userQuestions` 服务、或没有任何回答方（`NO_PROVIDER`）时返回 `unavailable`，
 * 由调用方退化成打印列表——headless 与脚本里没有面板，但命令仍要有用。
 */
/** 单次提问的结果。 */
type AskAttempt =
  | { readonly kind: 'answer'; readonly label: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'noProvider' }
  | { readonly kind: 'timeout' }

/**
 * 一次提问最多等多久。
 *
 * 超过它说明请求既没人答、也没人报错：TUI 的回答者会把来自别的 agent 的请求交给
 * `next()`，而瀑布后面可能没有别的回答者，`ask()` 就此永远挂着（实测现场）。
 */
const ASK_TIMEOUT_MS = 20_000

/** 把一次 answer 载荷翻成结论。 */
function decodeAnswer(answer: unknown): AskAttempt {
  const answers = (answer as { answers?: unknown } | null)?.answers
  const first = Array.isArray(answers) ? (answers[0] as unknown) : undefined
  const entry = asRecord(first)
  const selected = entry?.['selected']
  const label = Array.isArray(selected) && typeof selected[0] === 'string' ? selected[0] : ''
  if (label !== '') return { kind: 'answer', label }
  const custom = entry?.['custom']
  if (typeof custom === 'string' && custom.trim() !== '') return { kind: 'answer', label: custom.trim() }
  // 跳过（selected 为空且无 custom）按取消处理：不改盘。
  return { kind: 'cancelled' }
}

/**
 * 发一次请求并等回答。
 *
 * 超时会 abort 自己合成的 signal：面板若已经出现，它随之中止；否则这条请求就此作废，
 * 命令退化成文本列表，而不是永远挂在半空。
 */
async function attemptAsk(
  service: Record<string, unknown>,
  ask: (value: unknown) => Promise<unknown>,
  request: Record<string, unknown>,
  invocation: Invocation,
  withAgent: boolean,
  tag: string,
  timeoutMs: number,
): Promise<AskAttempt> {
  const controller = new AbortController()
  const forward = (): void => controller.abort()
  invocation.signal?.addEventListener('abort', forward, { once: true })
  const payload = { ...request, ...(withAgent ? { agent: invocation.agent } : {}), signal: controller.signal }
  diagnose('ask ' + tag + ' agent=' + (withAgent ? 'yes' : 'no'))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const raced = await Promise.race([
      ask.call(service, payload).then(
        (value) => ({ kind: 'settled' as const, value }),
        (error: unknown) => ({ kind: 'threw' as const, error }),
      ),
      new Promise<{ kind: 'timeout' }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs)
        timer.unref()
      }),
    ])
    if (raced.kind === 'timeout') {
      diagnose('ask ' + tag + ' timeout')
      controller.abort()
      return { kind: 'timeout' }
    }
    if (raced.kind === 'threw') {
      const code = (raced.error as { code?: unknown } | null)?.code
      diagnose('ask ' + tag + ' rejected code=' + String(code) + ' ' + String(raced.error))
      if (code === 'ASK_CANCELLED' || code === 'ASK_ABORTED') return { kind: 'cancelled' }
      if (code === 'NO_PROVIDER') return { kind: 'noProvider' }
      throw raced.error
    }
    diagnose('ask ' + tag + ' settled ' + JSON.stringify(raced.value).slice(0, 200))
    return decodeAnswer(raced.value)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    invocation.signal?.removeEventListener('abort', forward)
  }
}

async function askChoice(
  spec: BindCommandSpec,
  invocation: Invocation,
  cwd: string,
  labels: ReadonlyMap<string, BindChoice>,
): Promise<AskOutcome> {
  const userQuestions = serviceOf(spec.ctx, 'userQuestions')
  const ask = userQuestions?.['ask']
  diagnose('userQuestions=' + (userQuestions === null ? 'missing' : typeof ask === 'function' ? 'ok' : 'no-ask'))
  if (userQuestions === null || typeof ask !== 'function') return { kind: 'unavailable' }

  const options = [...labels.entries()].map(([label, choice]) => ({
    label,
    ...(choice.note === '' ? {} : { description: choice.note }),
  }))
  diagnose('ask options=' + JSON.stringify(options.map((option) => option.label)))
  const request: Record<string, unknown> = {
    questions: [
      {
        id: 'pack',
        header: '绑定 ' + spec.title,
        question: cwd + ' 用哪个 ' + spec.title + ' pack？',
        options,
      },
    ],
  }
  const call = ask as (value: unknown) => Promise<unknown>
  const timeoutMs = spec.askTimeoutMs ?? ASK_TIMEOUT_MS

  // 先不带 agent：TUI 的回答者只替自己那个 channel 认领带 agent 的请求，别的 agent 一律
  // `next()`；它同时明确认领 agentless 请求。带 agent 先试会在 TUI 里一直挂到超时。
  const agentless = await attemptAsk(userQuestions, call, request, invocation, false, 'agentless', timeoutMs)
  if (agentless.kind !== 'noProvider') {
    return agentless.kind === 'timeout' ? { kind: 'unavailable' } : agentless
  }

  // 没有 agentless 回答者（Web 端只把带存活 agent 的请求路由给回答者）：带上 agent 再试一次。
  const withAgent = await attemptAsk(userQuestions, call, request, invocation, true, 'with-agent', timeoutMs)
  return withAgent.kind === 'timeout' || withAgent.kind === 'noProvider' ? { kind: 'unavailable' } : withAgent
}

/** 没有回答方时的退化：打印编号列表，让用户带参再敲一次。 */
function listOnly(spec: BindCommandSpec, cwd: string, view: BindView): BindCommandResult {
  const ordered = orderedChoices(view)
  const lines = ordered.map((choice, index) => {
    const label = choice.builtin ? DEFAULT_PACK_ID : choice.name
    return `${String(index + 1)}. ${label}${choice.note === '' ? '' : `（${choice.note}）`}`
  })
  return {
    kind: 'success',
    text: [
      `${cwd} 的 ${spec.title} pack：`,
      ...lines,
      `用 \`/${spec.command} <名字>\` 绑定，\`/${spec.command} default\` 解绑。`,
    ].join('\n'),
  }
}

/** 按用户敲的名字绑定。 */
async function bind(
  spec: BindCommandSpec,
  cwd: string,
  view: BindView,
  typed: string,
): Promise<BindCommandResult> {
  if (typed === DEFAULT_PACK_ID) return bindTo(spec, cwd, null, DEFAULT_PACK_ID)

  const byId = view.choices.filter((choice) => choice.id === typed)
  if (byId.length === 1) {
    const choice = byId[0] as BindChoice
    return bindTo(spec, cwd, choice.builtin ? null : choice.id, choice.builtin ? DEFAULT_PACK_ID : choice.name)
  }
  const byName = view.choices.filter((choice) => choice.name === typed)
  if (byName.length === 1) {
    const choice = byName[0] as BindChoice
    return bindTo(spec, cwd, choice.builtin ? null : choice.id, choice.builtin ? DEFAULT_PACK_ID : choice.name)
  }
  if (byName.length > 1) {
    const ids = byName.map((choice) => choice.id).join(', ')
    return error(`有多个 ${spec.title} pack 叫 \`${typed}\`（${ids}），请改用 id 指定`)
  }
  return error(`没有名为 \`${typed}\` 的 ${spec.title} pack；用 \`/${spec.command}\` 看清单`)
}

/**
 * 写盘并复核。
 *
 * 复核是必须的：各包的 `applyCommands` **永不抛**，写失败只进 warnings，不回读就分不清
 * 「写成了」与「写失败了但命令返回成功」。判据是绑定表里那一格真的等于期望值。
 */
async function bindTo(
  spec: BindCommandSpec,
  cwd: string,
  packId: string | null,
  display: string,
): Promise<BindCommandResult> {
  let outcome: BindOutcome
  const applyStart = Date.now()
  try {
    outcome = await spec.apply(cwd, packId)
    diagnose(`apply ${String(Date.now() - applyStart)}ms`)
  } catch (thrown) {
    return error(`${spec.title} 绑定未写入：${String(thrown)}`)
  }

  let after: BindView | null = null
  const verifyStart = Date.now()
  try {
    after = await spec.view(cwd)
    diagnose(`verify ${String(Date.now() - verifyStart)}ms`)
  } catch {
    // 回读失败不影响「写成功没有」这个结论的依据——但也就无从复核，按失败处理。
    after = null
  }
  const expected = packId === null ? null : packId
  if (after === null || after.binding !== expected) {
    const reason = outcome.warnings[0] ?? '写入后回读不一致'
    return error(`${spec.title} 绑定未写入：${reason}`)
  }

  const head =
    packId === null
      ? `已解除 ${cwd} 的 ${spec.title} 绑定，改按 ${DEFAULT_PACK_ID} 求值`
      : `已把 ${cwd} 绑定到 ${display}（${spec.title}）`
  return {
    kind: 'success',
    text: spec.note === undefined ? head : `${head}\n${spec.note}`,
  }
}
