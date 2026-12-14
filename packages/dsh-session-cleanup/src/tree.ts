/**
 * 补全树：`/session-cleanup` 与 `/sc` 各一棵，第一层是四个域，没有第二层。
 *
 * 三条容易踩空的契约（dsh-TUI `src/dsh-adapter/command-trees.ts`）：
 * 1. `children` 收到的是**完整路径**，`root` 就在 index 0——所以「没有子域」态是
 *    `length <= 1`，不是 `length === 0`；
 * 2. 返回的是 `CommandCompletionNode[]`（`{ name, description }`），不是字符串数组；
 * 3. `register` 要求活在激活期里，且 root 与命令名逐字相同。
 *
 * 服务可能在 apply 之后才挂上，所以先当场试一次，取不到就挂 inject 兜底（两条取服务的路
 * 都要试：属性访问拿到的才是本体，`get()` 在依赖刚就绪时可能只给一个壳）。
 */

/** DST 的补全节点形状（`src/commands.ts` 的 `CommandCompletionNode` 的最小面）。 */
export interface CompletionNode {
  readonly name: string
  readonly description: string
}

interface TreeProvider {
  readonly root: string
  children(canonicalPath: readonly string[]): readonly CompletionNode[]
}

interface TreesService {
  register?(provider: TreeProvider): () => void
}

/** 取服务的两种形态：cordis ctx 与 inject 回调给的子 ctx。 */
export interface TreesScope {
  readonly tuiCommandTrees?: unknown
  get?(name: string): unknown
  inject?(names: readonly string[], callback: (scope?: unknown) => void): unknown
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function resolve(scope: TreesScope): TreesService | null {
  const sources: unknown[] = []
  // 属性访问在没 inject 的 ctx 上会抛（cordis 的代理行为）——那是最常见的一条路，不是故障。
  try {
    sources.push(scope.tuiCommandTrees)
  } catch {
    // 落到 get()。
  }
  if (typeof scope.get === 'function') {
    try {
      sources.push(scope.get('tuiCommandTrees'))
    } catch {
      // 两条都取不到才算失败。
    }
  }
  for (const value of sources) {
    if (value === null || value === undefined || typeof value !== 'object') continue
    const service = value as TreesService
    if (typeof service.register === 'function') return service
  }
  return null
}

export interface TreeHandle {
  /** 出问题时的诊断行；正常时为空串。 */
  status(): string
  dispose(): (() => void) | null
}

/**
 * 给每个 root 注册一棵树。`roots` 是命令名列表（完整名与短名），`nodes` 是第一层候选。
 *
 * 注册失败不抛：命令本身还能用，只是 Tab 没有候选。
 */
export function registerCommandTrees(
  scope: TreesScope,
  roots: readonly string[],
  nodes: readonly CompletionNode[],
): TreeHandle {
  const disposed: (() => void)[] = []
  const registered = new Set<string>()
  const failures: string[] = []
  let current = scope

  const attempt = (): void => {
    const service = resolve(current)
    if (service === null) {
      failures.splice(0, failures.length, '补全树：取不到 tuiCommandTrees，Tab 没有候选')
      return
    }
    for (const root of roots) {
      if (registered.has(root)) continue
      try {
        const dispose = service.register?.({
          root,
          children: (canonicalPath) => (canonicalPath.length <= 1 ? nodes : []),
        })
        if (typeof dispose === 'function') disposed.push(dispose)
        registered.add(root)
      } catch (error) {
        failures.push(`补全树 ${root} 注册失败：${reason(error)}`)
      }
    }
    // 两个 root 都注册上了才清诊断；否则留着说明缺哪个。
    if (registered.size === roots.length) failures.splice(0, failures.length)
  }

  attempt()

  // 兜底：服务可能在 apply 之后才挂上。
  if (registered.size < roots.length && typeof current.inject === 'function') {
    try {
      current.inject(['tuiCommandTrees'], (child) => {
        if (child !== undefined && child !== null) current = child as TreesScope
        attempt()
      })
    } catch (error) {
      failures.push('补全树兜底注入失败：' + reason(error))
    }
  }

  return {
    status: () => failures.join('；'),
    dispose: () => {
      const stops = disposed.splice(0, disposed.length)
      registered.clear()
      return () => {
        for (const stop of stops) {
          try {
            stop()
          } catch {
            // 释放失败不影响卸载。
          }
        }
      }
    },
  }
}
