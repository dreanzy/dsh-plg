import { agoParts, displayTitle, toRow, visibleRows, type SessionRow, type SummaryLike } from './listing.js'
import { verdictOf, type GuardVerdict } from './guards.js'
import { makeT, type Lang } from '../i18n.js'

/**
 * 本文件只用宿主注入的 React 与 ui kit，不 import 任何 dst 模块：
 * 宿主的 reconciler 只认自己的 React（单 React 规则），插件自带的副本会
 * 在首次渲染时 invalid-hook-call。所以类型在这里手写最小面。
 */

export interface ReactLike {
  readonly createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => unknown
  readonly useState: <S>(initial: S | (() => S)) => readonly [S, (next: S | ((prev: S) => S)) => void]
  readonly useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void
}

export interface KeyFlags {
  readonly upArrow?: boolean
  readonly downArrow?: boolean
  readonly ctrl?: boolean
  readonly meta?: boolean
  readonly return?: boolean
  readonly escape?: boolean
  readonly backspace?: boolean
  readonly delete?: boolean
}

export interface SceneUiLike {
  readonly Box: unknown
  readonly Text: unknown
  readonly useInput: (handler: (input: string, key: KeyFlags) => void, options?: { readonly isActive?: boolean }) => void
  readonly useTerminalSize: () => { readonly columns: number; readonly rows: number }
}

/** `ChannelUi` 里本 scene 用到的部分：会话列表 + 当前会话。 */
export interface ChannelLike {
  readonly sessionId?: string
  readonly cwd?: string
  readonly cachedSessions?: () => readonly SummaryLike[] | undefined
  readonly listSessions?: () => Promise<readonly SummaryLike[]>
}

export interface SceneProps {
  readonly React: ReactLike
  readonly ui: SceneUiLike
  readonly channel: ChannelLike
  close: () => void
}

export interface Failure {
  readonly id: string
  readonly name: string
  readonly reason: string
}

export interface SceneRuntime {
  /** 每次打开 scene 重取一次，`/lang` 切换后重开即生效。 */
  readonly langOf: () => Lang
  /** archive-manager 挂上来的删除；缺失时界面红字说明，不静默。 */
  readonly deleteSession: (() => ((id: string) => Promise<unknown>) | undefined) | undefined
  readonly runningOf: (id: string) => boolean
  readonly readOccupied: () => ReadonlyMap<string, number> | undefined
  readonly notify: (text: string) => void
  readonly now: () => number
  /**
   * 投影缓存里的行；只给空会话清理那一屏用。
   * 读不到（目录不存在）给空数组，不抛。
   */
  readonly projectionRows?: () => readonly import('./orphans.js').ProjectionRow[]
  /** 删一条投影行；服务不可用时回退到删 per-record 文件。 */
  readonly projectionRemove?: () => ((key: string) => Promise<void>) | undefined
  /** 空会话门槛天数：来自设置（`blankDays`），每次渲染现读。 */
  readonly blankDays: () => number
  /** 空会话清理跑完后记一笔（上次清理日）；提供方缺失时忽略。 */
  readonly recordBlankCleanup?: () => Promise<void>
}

const FALLBACK_SIZE = { columns: 80, rows: 24 }
/** 列表之外的终端行：标题、路径、两条分隔线、状态、提示、留白。 */
const CHROME_ROWS = 8
/** 一行条目占两行（条目 / 描述），与 `ListItem` 的行形一致。 */
const ROW_LINES = 2
export const ARMED_TIMEOUT_MS = 10_000
const MAX_FAILURES_SHOWN = 3

/** 与 dst 的 `terminal-utils/figures` 同字符。 */
const POINTER = '\u276f'
const TICK = '\u2713'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function idOf(summary: SummaryLike): string {
  return typeof summary.id === 'string' ? summary.id : ''
}

function cwdOf(summary: SummaryLike): string {
  return typeof summary.cwd === 'string' ? summary.cwd : ''
}

function divider(columns: number): string {
  return '─'.repeat(Math.max(8, columns - 2))
}

/**
 * 全屏清理界面。视觉照 dst 的 `ListItem` 契约做：焦点 `❯` 用 `suggestion`，
 * 已选 `✓` 用 `success`，描述用 `inactive`，可点行悬停铺 `userMessageBackgroundHover`。
 */
