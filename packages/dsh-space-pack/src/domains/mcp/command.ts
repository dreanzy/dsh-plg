/**
 * MCP 域的 `/sp mcp` 入口。
 *
 * 骨架在 `src/core` 的 `registerSpaceCommand`；本域的 pack 是「组级布尔 +
 * 逐行字段」，不是逐项布尔，所以摘要只说覆盖了几行、几个组。
 *
 * 写后必须走 mcp 自己的重算链（策略重读 → 闸门 → 挂载同步）：只改文件不会让已经挂上
 * 的 server 掉下来，也不会让该挂的挂上去。这条链由入口以 `reapply` 注入。
 */

import { summarizeNames, type BindChoice, type BindDomain, type BindView } from '../../core/index.js'
import { readOfficial, type GetService } from './official.js'
import { defaultPackOf } from './policy.js'
import { applyCommands, loadState } from './store.js'
import { DEFAULT_PACK_ID, DEFAULT_PACK_NAME, type GroupRegistry, type McpPack } from './types.js'

/** 命令面需要的最小 ctx。 */
export interface CommandContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { warn(message: string): void }
}

/** 一张 pack 相对 default 改了什么：逐行与组级都列出名字。 */
function summaryOf(pack: McpPack, base: McpPack, registry: GroupRegistry): string {
  const rows: string[] = []
  for (const [key, value] of Object.entries(pack.rows)) {
    if (JSON.stringify(base.rows[key]) === JSON.stringify(value)) continue
    rows.push(key.replace(/^[^:]*:/u, ''))
  }
  const on: string[] = []
  const off: string[] = []
  for (const [key, value] of Object.entries(pack.groups)) {
    if (base.groups[key] === value) continue
    const name = registry.groups.find((group) => group.id === key)?.name ?? key
    if (value) on.push(name)
    else off.push(name)
  }
  return [
    summarizeNames('覆盖', rows),
    summarizeNames('组开', on),
    summarizeNames('组关', off),
  ].filter((part) => part !== '').join(' · ')
}

async function viewOf(context: CommandContext, cwd: string): Promise<BindView> {
  const official = readOfficial(context as unknown as GetService)
  // R8：官方 mcp-manager 不在时 MCP 域显式不可用；/sp mcp 报同一原因。
  if (!official.available) throw new Error(official.reason ?? '官方 mcp-manager 不可用')
  const state = await loadState(cwd)
  const base = defaultPackOf(state.packs)
  const choices: BindChoice[] = []
  for (const id of Object.keys(state.packs.packs).sort()) {
    const pack = state.packs.packs[id]
    if (pack === undefined) continue
    const builtin = id === DEFAULT_PACK_ID
    choices.push({
      id,
      name: builtin ? DEFAULT_PACK_NAME : pack.name,
      builtin,
      summary: builtin ? '' : summaryOf(pack, base, state.groups),
    })
  }
  return { binding: state.binding, packId: state.packId, choices }
}

/** 交给命令面：读视图 + 写绑定（写后走 mcp 的重算链）。 */
export function bindDomain(context: CommandContext, reapply: () => Promise<void>): BindDomain {
  return {
    id: 'mcp',
    view: (cwd) => viewOf(context, cwd),
    apply: async (cwd, packId) => {
      const state = await applyCommands(cwd, [{ op: 'bind', cwd, packId }])
      // 不等写后动作：命令只回一行文本，让用户为「重新落地」的耗时买单不值得。
      // 失败只 warn —— 策略已经写进盘里，落地会在下一次清单变化时补上。
      void reapply().catch((thrown: unknown) => {
        context.logger.warn(`dsh-mcp-pack: 命令绑定后重新落地失败（策略已写入）：${String(thrown)}`)
      })
      return { warnings: state.warnings }
    },
  }
}
