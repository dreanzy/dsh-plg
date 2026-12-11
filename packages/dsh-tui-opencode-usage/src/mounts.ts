/**
 * dsh-tui 的进程级挂载账本（`~/.dsh-tui/session-mounts.json`）。
 *
 * 注意它记的是**该进程挂着的全部会话**（attached 的那个 + 每个 parked 的后台会话），
 * 不是"屏幕上那一个"——集合没有顺序语义。所以它只用来做两件事：判断本进程是否还挂着
 * 某个会话、以及在**只有一个**挂载会话时当作初始值；多会话时不能猜。
 *
 * 返回的集合**去重**：账本由 `agents.list()` 推出，而 agent 从七条以上路径创建
 * （`/new`、`/resume`、`/bg`、fork、rewind、**model switch**、boot attach），切换模
 * 型会让同一个 SessionId 在列表里出现两次。不去重时长度变成 2 而实际只有一个会话，
 * 于是"只有一个挂载才当初始值"那条判断被永久跳过，底栏一直空白。
 *
 * shortcut: 依赖 TUI 的私有文件，格式变了只会表现为"退回启发式"，不会报错；
 * 登记在 `docs/dsh-api-watch.md` 的 tui-session-mounts 条目。
 */
export function parseMountedSessions(text: string | undefined, pid: number): readonly string[] {
  if (text === undefined) return []
  try {
    const parsed = JSON.parse(text) as { owners?: unknown }
    const owners = parsed.owners
    if (!Array.isArray(owners)) return []
    for (const owner of owners) {
      if (owner === null || typeof owner !== 'object') continue
      const record = owner as { pid?: unknown; sessionIds?: unknown }
      if (record.pid !== pid) continue
      const ids = record.sessionIds
      if (!Array.isArray(ids)) return []
      return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]
    }
  } catch {
    // 文件正在被写、或格式变了：当作没有，退回启发式。
  }
  return []
}
