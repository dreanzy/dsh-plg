/**
 * 顶掉官方 `mcp-resource-servers` 段的 agent 作用域副本。
 *
 * 官方段名与文本格式是宿主实现细节：升级 DSH 时若改格式，这里要跟着改
 * （登记在 docs/dsh-api-watch.md 的 MCP 观察项）。只列当前工作区启用的服务器。
 */
export const RESOURCE_SERVERS_SECTION = 'mcp-resource-servers'

export function resourceServersText(visibleServers: readonly string[]): string {
  if (visibleServers.length === 0) return ''
  const names = [...visibleServers].sort()
  return (
    '## MCP resource servers\n\n'
    + 'Use list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names '
    + `as the server argument: ${JSON.stringify(names)}.`
  )
}
