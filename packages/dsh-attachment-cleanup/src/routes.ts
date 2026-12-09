/**
 * 客户端提醒路由：GUI 的 toast 在启动后问一次「该提醒吗」。
 *
 * 提醒的记账点只有这里：`lastPromptAt` 在**返回 remind: true 的同一趟**里写掉，
 * 所以刷新页面不会连弹，而 TUI 底栏（常驻字段）不参与记账——两面的语义不同，
 * 见 ADR-0028。
 */

import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { dayOf } from './days.js'
import { reminderOf } from './command.js'
import { readSettings, writeSettings, type Paths } from './settings.js'

/** 宿主按完整 pathname 匹配，`/api` 前缀不能省。 */
export const ROUTE = '/api/attachment-cleanup/reminder'

export interface ReminderValue {
  /** 这一次该不该弹：到期、开关开着、今天还没弹过。 */
  readonly remind: boolean
  readonly days: number | null
  readonly cleanDays: number
  /** 提醒开关本身的状态，与「这次弹不弹」区分开。 */
  readonly remindEnabled: boolean
  readonly lastCleanupAt: string | null
  readonly text: string
}

interface Envelope {
  readonly ok: boolean
  readonly value?: ReminderValue
  readonly error?: { readonly code: string; readonly message: string }
}

/** 读一次提醒状态；到期且今天还没弹过时顺手记账。 */
export async function reminderValue(paths: Paths, now: Date): Promise<Envelope> {
  const today = dayOf(now)
  const { settings } = readSettings(paths.settings)
  const reminder = reminderOf(settings, today)
  const needsPrompt = reminder.due && settings.lastPromptAt !== today
  if (needsPrompt) {
    try {
      // `withFileLock` 要求父目录已存在；首次提醒时清理根还没建。
      await mkdir(dirname(paths.settings), { recursive: true })
      await withFileLock(paths.settings, async () => {
        const current = readSettings(paths.settings).settings
        if (current.lastPromptAt === today) return
        await writeSettings(paths.settings, { ...current, lastPromptAt: today })
      }, { waitMs: 2_000 })
    } catch {
      // 记账失败也要弹：宁可多弹一次，不可静默漏掉。
    }
  }
  return {
    ok: true,
    value: {
      remind: needsPrompt,
      days: reminder.days,
      cleanDays: settings.cleanDays,
      remindEnabled: settings.remind,
      lastCleanupAt: settings.lastCleanupAt,
      text: reminder.text,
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
export function registerRoutes(face: FetchFace, paths: Paths): () => void {
  return face.register({
    path: ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (): Promise<Response> => {
      let envelope: Envelope
      try {
        envelope = await reminderValue(paths, new Date())
      } catch (error) {
        envelope = { ok: false, error: { code: 'internal', message: `读取提醒状态失败：${String(error)}` } }
      }
      return Response.json(envelope, { headers: { 'cache-control': 'no-store' } })
    },
  })
}
