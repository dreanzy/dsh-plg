/**
 * `/pack-mcp`：把当前工作区的 MCP 绑定改到某张 pack。
 *
 * 骨架在 `@dreanzy/dsh-pack-core` 的 `registerBindCommand`。本包的 pack 是「组级布尔 +
 * 逐行字段」，不是逐项布尔，所以副标题只说覆盖了几行、几个组。
 *
 * 写后必须走 mcp 自己的重算链（策略重读 → 闸门 → 挂载同步）：只改文件不会让已经挂上
 * 的 server 掉下来，也不会让该挂的挂上去。这条链由入口以 `reapply` 注入。
 */

import { dirname } from 'node:path'
import { registerBindCommand, summarizeNames, activeAgentOf, cwdFromAgent, watchWorkspaceFile, type BindChoice, type BindView } from '@dreanzy/dsh-pack-core'
import { defaultPackOf } from './policy.js'
import { applyCommands, loadState, workspacesPath } from './store.js'
import { DEFAULT_PACK_ID, DEFAULT_PACK_NAME, type GroupRegistry, type McpPack } from './types.js'

/** 命令面需要的最小 ctx。 */
export interface CommandContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { warn(message: string): void }
}

/** 一张 pack 相对 default 改了什么：逐行与组级都列出名字。 */
function coverageOf(pack: McpPack, base: McpPack, registry: GroupRegistry): string {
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

function noteOf(
  id: string,
  state: { packId: string; packs: { packs: Readonly<Record<string, McpPack>> }; groups: GroupRegistry },
  base: McpPack,
): string {
  const parts: string[] = []
  if (id === state.packId) parts.push('当前')
  if (id === DEFAULT_PACK_ID) {
    parts.push('默认')
    return parts.join(' · ')
  }
  const pack = state.packs.packs[id]
  const coverage = pack === undefined ? '' : coverageOf(pack, base, state.groups)
  if (coverage !== '') parts.push(coverage)
  return parts.join(' · ')
}

async function viewOf(cwd: string): Promise<BindView> {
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
      note: noteOf(id, state, base),
    })
  }
  return { binding: state.binding, packId: state.packId, choices }
}

/** 注册命令。没有 `commands` 服务时静默跳过。 */
export function installBindCommand(context: CommandContext, reapply: () => Promise<void>): void {
  context.inject(['commands'], () => {
    const dispose = registerBindCommand({
      ctx: context,
      domain: 'mcp',
      command: 'pack-mcp',
      title: 'mcp',
      description: 'Bind this workspace to an MCP pack',
      // 命令描述里带「当前：X」：换会话时由 core 重注册一次。
      current: async () => {
        const agent = activeAgentOf(context)
        const cwd = cwdFromAgent(agent)
        if (cwd === null) return null
        const state = await loadState(cwd)
        return state.pack?.name ?? DEFAULT_PACK_NAME
      },
      watch: (notify) => watchWorkspaceFile(dirname(workspacesPath()), 'workspaces.json', notify),
      view: (cwd) => viewOf(cwd),
      apply: async (cwd, packId) => {
        const state = await applyCommands(cwd, [{ op: 'bind', cwd, packId }])
        // 不等写后动作：命令只回一行文本，让用户为「重新落地」的耗时买单不值得。
        // 失败只 warn —— 策略已经写进盘里，落地会在下一次清单变化时补上。
        void reapply().catch((thrown: unknown) => {
          context.logger.warn(`dsh-mcp-pack: 命令绑定后重新落地失败（策略已写入）：${String(thrown)}`)
        })
        return { warnings: state.warnings }
      },
    })
    if (dispose === null) {
      context.logger.warn('dsh-mcp-pack: commands 服务在册但没有 register，/pack-mcp 未注册')
      return
    }
    context.effect(() => dispose)
  })
}
