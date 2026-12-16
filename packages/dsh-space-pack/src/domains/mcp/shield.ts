/**
 * 服务器级遮蔽的纯规则：由官方管理器挂载的服务器对所有 agent 可见，
 * 本插件只按工作区策略决定哪些名字对该 agent 禁用。
 */

/** 官方 `dsh-mcp-resources` 提供的三个共享资源工具。 */
export const RESOURCE_TOOLS: readonly string[] = [
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
]

/** 工具名是否属于一台被禁服务器（含 loader 与 eager 注册的工具）。 */
export function isServerTool(name: string, disabled: ReadonlySet<string>): boolean {
  for (const server of disabled) {
    if (name.startsWith(`mcp__${server}__`)) return true
  }
  return false
}

/** 该 agent 继承的工具里需要进 `tools.restrict({ deny })` 的名字：被禁服务器的工具，加上无可见资源服务器时的三个资源工具。 */
export function denyNamesFor(
  inheritedToolNames: Iterable<string>,
  disabled: ReadonlySet<string>,
  visibleResourceServers: number,
): string[] {
  const deny: string[] = []
  for (const name of inheritedToolNames) {
    if (typeof name !== 'string' || name === '') continue
    if (isServerTool(name, disabled)) deny.push(name)
    else if (visibleResourceServers === 0 && RESOURCE_TOOLS.includes(name)) deny.push(name)
  }
  return [...new Set(deny)].sort()
}

/** 资源工具调用的 `server` 参数。 */
export function resourceServerArg(args: unknown): string | null {
  if (typeof args !== 'object' || args === null) return null
  const server = (args as { server?: unknown }).server
  return typeof server === 'string' ? server : null
}

/** 官方 manager 视图里的服务器是否已挂载出资源 provider（停用或加载失败的不算）。 */
export function hasResourceProvider(status: unknown): boolean {
  if (typeof status !== 'object' || status === null) return false
  const record = status as { state?: unknown; reason?: unknown }
  if (record.state === 'disabled') return false
  if (record.state === 'failed' && (record.reason === 'load' || record.reason === 'cleanup')) return false
  return true
}
