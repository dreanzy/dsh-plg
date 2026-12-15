import { dshPath } from '@deepseek-ai/dsh-home-paths'

/** 本包在 DSH home 下的 owner 目录名（包名去掉 scope 与 `dsh-` 前缀）。 */
export const SPACE_PACK_OWNER = 'space-pack'

export type SpacePackCategory = 'config' | 'cache' | 'state'

/** 本包自有文件：`$DSH_HOME/<category>/space-pack/...`。 */
export function spacePackPath(category: SpacePackCategory, ...segments: string[]): string {
  return dshPath(category, SPACE_PACK_OWNER, ...segments)
}

/** 同 {@link spacePackPath}，`home` 只给测试或显式配置覆盖根目录。 */
export function spacePackPathIn(
  home: string | undefined,
  category: SpacePackCategory,
  ...segments: string[]
): string {
  if (home === undefined || home.trim() === '') return spacePackPath(category, ...segments)
  return dshPath({ category, dshHome: home }, SPACE_PACK_OWNER, ...segments)
}
