/**
 * DST 的 `/attachment-cleanup` 子命令补全树。
 *
 * 两层：`now` / `set` / `status`，`set` 下挂常用清理天数。第二层只补**一个数**——
 * 「set 7 30 3」三个数靠手打，DST 的补全只能插入一个 token。
 *
 * 这是可选增强：Web 与 headless 上没有 `tuiCommandTrees`，命令照常可用，只是没有
 * 候选。取服务要走两条路，因为它们返回的东西不一样（实测 get 拿到的壳没有
 * `register`，属性访问拿到的才是服务）：
 * 1. `scope.tuiCommandTrees` —— 依赖就绪后由 inject 交给我们的那个 ctx；
 * 2. `scope.get('tuiCommandTrees')` —— 不经 inject 的原始读取。
 *
 * 注册必须在活的激活上下文里做（DST 用 AsyncLocalStorage 认激活期），所以 apply
 * 期先试一次；拿不到就挂 inject 兜底，在依赖就绪的回调里再试。全都失败也不抛——
 * 原因留给 `/attachment-cleanup` 输出末尾那行，那是这条链路唯一的出口。
 */

import { readSettings, type Paths } from './settings.js'

/** 与 DST `CommandCompletionNode` 同形；只读 name 与 description。 */
interface CompletionNode {
  readonly name: string
  readonly description: string
}

/** `set` 下给的清理天数档位。 */
export const DAY_PRESETS = [0, 7, 14, 30, 90] as const

interface TreeService {
  register?(spec: {
    /** DST 的字段名是 `root`，不是 `command`（space-pack 实测）。 */
    readonly root: string
    readonly children: (path: readonly string[]) => readonly CompletionNode[]
  }): () => void
}

/** 注册结果：`status()` 给 `/attachment-cleanup` 回执看，是排查这条链路唯一的出口。 */
export interface TreeRegistration {
  /** 晚注册也能拿到：调用方在释放时求值，而不是此刻快照。 */
  dispose(): (() => void) | null
  status(): string
}

/** 能取服务的两种形态：cordis ctx 与 inject 回调给的子 ctx 都是它。 */
interface TreeScope {
  readonly tuiCommandTrees?: unknown
  get?(name: string): unknown
  inject?(names: readonly string[], callback: (scope?: unknown) => void): unknown
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 对象自己与原型链上的方法名，诊断「为什么没有 register」用。 */
function methodsOf(value: object): string {
  const names: string[] = []
  let current: object | null = value
  for (let depth = 0; current !== null && depth < 4; depth += 1) {
    for (const key of Object.getOwnPropertyNames(current)) {
      if (key !== 'constructor' && !names.includes(key)) names.push(key)
    }
    current = Object.getPrototypeOf(current) as object | null
  }
  return names.slice(0, 12).join(',')
}

/**
 * 注册命令的补全树。`root` 必须与命令名逐字相同（DST 用它把树挂到命令上），
 * 因此由装配层传入，不在这里再写一份。拿不到服务时不留候选，但把原因留在 `status()` 里。
 */
export function registerCommandTrees(ctx: TreeScope, paths: Paths, root: string): TreeRegistration {
  let state = ''
  let dispose: (() => void) | null = null

  const children = (path: readonly string[]): readonly CompletionNode[] => {
    if (path.length <= 1) {
      const { settings } = readSettings(paths.settings)
      const now = `清理 ${String(settings.cleanDays)} 天 · 销毁 ${String(settings.destroyDays)} 天 · 提醒 ${settings.remind ? '开' : '关'}`
      return [
        { name: 'now', description: '清理一次：扫描 → 搬孤儿 → 删超期批次' },
        { name: 'set', description: now },
        { name: 'status', description: '看设置与上次清理（无参 /attachment-cleanup 同效）' },
      ]
    }
    if ((path[1] as string) !== 'set') return []
    const { settings } = readSettings(paths.settings)
    if (path.length === 2) {
      return [
        { name: 'clean', description: `清理天数（当前 ${String(settings.cleanDays)}）` },
        { name: 'destroy', description: `销毁天数（当前 ${String(settings.destroyDays)}）` },
        { name: 'remind', description: `提醒开关（当前 ${settings.remind ? '开' : '关'}）` },
      ]
    }
    // 尾随空格时 DST 会把已选完的名字再送进来问下一层，这里必须回空，
    // 否则 Tab 会把同一个词再追加一遍（space-pack 实测）。
    if (path.length !== 3) return []
    const key = path[2] as string
    if (key === 'remind') {
      return [
        { name: 'on', description: settings.remind ? '当前：开' : '打开提醒' },
        { name: 'off', description: settings.remind ? '关闭提醒' : '当前：关' },
      ]
    }
    if (key !== 'clean' && key !== 'destroy') return []
    const current = key === 'clean' ? settings.cleanDays : settings.destroyDays
    return DAY_PRESETS.map((preset) => ({
      name: String(preset),
      description: preset === current ? '当前' : key === 'clean' ? '清理天数' : '销毁天数',
    }))
  }

  const attempt = (scope: TreeScope): void => {
    if (dispose !== null) return
    const notes: string[] = []

    const sources: { label: string; value: unknown }[] = []
    try {
      sources.push({ label: '属性访问', value: scope.tuiCommandTrees })
    } catch (error) {
      notes.push(`属性访问抛错（${reason(error)}）`)
    }
    if (typeof scope.get === 'function') {
      try {
        sources.push({ label: 'get()', value: scope.get('tuiCommandTrees') })
      } catch (error) {
        notes.push(`get() 抛错（${reason(error)}）`)
      }
    }

    for (const { label, value } of sources) {
      if (value === null || value === undefined) {
        notes.push(`${label} → ${String(value)}`)
        continue
      }
      const service = value as TreeService
      const register = service.register
      if (typeof register !== 'function') {
        const shape = typeof value === 'object' ? `（方法：${methodsOf(value)}）` : ''
        notes.push(`${label} → typeof ${typeof value}，无 register${shape}`)
        continue
      }
      try {
        dispose = register.call(service, { root, children })
        // 成功时不说话：诊断只在被拒时出现，天天出现就是噪音。
        state = ''
        return
      } catch (error) {
        notes.push(`${label} 注册被拒（${reason(error)}）`)
      }
    }
    state = '补全树：' + notes.join('；')
  }

  attempt(ctx)
  if (dispose === null && typeof ctx.inject === 'function') {
    try {
      // cordis 会把依赖就绪后的 ctx 作为回调参数交出来；没有参数时退回原 ctx。
      ctx.inject(['tuiCommandTrees'], (scope) => {
        attempt((scope ?? ctx) as TreeScope)
      })
    } catch (error) {
      state = `${state}；再注入也失败：${reason(error)}`
    }
  }

  return {
    dispose: () => dispose,
    status: () => state,
  }
}
