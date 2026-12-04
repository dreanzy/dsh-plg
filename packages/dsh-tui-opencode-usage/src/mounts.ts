/**
 * dsh-tui 的进程级挂载账本（`~/.dsh-tui/session-mounts.json`）：每个 TUI 进程登记它
 * 此刻挂着的会话。插件在 TUI 进程内，按 `process.pid` 就能认准"屏幕上的那个会话"——
 * 这是 `sessions.list()` 的进入顺序给不了的区分（后台会话也会进 store）。
 *
 * shortcut: 依赖 TUI 的私有文件，格式变了只会表现为"退回启发式"，不会报错；
 * 登记在 `docs/dsh-api-watch.md` 的 tui-session-mounts 条目。
 */
export function parseMountedSession(text: string | undefined, pid: number): string | undefined {
  if (text === undefined) return undefined
  try {
    const parsed = JSON.parse(text) as { owners?: unknown }
    const owners = parsed.owners
    if (!Array.isArray(owners)) return undefined
    for (const owner of owners) {
      if (owner === null || typeof owner !== 'object') continue
      const record = owner as { pid?: unknown; sessionIds?: unknown }
      if (record.pid !== pid) continue
      const ids = record.sessionIds
      if (!Array.isArray(ids)) return undefined
      const first = ids[0]
      return typeof first === 'string' && first !== '' ? first : undefined
    }
  } catch {
    // 文件正在被写、或格式变了：当作没有，退回启发式。
  }
  return undefined
}
