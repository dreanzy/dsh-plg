/**
 * 附件清理屏：扫描 → 选择 → 直接删除。
 *
 * 与另外两屏同构（`Ctrl+D` 两段确认、`esc` 退出、10 秒超时复原），差别只在候选是「没有任何
 * 会话引用的对象」：它们没有归属，所以每行只能给 id 前 12 位、大小、年龄。
 *
 * 扫描是 6.5 秒量级的活，所以打开就后台跑、屏内报进度，`esc` 可取消；扫完才进选择态。
 * 默认全选——候选常常几百个，不默认全选等于每次手工勾。
 */

import type { AttachmentPlan, Candidate, DeleteResult } from './attach/collect.js'
import type { Lang, T } from './i18n.js'
import { makeT } from './i18n.js'
import type { SceneProps, SceneRuntime } from './session/scene.js'

/** 附件屏额外需要的运行时能力。 */
export interface AttachRuntime {
  /** 候选阈值天数（`candidateDays`），每次现读。 */
  readonly candidateDays: () => number
  /** 跑一次判定；`signal` 用于 `esc` 取消。 */
  readonly plan: (options: {
    readonly signal: AbortSignal
    readonly onProgress: (progress: { readonly done: number; readonly total: number }) => void
  }) => Promise<AttachmentPlan>
  /** 删选中的 id；只接受来自同一份 plan 的 id。 */
  readonly remove: (ids: readonly string[], plan: AttachmentPlan) => Promise<DeleteResult>
  /** 把这次结果写进记账（上次清理日、上次结果）。 */
  readonly recordRun: (result: DeleteResult, seconds: number) => Promise<void>
}

export type AttachSceneRuntime = SceneRuntime & AttachRuntime

