import { detailText, peakTone, usageText, usageTone } from './format.js'
import { peakTier, peakWindows, type PeakMultiplier, type PeakTier } from './peak.js'
import type { UsageSnapshot } from './usage.js'

/**
 * 只有 opencode-go 的用量显示在底栏。
 * 实测 provider id 是 `dsh-opencode-go`（由 dsh-opencode-go 插件注册）。判据是**包含**
 * `opencode-go` 或 `opencodego`，不做全等，也不放宽到任意 `opencode…go`。
 */
const PROVIDER_PATTERN = /opencode-?go/i

export function isOpencodeGoProvider(provider: string): boolean {
  return PROVIDER_PATTERN.test(provider)
}

export interface PlanInput {
  readonly selection: { readonly provider: string; readonly model: string } | undefined
  readonly snapshot: UsageSnapshot | undefined
  /** 当前模型的倍率表；目录未取到或模型不在其中时为 `undefined`。 */
  readonly multipliers: readonly PeakMultiplier[] | undefined
  readonly now: Date
  /** 最近一次取数是否失败。 */
  readonly failed: boolean
}

export interface FieldPlan {
  readonly visible: boolean
  /** 底栏上的整段文本：`off|0%|13%|13%`，无峰谷模型是 `0%|13%|13%`。 */
  readonly text: string
  readonly tone: 'dim' | 'success' | 'warning' | 'error'
  readonly detail: string
}

const HIDDEN: FieldPlan = { visible: false, text: '', tone: 'dim', detail: '' }

/**
 * 一次渲染要写成什么样。**一个字段**而不是两段：宿主在相邻字段之间硬插 ` · `
 * （`StatusLine` 的 FieldLine），两段永远拼不成 `off|0%|13%|13%`。
 * 代价是整段只有一个颜色，所以峰谷档独占颜色、用量告警改用 `!` 标记。
 */
export function planFields(input: PlanInput): FieldPlan {
  const { selection, snapshot, multipliers, now, failed } = input
  if (selection === undefined || !isOpencodeGoProvider(selection.provider) || snapshot === undefined) return HIDDEN
  const tier = peakTier(multipliers, now)
  const text = tier === undefined ? usageText(snapshot) : tier + '|' + usageText(snapshot)
  // 峰谷档绝对优先：`off` 必须绿、`on` 必须红。用量告警改用文本标记（见 usageText），
  // 因为一个字段只有一个 tone。不参与峰谷计价的模型没有这层冲突，仍按用量阈值着色。
  const tone: FieldPlan['tone'] = tier === undefined ? usageTone(snapshot) : peakTone(tier)
  return {
    visible: true,
    text,
    tone,
    detail: detailText({ snapshot, tier, failed, windows: peakWindows(multipliers ?? []) }),
  }
}

export type { PeakTier }