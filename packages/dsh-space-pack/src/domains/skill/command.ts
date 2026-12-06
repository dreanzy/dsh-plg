/**
 * 技能域的 `/sp skill` 入口。
 *
 * 骨架在 `src/core` 的 `registerSpaceCommand`；这里只提供本域的读写入口与
 * 「覆盖了几项」这一行摘要。
 *
 * 写后必须调 `reapply()`：保存策略不触碰 skill 注册表，不会发出 `skills/change`，
 * 不主动重新落地的话，同一条命令改完要等新会话才生效。
 */

import { summarizeNames, type BindChoice, type BindDomain, type BindView } from '../../core/index.js'
import { defaultPackOf } from './policy.js'
import { applyCommands, loadState } from './store.js'
import { DEFAULT_PACK_ID, DEFAULT_PACK_NAME, type GroupRegistry, type Pack } from './types.js'

/** 命令面需要的最小 ctx。 */
export interface CommandContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { warn(message: string): void }
}

/** 一张 pack 相对 default 改了什么：逐项与整组都列出名字，只给计数等于没说。 */
function summaryOf(pack: Pack, base: Pack, registry: GroupRegistry): string {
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
      summary: builtin ? '' : summaryOf(pack, base, state.groups),
    })
  }
  return { binding: state.binding, packId: state.packId, choices }
}

/** 交给命令面：读视图 + 写绑定（写后重新落地）。 */
export function bindDomain(context: CommandContext, reapply: () => Promise<void>): BindDomain {
  return {
    id: 'skill',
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
  }
}
