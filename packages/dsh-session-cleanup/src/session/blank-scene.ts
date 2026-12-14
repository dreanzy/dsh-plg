import { agoParts, type SummaryLike } from './listing.js'
import { verdictOf } from './guards.js'
import { formatSize, planDeletion, scanBlankSessions, shortPath, type BlankGroup, type BlankScan, type DeletePlan } from './blank.js'
import { orphanRows, summarizeRows } from './orphans.js'
import { makeT, type Lang } from '../i18n.js'
import type { Failure, SceneProps, SceneRuntime } from './scene.js'

/**
 * 空会话清理的全屏界面。
 *
 * 与 `/session-cleanup` 的关系：视觉与按键契约照抄那一屏（`❯` 焦点、`✓` 已选、
 * 两段 `Ctrl+D`），但内容颗粒度不同——那一屏一行一个会话，这一屏一行一个工作区。
 * 495 个空会话逐条列出来没人看得完，31 行按工作区汇总才是一眼能决策的粒度。
 */

const FALLBACK_SIZE = { columns: 80, rows: 24 }
/** 列表之外的行：标题、分隔线、孤儿投影两行、状态、剩余、提示、留白。 */
const CHROME_ROWS = 10
/** 一行条目占两行（组行 / 描述行），与 `/session-cleanup` 的行形一致。 */
const ROW_LINES = 2
const MAX_FAILURES_SHOWN = 3
const BATCH_SIZE = 10
/**
 * 批间让出。
 *
 * archive-manager 的 `deleteSession` 一次发一条 `api-session/removed`，包内没有任何节流
 * （1.6.0 已核）。一次删两百个会连发两百条事件，把渲染层的 `sidebar.workspaces` 槽打崩
 * （archive-manager #142 的 React #185）。每 10 个让出 50ms 是实测够用的节奏。
 */
const BATCH_PAUSE_MS = 50

const POINTER = '\u276f'
const TICK = '\u2713'