export function createScene(runtime: SceneRuntime) {
  return function SessionCleanupScene(props: SceneProps): unknown {
    const { React, ui, channel, close } = props
    const h = React.createElement
    // 挂载时定一次语言：scene 每次由命令打开都是新挂载，所以 `/lang` 之后重开即生效。
    const [lang] = React.useState<Lang>(() => runtime.langOf())
    const t = makeT(lang)

    const [all, setAll] = React.useState<readonly SummaryLike[] | undefined>(undefined)
    const [loadError, setLoadError] = React.useState<string | undefined>(undefined)
    const [query, setQuery] = React.useState('')
    const [focus, setFocus] = React.useState(0)
    const [hover, setHover] = React.useState<number | undefined>(undefined)
    const [selected, setSelected] = React.useState<readonly string[]>([])
    const [armed, setArmed] = React.useState<{ readonly ids: readonly string[]; readonly hidden: number } | undefined>(undefined)
    const [deleting, setDeleting] = React.useState<{ readonly done: number; readonly total: number } | undefined>(undefined)
    const [failures, setFailures] = React.useState<readonly Failure[]>([])
    // undefined = 读不到账本；此时不阻断删除，只在顶栏提示一次。
    const [occupied, setOccupied] = React.useState<ReadonlyMap<string, number> | undefined>(() => runtime.readOccupied())

    const reload = async (): Promise<void> => {
      try {
        const next = channel.listSessions !== undefined
          ? await channel.listSessions.call(channel)
          : channel.cachedSessions?.() ?? []
        setAll(next)
        setLoadError(undefined)
      } catch (error) {
        setLoadError(messageOf(error))
      }
    }

    React.useEffect(() => {
      void reload()
      setOccupied(runtime.readOccupied())
    }, [])

    // 待删态的超时复原：挂着的确认态等于把不可逆操作暴露给一次手滑。
    React.useEffect(() => {
      if (armed === undefined) return
      const timer = setTimeout(() => { setArmed(undefined) }, ARMED_TIMEOUT_MS)
      return () => { clearTimeout(timer) }
    }, [armed])

    const currentId = channel.sessionId
    const own = (all ?? []).find((summary) => idOf(summary) === currentId)
    const workspaceCwd = (own === undefined ? '' : cwdOf(own)) || channel.cwd || ''
    const rows: readonly SessionRow[] = visibleRows({ sessions: all ?? [], workspaceCwd, query, currentSessionId: currentId })
    const safeFocus = rows.length === 0 ? 0 : Math.min(focus, rows.length - 1)
    const focused: SessionRow | undefined = rows[safeFocus]

    const verdictFor = (id: string): GuardVerdict =>
      verdictOf({ id, currentSessionId: currentId, running: runtime.runningOf(id), occupied })

    const deletable = (id: string): boolean => verdictFor(id).state === 'ok'

    /** archive-manager 没挂上时，删除通道根本不存在——顶栏必须说，不能等按了才说。 */
    const backendMissing = runtime.deleteSession?.() === undefined

    const runningCount = rows.filter((row) => runtime.runningOf(row.id)).length

    /** 一行都不在可见列表里时（被过滤掉）也要能拿到名字，确认文本才如实。 */
    const nameOf = (id: string): string => {
      const visible = rows.find((row) => row.id === id)
      if (visible !== undefined) return displayTitle(visible)
      const summary = (all ?? []).find((entry) => idOf(entry) === id)
      const converted = summary === undefined ? undefined : toRow(summary)
      if (converted !== undefined) return displayTitle(converted)
      return id.slice(0, 8)
    }

    const toggle = (row: SessionRow, index: number): void => {
      if (!deletable(row.id)) return
      const picked = selected.includes(row.id)
      setSelected(picked ? selected.filter((id) => id !== row.id) : [...selected, row.id])
      setFocus(index)
    }

    const arm = (): void => {
      if (backendMissing) {
        setLoadError(t('backend-unavailable'))
        return
      }
      // 选择集不受过滤影响：被隐藏的已选项照样删，但把隐藏数写进确认文本。
      const pool = selected.length > 0 ? selected : (focused === undefined ? [] : [focused.id])
      const ids = pool.filter((id) => deletable(id))
      if (ids.length === 0) return
      const hiddenCount = ids.filter((id) => !rows.some((row) => row.id === id)).length
      setArmed({ ids, hidden: hiddenCount })
    }

    const execute = async (ids: readonly string[]): Promise<void> => {
      setArmed(undefined)
      const remove = runtime.deleteSession?.()
      if (remove === undefined) {
        setLoadError(t('backend-unavailable'))
        return
      }
      // 待删态最多挂 10 秒，期间别的终端可能刚把某个会话 mount 起来。
      // 删前重读一次账本：这是删除不可逆，多读一次比删坏一份日志便宜。
      const fresh = runtime.readOccupied()
      const runnable: string[] = []
      const failed: Failure[] = []
      for (const id of ids) {
        const verdict = verdictOf({ id, currentSessionId: currentId, running: runtime.runningOf(id), occupied: fresh })
        if (verdict.state === 'ok') runnable.push(id)
        else failed.push({ id, name: nameOf(id), reason: t('skipped-blocked') })
      }
      setDeleting({ done: 0, total: runnable.length })
      for (let index = 0; index < runnable.length; index += 1) {
        const id = runnable[index]
        if (id === undefined) continue
        setDeleting({ done: index, total: runnable.length })
        try {
          await remove(id)
        } catch (error) {
          failed.push({ id, name: nameOf(id), reason: messageOf(error).slice(0, 200) })
        }
      }
      setDeleting(undefined)
      setSelected([])
      setFailures(failed)
      await reload()
      if (failed.length === 0) {
        runtime.notify(t('deleted-toast', { count: runnable.length }))
        close()
      }
    }

    ui.useInput((input, key) => {
      // 删除中：键盘全部忽略，esc 也不响应——半删状态没有可靠的恢复手段。
      if (deleting !== undefined) return
      if (armed !== undefined) {
        if (key.ctrl === true && input.toLowerCase() === 'd') { void execute(armed.ids); return }
        setArmed(undefined)
        return
      }
      if (key.escape === true) { close(); return }
      if (key.upArrow === true) { setFocus(Math.max(0, safeFocus - 1)); return }
      if (key.downArrow === true) { setFocus(Math.min(rows.length - 1, safeFocus + 1)); return }
      if (key.ctrl === true && input.toLowerCase() === 'd') { arm(); return }
      if (input === ' ') {
        const row = focused
        if (row === undefined) return
        toggle(row, safeFocus)
        setFocus(Math.min(rows.length - 1, safeFocus + 1))
        return
      }
      if (key.backspace === true || key.delete === true) {
        setQuery((prev) => prev.slice(0, -1))
        setFocus(0)
        return
      }
      if (input.length > 0 && key.ctrl !== true && key.meta !== true && key.return !== true) {
        setQuery((prev) => prev + input)
        setFocus(0)
      }
    }, { isActive: true })

    const size = ui.useTerminalSize === undefined ? FALLBACK_SIZE : ui.useTerminalSize()
    const visibleHeight = Math.max(2, Math.floor((size.rows - CHROME_ROWS) / ROW_LINES))
    const start = Math.max(0, Math.min(safeFocus - Math.floor(visibleHeight / 2), rows.length - visibleHeight))
    const shown = rows.slice(start, start + visibleHeight)

    const ago = (updatedAt: number): string => {
      const parts = agoParts(updatedAt, runtime.now())
      if (parts === undefined) return '—'
      if (parts.unit === 'now') return t('ago-now')
      return t(`ago-${parts.unit}`, { value: parts.value })
    }

    /**
     * 一行的状态格。字形沿用 dst 的 `SessionListRow`（`⊘` 占用、`✽` 运行中、`∙` 其余），
     * 但**凡是删不了的都用 error 红**：在 `/resume` 里运行中还能进，在这个界面里
     * 它进不了待删态，红得一致才说得通。
     */
    const stateOf = (id: string): { readonly glyph: string; readonly note: string; readonly blocked: boolean } => {
      const verdict = verdictFor(id)
      if (verdict.state === 'current') return { glyph: '∙', note: t('current-badge'), blocked: true }
      if (verdict.state === 'running') return { glyph: '✽', note: t('running-badge'), blocked: true }
      if (verdict.state === 'occupied') {
        return { glyph: '⊘', note: t('occupied-badge', { pid: verdict.pid }), blocked: true }
      }
      return { glyph: '∙', note: '', blocked: false }
    }

    const metaOf = (row: SessionRow): string => {
      const bits = [ago(row.updatedAt)]
      if (row.branch !== '') bits.push(row.branch)
      return bits.join(' · ')
    }

    const header = h(
      ui.Box,
      { flexDirection: 'column', paddingX: 1 },
      h(
        ui.Box,
        { flexDirection: 'row', gap: 1, height: 1, overflow: 'hidden' },
        h(ui.Text, { color: 'remember', bold: true }, `▣ ${t('title')}`),
        h(ui.Text, { dimColor: true }, t('subtitle')),
        // 计数紧跟副标题、靠左：靠右会在窄窗口被裁掉，而它是这一屏最该看得见的数字。
        h(ui.Text, { dimColor: true }, `${t('running-count', { count: runningCount })} · ${t('session-count', { count: rows.length })}`),
        selected.length > 0 ? h(ui.Text, { color: 'success' }, t('selected-count', { count: selected.length })) : null,
        occupied === undefined ? h(ui.Text, { color: 'warning' }, t('occupancy-unavailable')) : null,
        backendMissing ? h(ui.Text, { color: 'error', bold: true }, t('backend-short')) : null,
      ),
      h(ui.Text, { color: 'inactive', wrap: 'truncate' }, workspaceCwd),
      h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
    )

    const listBody = shown.map((row, offset) => {
      const index = start + offset
      const isFocused = index === safeFocus
      const isPicked = selected.includes(row.id)
      const state = stateOf(row.id)
      const blocked = state.blocked
      return h(
        ui.Box,
        {
          key: row.id,
          flexDirection: 'column',
          onClick: () => { toggle(row, index) },
          onMouseEnter: () => { setHover(index) },
          onMouseLeave: () => { setHover(undefined) },
          // dst：悬停底色只在非焦点行——焦点行已经是绿的，再铺底色会让两者混淆。
          backgroundColor: hover === index && !isFocused ? 'userMessageBackgroundHover' : undefined,
        },
        h(
          ui.Box,
          { flexDirection: 'row', gap: 1, height: 1, flexShrink: 0, overflow: 'hidden', width: '100%', paddingX: 1 },
          h(ui.Text, { color: isFocused ? 'success' : 'subtle' }, isFocused ? POINTER : ' '),
          // 状态格恒占一列；字形同 dst，颜色表达「这一行删不删得掉」。
          h(ui.Text, { color: blocked ? 'error' : undefined, dimColor: !blocked }, state.glyph),
          h(ui.Text, { color: row.forked ? 'planMode' : undefined, dimColor: !row.forked }, row.forked ? '⑃' : ' '),
          h(
            ui.Text,
            {
              // 删不掉的行永远红——焦点不会把它染绿；其余行随焦点变绿。
              color: blocked ? 'error' : (isFocused || isPicked ? 'success' : undefined),
              bold: isFocused,
              wrap: 'truncate-end',
              flexShrink: 1,
            },
            displayTitle(row),
          ),
          isPicked ? h(ui.Text, { color: 'success' }, TICK) : null,
          // 徽标紧跟标题（dst 用固定预算截标题，不用 Spacer 推右），这样
          // 「占用 pid」不会孤零零飘到窗口最右。
          state.note === '' ? null : h(ui.Text, { color: 'error' }, ` ${state.note}`),
        ),
        // 第二行随焦点一起变色，这是「选中」在 dst 里的样子。
        h(
          ui.Box,
          { paddingLeft: 6 },
          h(ui.Text, { color: isFocused ? 'success' : undefined, dimColor: !isFocused, wrap: 'truncate' }, metaOf(row)),
        ),
      )
    })

    const emptyLine = all === undefined
      ? (loadError === undefined ? t('loading') : t('load-failed', { reason: loadError }))
      : (query === '' ? t('empty') : t('empty-filtered', { query }))

    const list = h(
      ui.Box,
      { flexDirection: 'column', flexGrow: 1 },
      shown.length === 0 ? h(ui.Box, { paddingX: 1 }, h(ui.Text, { color: 'inactive', italic: true }, emptyLine)) : listBody,
    )

    const hint = h(
      ui.Text,
      { dimColor: true, italic: true, wrap: 'truncate' },
      query === '' ? t('hint-list') : `${t('filter-showing', { query })}  ${t('hint-list')}`,
    )

    let status: unknown = null
    if (deleting !== undefined) {
      status = h(ui.Text, { color: 'suggestion', bold: true }, t('deleting', { done: deleting.done, total: deleting.total }))
    } else if (armed !== undefined) {
      const names = armed.ids.slice(0, 3).map(nameOf).join('、')
      const text = armed.ids.length === 1
        ? t('armed-one', { name: names })
        : t('armed-many', { count: armed.ids.length, names }) + (armed.hidden > 0 ? ' ' + t('armed-hidden', { count: armed.hidden }) : '')
      status = h(
        ui.Box,
        { flexDirection: 'column' },
        h(ui.Text, { color: 'error', bold: true }, text),
        h(ui.Text, { color: 'error' }, t('armed-hint')),
      )
    } else if (failures.length > 0) {
      status = h(
        ui.Box,
        { flexDirection: 'column' },
        h(ui.Text, { color: 'error', bold: true }, t('failed-header', { count: failures.length })),
        ...failures.slice(0, MAX_FAILURES_SHOWN).map((failure) =>
          h(ui.Text, { key: failure.id, color: 'inactive' }, `${failure.name} · ${failure.reason}`),
        ),
      )
    }

    return h(
      ui.Box,
      { flexDirection: 'column', flexGrow: 1 },
      header,
      list,
      h(
        ui.Box,
        { flexDirection: 'column', paddingX: 1 },
        h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
        status,
        hint,
      ),
    )
  }
}
