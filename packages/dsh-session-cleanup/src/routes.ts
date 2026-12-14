/**
 * 客户端提醒路由：GUI 的卡片在启动后问一次「该提醒吗」。
 *
 * 记账点只有这里：某个面在**返回要弹的同一趟**里写掉 `lastAttachmentPromptAt` /
 * `lastBlankPromptAt`，所以刷新页面不会连弹。TUI 底栏（常驻字段）不参与记账——两面的
 * 语义不同：底栏是常驻的，toast 是一次性的。
 */

import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { dayOf } from './attach/days.js'
import { makeT, type Lang } from './i18n.js'
import { withLock } from './lock.js'
import { pickFace, reminderOf, type BlankCandidates, type Face, type FaceStatus } from './remind.js'
import type { Paths, PluginSettings } from './settings.js'
import { readState, writeState } from './state.js'

/** 宿主按完整 pathname 匹配，`/api` 前缀不能省。 */
export const ROUTE = '/api/session-cleanup/reminder'

export interface FaceValue {
  /** 这一刻该不该弹：到期、开关开着、今天还没弹过。 */
  readonly prompt: boolean
  /** 面本身是否到期（不看记账）。 */
  readonly due: boolean
  readonly days: number | null
  readonly chip: string
  readonly text: string
}

export interface ReminderValue {
  /** 客户端该显示哪一面；两面今天都弹过、或都不到期时为 null。 */
  readonly show: Face | null
  readonly attachment: FaceValue
  readonly blank: FaceValue
  readonly candidateDays: number
  readonly blankDays: number
  readonly attachmentRemind: boolean
  readonly blankRemind: boolean
}

interface Envelope {
  readonly ok: boolean
  readonly value?: ReminderValue
  readonly error?: { readonly code: string; readonly message: string }
}

/** 提醒判定需要的外部数据：设置快照、空会话候选与界面语言。 */
export interface ReminderDeps {
  readonly settings: () => PluginSettings
  readonly blankCandidates: () => Promise<BlankCandidates>
  readonly lang: () => Lang
}

/** 读一次提醒状态；到期且今天还没弹过时顺手记账。 */
export async function reminderValue(paths: Paths, now: Date, deps: ReminderDeps): Promise<Envelope> {
  const today = dayOf(now)
  const t = makeT(deps.lang())
  const settings = deps.settings()
  const state = readState(paths)
  const candidates = await deps.blankCandidates()
  const reminder = reminderOf(t, settings, state, today, candidates)

  const promptAttachment = reminder.attachment.due && state.lastAttachmentPromptAt !== today
  const promptBlank = reminder.blank.due && state.lastBlankPromptAt !== today
  const show = pickFace(
    { ...reminder.attachment, due: promptAttachment },
    { ...reminder.blank, due: promptBlank },
  )

  if (promptAttachment || promptBlank) {
    try {
      // `withFileLock` 要求父目录已存在；首次提醒时数据根还没建。
      await mkdir(dirname(paths.state), { recursive: true })
      await withLock(paths.lock, undefined, async () => {
        const current = readState(paths)
        await writeState(paths, {
          ...current,
          lastAttachmentPromptAt: promptAttachment ? today : current.lastAttachmentPromptAt,
          lastBlankPromptAt: promptBlank ? today : current.lastBlankPromptAt,
        })
      })
    } catch {
      // 记账失败也要弹：宁可多弹一次，不可静默漏掉。
    }
  }

  const faceValueOf = (status: FaceStatus, prompt: boolean): FaceValue => ({
    prompt,
    due: status.due,
    days: status.days,
    chip: status.chip,
    text: status.text,
  })

  return {
    ok: true,
    value: {
      show,
      attachment: faceValueOf(reminder.attachment, promptAttachment),
      blank: faceValueOf(reminder.blank, promptBlank),
      candidateDays: settings.candidateDays,
      blankDays: settings.blankDays,
      attachmentRemind: settings.attachmentRemind,
      blankRemind: settings.blankRemind,
    },
  }
}

/** 宿主 `connection.fetch` 的最小面。 */
export interface FetchFace {
  register(spec: {
    readonly path: string
    readonly methods: readonly string[]
    readonly requestBody: 'buffered' | 'streaming'
    fetch(request: Request): Promise<Response>
  }): () => unknown
}

/**
 * 取连接服务的 `fetch.register`。
 *
 * `ctx.get` 对取不到的**已声明**服务会抛，不是返回 undefined，所以必须包住。
 */
export function readFetchFace(ctx: { get(name: string): unknown }): FetchFace | null {
  let connection: unknown
  try {
    connection = ctx.get('connection')
  } catch {
    return null
  }
  if (typeof connection !== 'object' || connection === null) return null
  const face = (connection as Record<string, unknown>)['fetch']
  if (typeof face !== 'object' || face === null) return null
  const register = (face as Record<string, unknown>)['register']
  if (typeof register !== 'function') return null
  return {
    register: (spec) => (register as (value: unknown) => () => unknown).call(face, spec),
  }
}

/** 注册提醒路由，返回释放函数。HTTP 状态恒为 200，结论在信封里。 */
export function registerRoutes(face: FetchFace, paths: Paths, deps: ReminderDeps): () => void {
  return face.register({
    path: ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (): Promise<Response> => {
      let envelope: Envelope
      try {
        envelope = await reminderValue(paths, new Date(), deps)
      } catch (error) {
        envelope = { ok: false, error: { code: 'internal', message: `读取提醒状态失败：${String(error)}` } }
      }
      return Response.json(envelope, { headers: { 'cache-control': 'no-store' } })
    },
  })
}