/** 待删计划：空会话 + 可选的孤儿投影。两类走不同通道，所以分开记。 */
interface ArmedPlan extends DeletePlan {
  readonly orphanKeys: readonly string[]
  readonly orphanBytes: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

function divider(columns: number): string {
  return '\u2500'.repeat(Math.max(8, columns - 2))
}

export function createBlankScene(runtime: SceneRuntime) {
  return function BlankCleanupScene(props: SceneProps): unknown {
    const { React, ui, channel, close } = props
    const h = React.createElement
    const [lang] = React.useState<Lang>(() => runtime.langOf())
    const t = makeT(lang)

    const [all, setAll] = React.useState<readonly SummaryLike[] | undefined>(undefined)
    const [loadError, setLoadError] = React.useState<string | undefined>(undefined)
    const [focus, setFocus] = React.useState(0)
    const [hover, setHover] = React.useState<number | undefined>(undefined)
    // undefined = 还没动过：此时界面上全部组都是选中的（见 chosenKeys）。
    const [selected, setSelected] = React.useState<readonly string[] | undefined>(undefined)
    const [armed, setArmed] = React.useState<ArmedPlan | undefined>(undefined)
    const [deleting, setDeleting] = React.useState<{ readonly done: number; readonly total: number } | undefined>(undefined)
    const [failures, setFailures] = React.useState<readonly Failure[]>([])
    const [lastResult, setLastResult] = React.useState<{ readonly count: number; readonly bytes: number; readonly orphans: number; readonly orphanBytes: number } | undefined>(undefined)
    const [occupied, setOccupied] = React.useState(() => runtime.readOccupied())
    /** 孤儿投影的键与统计；按下 `O` 才纳入待删集，默认不动。 */
    const [orphans, setOrphans] = React.useState<{ readonly keys: readonly string[]; readonly count: number; readonly bytes: number } | undefined>(undefined)
    const [orphanChosen, setOrphanChosen] = React.useState(false)

    const reload = async (): Promise<void> => {
      try {
        const next = channel.listSessions !== undefined
          ? await channel.listSessions.call(channel)
          : channel.cachedSessions?.() ?? []
        setAll(next)
        setLoadError(undefined)
        // 孤儿投影：目录里没有任何存活会话对应的行。活会话取刚刚这份列表。
        // 宿主没提供投影扫描（老内核 / 没装这个服务）时整行不出现，而不是显示「0 条」——
        // 后者会让人以为「查过了，没有孤儿」，实际上根本没查。
        if (runtime.projectionRows === undefined) {
          setOrphans(undefined)
        } else {
          try {
            const live = new Set<string>()
            for (const summary of next) {
              const id = typeof summary.id === 'string' ? summary.id : ''
              if (id !== '') live.add(id)
            }
            const rows = runtime.projectionRows()
            const found = orphanRows(rows, live)
            setOrphans({ keys: found.map((row) => row.key), ...summarizeRows(found) })
          } catch {
            setOrphans(undefined)
          }
        }
      } catch (error) {
        // 列表都没读到时，孤儿那一行也得撤掉：它的 keys 是拿旧列表算的，不能再拿来删。
        setOrphans(undefined)
        setLoadError(messageOf(error))
      }
    }

    React.useEffect(() => {
      void reload()
      setOccupied(runtime.readOccupied())
    }, [])

    // 待删态的超时复原：挂着确认态等于把不可逆操作暴露给一次手滑。
    React.useEffect(() => {
      if (armed === undefined) return
      const timer = setTimeout(() => { setArmed(undefined) }, 10_000)
      return () => { clearTimeout(timer) }
    }, [armed])

    const currentId = channel.sessionId
    /** 门槛天数来自设置（`blankDays`），每次渲染现读；读不到时回落 7 天。 */
    const blankDays = runtime.blankDays()
    const scan: BlankScan | undefined = all === undefined
      ? undefined
      : scanBlankSessions({ sessions: all, now: runtime.now(), currentSessionId: currentId, minAgeDays: blankDays })
    const groups: readonly BlankGroup[] = scan?.groups ?? []
    const chosenKeys: readonly string[] = selected ?? groups.map((group) => group.key)
    const chosen = new Set(chosenKeys)
    const safeFocus = groups.length === 0 ? 0 : Math.min(focus, groups.length - 1)
    const focused: BlankGroup | undefined = groups[safeFocus]

    const backendMissing = runtime.deleteSession?.() === undefined

    /** 一个会话是否被三道守卫挡下。占用账本用本帧读到的快照。 */
    const blockedId = (id: string): boolean =>
      verdictOf({ id, currentSessionId: currentId, running: runtime.runningOf(id), occupied }).state !== 'ok'

    /** 组内被挡下的成员个数（当前 / 运行中 / 被别的终端占用），给行上的红字用。 */
    const blockedOf = (group: BlankGroup): number => group.items.filter((item) => blockedId(item.id)).length

    const chosenGroups = groups.filter((group) => chosen.has(group.key))
    const chosenCount = chosenGroups.reduce((sum, group) => sum + group.count, 0)

    const toggle = (group: BlankGroup, index: number): void => {
      const next = new Set(chosenKeys)
      if (next.has(group.key)) next.delete(group.key)
      else next.add(group.key)
      setSelected([...next])
      setFocus(index)
    }

    const arm = (): void => {
      const plan = planDeletion(groups, chosen, blockedId)
      const orphanKeys = orphanChosen ? (orphans?.keys ?? []) : []
      if (plan.ids.length === 0 && orphanKeys.length === 0) return
      // 会话删除依赖 archive-manager；孤儿投影不依赖它，可以单独执行。
      if (plan.ids.length > 0 && backendMissing) {
        setLoadError(t('backend-unavailable'))
        return
      }
      setArmed({ ...plan, orphanKeys, orphanBytes: orphanChosen ? (orphans?.bytes ?? 0) : 0 })
    }

    const execute = async (plan: ArmedPlan): Promise<void> => {
      setArmed(undefined)
      const remove = runtime.deleteSession?.()
      const removeProjection = runtime.projectionRemove?.()
      if (plan.ids.length > 0 && remove === undefined) {
        setLoadError(t('backend-unavailable'))
        return
      }
      // 待删态最多挂 10 秒，期间别的终端可能刚把某个会话 mount 起来。
      const fresh = runtime.readOccupied()
      // 候选集是打开（或多一秒前的上一帧）时算的，期间可能刚有人往某个会话里发了消息。
      // 重列一次、只保留「现在仍然是空会话」的 id——dst 的列表会按日志指纹重算 hasPrompt，
      // 所以这一道不需要我们自己解压日志。重列失败就退回原候选，下面的守卫仍然生效。
      let stillBlank: ReadonlySet<string> | undefined
      try {
        const listed = channel.listSessions === undefined ? undefined : await channel.listSessions.call(channel)
        if (listed !== undefined) {
          const rescanned = scanBlankSessions({ sessions: listed, now: runtime.now(), currentSessionId: currentId, minAgeDays: blankDays })
          stillBlank = new Set(rescanned.groups.flatMap((group) => group.items.map((item) => item.id)))
        }
      } catch { /* 重列失败不阻断：宁可多删前再验一次守卫，也不让整个删除卡死 */ }
      const runnable: string[] = []
      const failed: Failure[] = []
      for (const id of plan.ids) {
        const verdict = verdictOf({ id, currentSessionId: currentId, running: runtime.runningOf(id), occupied: fresh })
        if (verdict.state !== 'ok') {
          failed.push({ id, name: id.slice(0, 8), reason: t('skipped-blocked') })
          continue
        }
        if (stillBlank !== undefined && !stillBlank.has(id)) {
          failed.push({ id, name: id.slice(0, 8), reason: t('skipped-not-blank') })
          continue
        }
        runnable.push(id)
      }
      setDeleting({ done: 0, total: runnable.length })
      let deleted = 0
      for (let index = 0; index < runnable.length; index += 1) {
        const id = runnable[index]
        if (id === undefined) continue
        setDeleting({ done: index, total: runnable.length })
        try {
          await remove?.(id)
          deleted += 1
        } catch (error) {
          failed.push({ id, name: id.slice(0, 8), reason: messageOf(error).slice(0, 200) })
        }
        if ((index + 1) % BATCH_SIZE === 0) await sleep(BATCH_PAUSE_MS)
      }
      // 孤儿投影没有会话守卫可言：它们只是缓存行，删掉的代价是下次冷读多一次重放。
      let orphanDeleted = 0
      if (plan.orphanKeys.length > 0) {
        if (removeProjection === undefined) {
          failed.push({ id: 'orphans', name: t('orphan-title'), reason: t('backend-unavailable') })
        } else {
          // 进度条连续走完两段：先会话后缓存，`done` 从会话数接着数，不跳回 0。
          const total = runnable.length + plan.orphanKeys.length
          for (let index = 0; index < plan.orphanKeys.length; index += 1) {
            const key = plan.orphanKeys[index]
            if (key === undefined) continue
            setDeleting({ done: runnable.length + index, total })
            try {
              await removeProjection(key)
              orphanDeleted += 1
            } catch (error) {
              failed.push({ id: key, name: key.slice(0, 8), reason: messageOf(error).slice(0, 200) })
            }
            if ((index + 1) % BATCH_SIZE === 0) await sleep(BATCH_PAUSE_MS)
          }
        }
      }
      setDeleting(undefined)
      setSelected(undefined)
      setOrphanChosen(false)
      setFailures(failed)
      setLastResult({ count: deleted, bytes: plan.bytes, orphans: orphanDeleted, orphanBytes: plan.orphanBytes })
      // 记一笔「上次清理空会话」：提醒与 status 的那一行都靠它，不写就永远显示「还没清理过」。
      if (deleted + orphanDeleted > 0) void runtime.recordBlankCleanup?.()
      await reload()
    }

    ui.useInput((input, key) => {
      // 删除中键盘全部忽略，esc 也不响应——半删状态没有可靠的恢复手段。
      if (deleting !== undefined) return
      if (armed !== undefined) {
        if (key.ctrl === true && input.toLowerCase() === 'd') { void execute(armed); return }
        setArmed(undefined)
        return
      }
      if (key.escape === true) { close(); return }
      if (key.upArrow === true) { setFocus(Math.max(0, safeFocus - 1)); return }
      if (key.downArrow === true) { setFocus(Math.min(groups.length - 1, safeFocus + 1)); return }
      if (key.ctrl === true && input.toLowerCase() === 'd') { arm(); return }
      if (input.toLowerCase() === 'o') {
        // 一条孤儿都没有时按 O 也不进状态：否则会出现「已选」却删不掉的死状态。
        if (orphans !== undefined && orphans.count > 0) setOrphanChosen((prev) => !prev)
        return
      }
      if (input === ' ') {
        const group = focused
        if (group === undefined) return
        toggle(group, safeFocus)
        setFocus(Math.min(groups.length - 1, safeFocus + 1))
      }
    }, { isActive: true })

    const size = ui.useTerminalSize === undefined ? FALLBACK_SIZE : ui.useTerminalSize()
    const visibleHeight = Math.max(2, Math.floor((size.rows - CHROME_ROWS) / ROW_LINES))
    const start = Math.max(0, Math.min(safeFocus - Math.floor(visibleHeight / 2), groups.length - visibleHeight))
    const shown = groups.slice(start, start + visibleHeight)

    const ago = (updatedAt: number): string => {
      const parts = agoParts(updatedAt, runtime.now())
      if (parts === undefined) return '\u2014'
      if (parts.unit === 'now') return t('ago-now')
      return t(`ago-${parts.unit}`, { value: parts.value })
    }

    const header = h(
      ui.Box,
      { flexDirection: 'column', paddingX: 1 },
      h(
        ui.Box,
        { flexDirection: 'row', gap: 1, height: 1, overflow: 'hidden' },
        h(ui.Text, { color: 'remember', bold: true }, `\u25a3 ${t('blank-title')}`),
        h(ui.Text, { dimColor: true }, t('blank-subtitle', { days: blankDays })),
        h(ui.Text, { dimColor: true }, t('blank-summary', { groups: groups.length, count: scan?.count ?? 0, size: formatSize(scan?.bytes ?? 0) })),
        // 没有可选项时不显示「已选 0 个」——那只是噪音。
        chosenGroups.length === 0 ? null : h(ui.Text, { color: 'success' }, t('blank-selected', { groups: chosenGroups.length, count: chosenCount })),
        occupied === undefined ? h(ui.Text, { color: 'warning' }, t('occupancy-unavailable')) : null,
        backendMissing ? h(ui.Text, { color: 'error', bold: true }, t('backend-short')) : null,
      ),
      h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
    )

    const listBody = shown.map((group, offset) => {
      const index = start + offset
      const isFocused = index === safeFocus
      const isPicked = chosen.has(group.key)
      const blocked = blockedOf(group)
      return h(
        ui.Box,
        {
          key: group.key,
          flexDirection: 'column',
          onClick: () => { toggle(group, index) },
          onMouseEnter: () => { setHover(index) },
          onMouseLeave: () => { setHover(undefined) },
          backgroundColor: hover === index && !isFocused ? 'userMessageBackgroundHover' : undefined,
        },
        h(
          ui.Box,
          { flexDirection: 'row', gap: 1, height: 1, flexShrink: 0, overflow: 'hidden', width: '100%', paddingX: 1 },
          h(ui.Text, { color: isFocused ? 'success' : 'subtle' }, isFocused ? POINTER : ' '),
          h(
            ui.Text,
            { color: isFocused || isPicked ? 'success' : undefined, bold: isFocused, wrap: 'truncate-end', flexShrink: 1 },
            shortPath(group.cwd) === '' ? t('blank-no-workspace') : shortPath(group.cwd),
          ),
          h(ui.Text, { color: isPicked ? 'success' : undefined, dimColor: !isPicked }, t('blank-count', { count: group.count })),
          isPicked ? h(ui.Text, { color: 'success' }, TICK) : null,
          blocked > 0 ? h(ui.Text, { color: 'error' }, ` ${t('blank-protected', { count: blocked })}`) : null,
        ),
        h(
          ui.Box,
          { paddingLeft: 4 },
          h(
            ui.Text,
            { color: isFocused ? 'success' : undefined, dimColor: !isFocused, wrap: 'truncate' },
            `${t('blank-oldest', { ago: ago(group.oldestAt) })} \u00b7 ${formatSize(group.bytes)}`,
          ),
        ),
      )
    })

    const emptyLine = all === undefined
      ? (loadError === undefined ? t('loading') : t('load-failed', { reason: loadError }))
      : t('blank-empty', { days: blankDays })

    const list = h(
      ui.Box,
      { flexDirection: 'column', flexGrow: 1 },
      shown.length === 0 ? h(ui.Box, { paddingX: 1 }, h(ui.Text, { color: 'inactive', italic: true }, emptyLine)) : listBody,
    )

    /**
     * 孤儿投影单独一行，不混进可滚动的组列表：它不是会话，条目也永远只有一条。
     * 默认不选——删它是另一类操作，且量级可能很大（本机 527 条 / 22 MB）。
     */
    const orphanLine = orphans === undefined
      ? null
      : orphans.count === 0
        ? h(
          ui.Box,
          { paddingX: 1 },
          h(ui.Text, { dimColor: true }, `O ${t('orphan-title')} \u00b7 ${t('orphan-none')}`),
        )
        : h(
        ui.Box,
        { flexDirection: 'column', paddingX: 1 },
        h(
          ui.Box,
          { flexDirection: 'row', gap: 1, height: 1, overflow: 'hidden' },
          h(ui.Text, { color: orphanChosen ? 'success' : 'subtle' }, `${orphanChosen ? TICK : ' '} O`),
          h(ui.Text, { color: orphanChosen ? 'success' : undefined, bold: true }, t('orphan-title')),
          h(ui.Text, { color: orphanChosen ? 'success' : undefined, dimColor: !orphanChosen }, t('orphan-summary', { count: orphans.count, size: formatSize(orphans.bytes) })),
          orphanChosen ? h(ui.Text, { color: 'success' }, t('orphan-chosen')) : null,
        ),
        h(ui.Text, { dimColor: true, wrap: 'truncate' }, t('orphan-note')),
      )

    let status: unknown = null
    if (deleting !== undefined) {
      status = h(ui.Text, { color: 'suggestion', bold: true }, t('deleting', { done: deleting.done, total: deleting.total }))
    } else if (armed !== undefined) {
      const lines: unknown[] = []
      if (armed.ids.length > 0) {
        lines.push(h(ui.Text, { key: 'sessions', color: 'error', bold: true }, t('blank-armed', { count: armed.ids.length, groups: armed.groups, size: formatSize(armed.bytes) })))
      }
      if (armed.orphanKeys.length > 0) {
        lines.push(h(ui.Text, { key: 'orphans', color: 'error', bold: true }, t('orphan-armed', { count: armed.orphanKeys.length, size: formatSize(armed.orphanBytes) })))
      }
      lines.push(h(ui.Text, { key: 'hint', color: 'error' }, t('armed-hint')))
      status = h(ui.Box, { flexDirection: 'column' }, ...lines)
    } else if (failures.length > 0) {
      status = h(
        ui.Box,
        { flexDirection: 'column' },
        h(ui.Text, { color: 'error', bold: true }, t('failed-header', { count: failures.length })),
        ...failures.slice(0, MAX_FAILURES_SHOWN).map((failure) =>
          h(ui.Text, { key: failure.id, color: 'inactive' }, `${failure.name} \u00b7 ${failure.reason}`),
        ),
      )
    } else if (lastResult !== undefined) {
      const lines: unknown[] = []
      if (lastResult.count > 0) {
        lines.push(h(ui.Text, { key: 'sessions', color: 'success', bold: true }, t('blank-done', { count: lastResult.count, size: formatSize(lastResult.bytes) })))
      }
      if (lastResult.orphans > 0) {
        lines.push(h(ui.Text, { key: 'orphans', color: 'success', bold: true }, t('orphan-done', { count: lastResult.orphans, size: formatSize(lastResult.orphanBytes) })))
      }
      status = h(ui.Box, { flexDirection: 'column' }, ...lines)
    }

    const remaining = scan === undefined || scan.tooYoung === 0
      ? null
      : h(ui.Text, { dimColor: true }, t('blank-remaining', { count: scan.tooYoung, days: blankDays }))

    return h(
      ui.Box,
      { flexDirection: 'column', flexGrow: 1 },
      header,
      list,
      orphanLine,
      h(
        ui.Box,
        { flexDirection: 'column', paddingX: 1 },
        h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
        status,
        remaining,
        h(ui.Text, { dimColor: true, italic: true, wrap: 'truncate' }, t('blank-hint')),
      ),
    )
  }
}