const ARMED_TIMEOUT_MS = 10_000
const PROGRESS_THROTTLE_MS = 250
const FALLBACK_SIZE = { columns: 80, rows: 24 }
const CHROME_ROWS = 8
const MAX_FAILURES_SHOWN = 3
const POINTER = '\u276f'
const TICK = '\u2713'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function divider(columns: number): string {
  return '─'.repeat(Math.max(8, columns - 2))
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '—'
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function shortId(id: string): string {
  return id.slice(0, 12)
}

export function createAttachmentScene(runtime: AttachSceneRuntime) {
  return function AttachmentCleanupScene(props: SceneProps): unknown {
    const { React, ui, close } = props
    const h = React.createElement
    const [lang] = React.useState<Lang>(() => runtime.langOf())
    const t: T = makeT(lang)

    const [plan, setPlan] = React.useState<AttachmentPlan | undefined>(undefined)
    const [scanning, setScanning] = React.useState<{ readonly done: number; readonly total: number } | undefined>({ done: 0, total: 0 })
    const [loadError, setLoadError] = React.useState<string | undefined>(undefined)
    const [selected, setSelected] = React.useState<readonly string[]>([])
    const [focus, setFocus] = React.useState(0)
    const [armed, setArmed] = React.useState<{ readonly ids: readonly string[]; readonly bytes: number } | undefined>(undefined)
    const [deleting, setDeleting] = React.useState<{ readonly done: number; readonly total: number } | undefined>(undefined)
    const [failures, setFailures] = React.useState<readonly { readonly id: string; readonly reason: string }[]>([])

    // 扫描：挂载即开始，卸载时取消。
    React.useEffect(() => {
      const controller = new AbortController()
      let last = 0
      void (async () => {
        try {
          const result = await runtime.plan({
            signal: controller.signal,
            onProgress: (progress) => {
              const now = Date.now()
              if (now - last < PROGRESS_THROTTLE_MS && progress.done < progress.total) return
              last = now
              setScanning({ done: progress.done, total: progress.total })
            },
          })
          setPlan(result)
          setSelected(result.candidates.map((candidate) => candidate.id))
          setScanning(undefined)
        } catch (error) {
          if (controller.signal.aborted) return
          setLoadError(messageOf(error))
          setScanning(undefined)
        }
      })()
      return () => { controller.abort() }
    }, [])

    // 待删态超时复原：挂着确认态等于把不可逆操作暴露给一次手滑。
    React.useEffect(() => {
      if (armed === undefined) return
      const timer = setTimeout(() => { setArmed(undefined) }, ARMED_TIMEOUT_MS)
      return () => { clearTimeout(timer) }
    }, [armed])

    const candidates: readonly Candidate[] = plan?.candidates ?? []
    const safeFocus = candidates.length === 0 ? 0 : Math.min(focus, candidates.length - 1)
    const focused: Candidate | undefined = candidates[safeFocus]
    const scanningNow = scanning !== undefined && plan === undefined

    const percent = (): number => {
      if (scanning === undefined) return 0
      if (scanning.total === 0) return 0
      return Math.min(99, Math.floor((scanning.done / scanning.total) * 100))
    }

    const toggle = (candidate: Candidate, index: number): void => {
      const picked = selected.includes(candidate.id)
      setSelected(picked ? selected.filter((id) => id !== candidate.id) : [...selected, candidate.id])
      setFocus(index)
    }

    const bytesOf = (ids: readonly string[]): number => {
      const byId = new Map(candidates.map((candidate) => [candidate.id, candidate.bytes]))
      return ids.reduce((sum, id) => sum + (byId.get(id) ?? 0), 0)
    }

    const arm = (): void => {
      if (scanningNow || plan === undefined) return
      const ids = selected.length > 0 ? selected : (focused === undefined ? [] : [focused.id])
      if (ids.length === 0) {
        setLoadError(t('attach-no-selection'))
        return
      }
      setArmed({ ids, bytes: bytesOf(ids) })
    }

    const execute = async (ids: readonly string[], source: AttachmentPlan): Promise<void> => {
      setArmed(undefined)
      setDeleting({ done: 0, total: ids.length })
      const started = Date.now()
      try {
        const result = await runtime.remove(ids, source)
        setDeleting(undefined)
        setFailures(result.failed.map((entry) => ({ id: entry.id, reason: entry.reason })))
        await runtime.recordRun(result, (Date.now() - started) / 1000)
        setPlan((prev) => {
          if (prev === undefined) return prev
          const kept = prev.candidates.filter((candidate) => !result.deleted.includes(candidate.id))
          return { ...prev, candidates: kept }
        })
        setSelected([])
        if (result.failed.length === 0) {
          runtime.notify(t('attach-deleted-toast', { count: result.deleted.length }))
          close()
        }
      } catch (error) {
        setDeleting(undefined)
        setLoadError(messageOf(error))
      }
    }

    ui.useInput((input, key) => {
      // 删除中：键盘全部忽略，esc 也不响应——半删状态没有可靠的恢复手段。
      if (deleting !== undefined) return
      if (armed !== undefined) {
        if (key.ctrl === true && input.toLowerCase() === 'd' && plan !== undefined) { void execute(armed.ids, plan); return }
        setArmed(undefined)
        return
      }
      if (key.escape === true) { close(); return }
      if (scanningNow) return
      if (key.upArrow === true) { setFocus(Math.max(0, safeFocus - 1)); return }
      if (key.downArrow === true) { setFocus(Math.min(candidates.length - 1, safeFocus + 1)); return }
      if (key.ctrl === true && input.toLowerCase() === 'd') { arm(); return }
      if (input === ' ') {
        const candidate = focused
        if (candidate === undefined) return
        toggle(candidate, safeFocus)
        setFocus(Math.min(candidates.length - 1, safeFocus + 1))
      }
    }, { isActive: true })

    const size = ui.useTerminalSize === undefined ? FALLBACK_SIZE : ui.useTerminalSize()
    const visibleHeight = Math.max(2, size.rows - CHROME_ROWS)
    const start = Math.max(0, Math.min(safeFocus - Math.floor(visibleHeight / 2), candidates.length - visibleHeight))
    const shown = candidates.slice(start, start + visibleHeight)

    const header = h(
      ui.Box,
      { flexDirection: 'column', paddingX: 1 },
      h(
        ui.Box,
        { flexDirection: 'row', gap: 1, height: 1, overflow: 'hidden' },
        h(ui.Text, { color: 'remember', bold: true }, `▣ ${t('attach-title')}`),
        h(ui.Text, { dimColor: true }, t('attach-subtitle')),
        plan === undefined
          ? null
          : h(ui.Text, { dimColor: true }, t('attach-summary', {
            total: plan.objects.count,
            size: formatSize(plan.objects.bytes),
            count: plan.candidates.length,
            candidatesSize: formatSize(plan.candidatesBytes),
          })),
        selected.length > 0 ? h(ui.Text, { color: 'success' }, t('selected-count', { count: selected.length })) : null,
      ),
      plan === undefined
        ? null
        : h(ui.Text, { dimColor: true, wrap: 'truncate' }, t('attach-summary-held', {
          held: plan.held.count,
          mentioned: plan.mentioned.count,
          young: plan.tooYoung.count,
        })),
      h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
    )

    const listBody = shown.map((candidate, offset) => {
      const index = start + offset
      const isFocus = index === safeFocus
      const picked = selected.includes(candidate.id)
      return h(
        ui.Box,
        { key: candidate.id, flexDirection: 'row', gap: 1 },
        h(ui.Text, { color: isFocus ? 'success' : undefined }, isFocus ? POINTER : ' '),
        h(ui.Text, { color: picked ? 'success' : undefined }, picked ? TICK : ' '),
        h(ui.Text, { bold: isFocus, color: isFocus ? 'success' : undefined }, shortId(candidate.id)),
        h(ui.Text, { dimColor: true }, formatSize(candidate.bytes)),
        h(ui.Text, { dimColor: true }, `${String(candidate.ageDays)}d`),
      )
    })

    const statusLine = (): string => {
      if (deleting !== undefined) return t('attach-deleting', { done: deleting.done, total: deleting.total })
      if (armed !== undefined) {
        return `${t('attach-armed', { count: armed.ids.length, size: formatSize(armed.bytes) })} · ${t('attach-armed-hint')}`
      }
      if (scanningNow) return t('attach-scanning', { files: scanning?.done ?? 0, percent: percent() })
      if (loadError !== undefined) return loadError
      if (plan !== undefined && plan.candidates.length === 0) return t('attach-empty')
      return t('attach-hint')
    }

    const failureLines = failures.slice(0, MAX_FAILURES_SHOWN).map((failure) =>
      h(ui.Text, { key: failure.id, color: 'error', wrap: 'truncate' }, `${shortId(failure.id)}：${failure.reason}`))

    return h(
      ui.Box,
      { flexDirection: 'column', width: '100%', height: '100%' },
      header,
      scanningNow ? h(ui.Text, { color: 'accent', paddingX: 1 }, t('attach-scan-hint')) : null,
      h(ui.Box, { flexDirection: 'column', paddingX: 1, flexGrow: 1 }, ...listBody),
      failures.length > 0 ? h(ui.Text, { color: 'error', bold: true }, t('attach-failed', { count: failures.length })) : null,
      ...failureLines,
      h(ui.Text, { dimColor: true }, divider(size.columns - 2)),
      h(ui.Text, { color: armed === undefined ? 'inactive' : 'warning', wrap: 'truncate' }, statusLine()),
    )
  }
}
