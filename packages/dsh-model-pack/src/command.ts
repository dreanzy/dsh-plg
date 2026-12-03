/**
 * `/pack-model`：把当前工作区的模型绑定改到某张 pack。
 *
 * 骨架在 `@dreanzy/dsh-pack-core` 的 `registerBindCommand`。本包的 pack 只有会话路由与
 * 至多四档，副标题按「会话路由 / 档位数」说。
 *
 * 与前三个领域不同，绑定**不改变当前会话的模型**：路由在会话创建时写进会话日志。
 * 写后要做的是同步进程级默认模型、并刷新空白会话的模型位，所以结果文本必须如实
 * 说明「新会话生效」。
 */

import { dirname } from 'node:path'
import { registerBindCommand, summarizeNames, activeAgentOf, cwdFromAgent, watchWorkspaceFile, type BindChoice, type BindView } from '@dreanzy/dsh-pack-core'
import { DEFAULT_PACK, DEFAULT_PACK_ID, type Pack } from './pack.js'
import { applyCommands, loadState, workspacesPath, type PackPathOptions } from './policy.js'

/** 命令面需要的最小 ctx。 */
export interface CommandContext {
  get(name: string): unknown
  inject(names: readonly string[], callback: () => void): unknown
  effect(callback: () => () => void): unknown
  logger: { warn(message: string): void }
}

/** 一张 pack 相对 default 改了多少：会话路由与档位分开数。 */
function coverageOf(pack: Pack, base: Pack): string {
  const parts: string[] = []
  const route = pack.session
  const baseRoute = base.session
  const routeSame =
    (route === undefined && baseRoute === undefined) ||
    (route !== undefined &&
      baseRoute !== undefined &&
      route.provider === baseRoute.provider &&
      route.model === baseRoute.model &&
      (route.reasoningEffort ?? '') === (baseRoute.reasoningEffort ?? ''))
  if (!routeSame && route !== undefined) parts.push(`会话路由 ${route.provider}/${route.model}`)
  const tiers: string[] = []
  for (const [id, tier] of Object.entries(pack.tiers)) {
    if (base.tiers[id as keyof typeof base.tiers] !== undefined) continue
    tiers.push((tier as { name?: string } | undefined)?.name ?? id)
  }
  const tierText = summarizeNames('档位', tiers)
  if (tierText !== '') parts.push(tierText)
  return parts.join(' · ')
}

function noteOf(
  id: string,
  state: { packId: string; packs: { packs: Readonly<Record<string, Pack>> } },
  base: Pack,
): string {
  const parts: string[] = []
  if (id === state.packId) parts.push('当前')
  if (id === DEFAULT_PACK_ID) {
    parts.push('默认')
    return parts.join(' · ')
  }
  const pack = state.packs.packs[id]
  const coverage = pack === undefined ? '' : coverageOf(pack, base)
  if (coverage !== '') parts.push(coverage)
  return parts.join(' · ')
}

async function viewOf(cwd: string, options: PackPathOptions): Promise<BindView> {
  const state = await loadState(cwd, options)
  const base = state.packs.packs[DEFAULT_PACK_ID] ?? DEFAULT_PACK
  const choices: BindChoice[] = []
  for (const id of Object.keys(state.packs.packs).sort()) {
    const pack = state.packs.packs[id]
    if (pack === undefined) continue
    const builtin = id === DEFAULT_PACK_ID
    choices.push({
      id,
      name: builtin ? DEFAULT_PACK.name : pack.name,
      builtin,
      note: noteOf(id, state, base),
    })
  }
  return { binding: state.binding, packId: state.packId, choices }
}

/**
 * 注册命令。没有 `commands` 服务时静默跳过。
 *
 * `options` 透传给 policy 的路径解析：生产不传（走 `$DSH_HOME`），测试用它把根目录
 * 钉在临时目录上，不必改全局环境变量——这个包的其它用例在同进程里断言 `DSH_HOME`。
 */
export function installBindCommand(
  context: CommandContext,
  reapply: () => Promise<void>,
  options: PackPathOptions = {},
): void {
  context.inject(['commands'], () => {
    const dispose = registerBindCommand({
      ctx: context,
      domain: 'model',
      command: 'pack-model',
      title: 'model',
      description: 'Bind this workspace to a model pack',
      note: '当前会话的模型不变，新会话生效。',
      // 命令描述里带「当前：X」：换会话时由 core 重注册一次。
      current: async () => {
        const agent = activeAgentOf(context)
        const cwd = cwdFromAgent(agent)
        if (cwd === null) return null
        const state = await loadState(cwd)
        return state.pack?.name ?? DEFAULT_PACK.name
      },
      watch: (notify) => watchWorkspaceFile(dirname(workspacesPath()), 'workspaces.json', notify),
      view: (cwd) => viewOf(cwd, options),
      apply: async (cwd, packId) => {
        const state = await applyCommands(cwd, [{ op: 'bind', cwd, packId }], options)
        // 不等写后动作：命令只回一行文本，让用户为「重新落地」的耗时买单不值得。
        // 失败只 warn —— 策略已经写进盘里，落地会在下一次清单变化时补上。
        void reapply().catch((thrown: unknown) => {
          context.logger.warn(`model-pack: 命令绑定后重新落地失败（策略已写入）：${String(thrown)}`)
        })
        return { warnings: state.warnings }
      },
    })
    if (dispose === null) {
      context.logger.warn('model-pack: commands 服务在册但没有 register，/pack-model 未注册')
      return
    }
    context.effect(() => dispose)
  })
}
