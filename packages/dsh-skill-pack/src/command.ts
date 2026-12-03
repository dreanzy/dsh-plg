/**
 * `/pack-skill`：把当前工作区的 skill 绑定改到某张 pack。
 *
 * 骨架在 `@dreanzy/dsh-pack-core` 的 `registerBindCommand`（解析、选择面板、`default`
 * 解绑、写后复核、结果文本）。这里只提供本包的读写入口与「覆盖了几项」这一行说明。
 *
 * 写后必须调 `reapply()`：保存策略不触碰 skill 注册表，不会发出 `skills/change`，
 * 不主动重新落地的话，同一条命令改完要等新会话才生效。
 */

import { dirname } from 'node:path'
import {
  registerBindCommand,
  summarizeNames,
  activeAgentOf,
  cwdFromAgent,
  watchWorkspaceFile,
  type BindChoice,
  type BindView,
} from '@dreanzy/dsh-pack-core'
import { defaultPackOf } from './policy.js'
import { applyCommands, loadState, workspacesPath } from './store.js'
import { DEFAULT_PACK_ID, DEFAULT_PACK_NAME, type GroupRegistry, type Pack } from './types.js'

/** 命令面需要的最小 ctx。 */
export interface CommandContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { warn(message: string): void }
}

/** 一张 pack 相对 default 改了几项。 */
/** 一张 pack 相对 default 改了什么：逐项与整组都列出名字，只给计数等于没说。 */
function coverageOf(pack: Pack, base: Pack, registry: GroupRegistry): string {
  const on: string[] = []
  const off: string[] = []
  for (const [key, value] of Object.entries(pack.items)) {
    if (base.items[key] === value) continue
    if (value) on.push(key)
    else off.push(key)
  }
  for (const [key, value] of Object.entries(pack.groups)) {
    if (base.groups[key] === value) continue
    const name = registry.groups.find((group) => group.id === key)?.name ?? key
    if (value) on.push(name)
    else off.push(name)
  }
  return [summarizeNames('关闭', off), summarizeNames('开启', on)].filter((part) => part !== '').join(' · ')
}

/** 面板一行：当前 / 默认 + 覆盖条数。 */
function noteOf(id: string, state: Awaited<ReturnType<typeof loadState>>, base: Pack): string {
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

/**
 * 注册命令。没有 `commands` 服务（headless、测试 profile）时静默跳过：
 * 那是「没有命令面」，不是故障，与 `connection` 的处理一致。
 */
export function installBindCommand(context: CommandContext, reapply: () => Promise<void>): void {
  context.inject(['commands'], () => {
    const dispose = registerBindCommand({
      ctx: context,
      domain: 'skill',
      command: 'pack-skill',
      title: 'skill',
      description: 'Bind this workspace to a skill pack',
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
          context.logger.warn(`dsh-skill-pack: 命令绑定后重新落地失败（策略已写入）：${String(thrown)}`)
        })
        return { warnings: state.warnings }
      },
    })
    if (dispose === null) {
      context.logger.warn('dsh-skill-pack: commands 服务在册但没有 register，/pack-skill 未注册')
      return
    }
    context.effect(() => dispose)
  })
}
