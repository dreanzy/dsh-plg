import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { SPACE_PACK_OWNER, spacePackPathIn, type SpacePackCategory } from './paths.js'

/**
 * 旧目录（0.2.2 线）到 `dshPath` 分类目录的映射。
 *
 * 只迁本包已知文件：`packs/` 下的策略配置、派生缓存与诊断快照，以及混在宿主
 * `logs/` 里的两份插件日志。宿主的日志、profiles 与临时文件不在范围。
 */
interface LegacyEntry {
  readonly old: readonly string[]
  readonly category: SpacePackCategory
  readonly target: readonly string[]
}

const ENTRIES: readonly LegacyEntry[] = [
  { old: ['packs', 'skill', 'packs.json'], category: 'config', target: ['skill', 'packs.json'] },
  { old: ['packs', 'skill', 'groups.json'], category: 'config', target: ['skill', 'groups.json'] },
  { old: ['packs', 'skill', 'workspaces.json'], category: 'config', target: ['skill', 'workspaces.json'] },
  { old: ['packs', 'model', 'packs.json'], category: 'config', target: ['model', 'packs.json'] },
  { old: ['packs', 'model', 'prompts.json'], category: 'config', target: ['model', 'prompts.json'] },
  { old: ['packs', 'model', 'workspaces.json'], category: 'config', target: ['model', 'workspaces.json'] },
  { old: ['packs', 'mcp', 'packs.json'], category: 'config', target: ['mcp', 'packs.json'] },
  { old: ['packs', 'mcp', 'groups.json'], category: 'config', target: ['mcp', 'groups.json'] },
  { old: ['packs', 'mcp', 'workspaces.json'], category: 'config', target: ['mcp', 'workspaces.json'] },
  { old: ['packs', 'mcp', 'servers.json'], category: 'config', target: ['mcp', 'servers.json'] },
  { old: ['packs', 'mcp', 'diag.json'], category: 'state', target: ['mcp', 'diag.json'] },
  { old: ['packs', 'plugin', 'packs.json'], category: 'config', target: ['plugin', 'packs.json'] },
  { old: ['packs', 'plugin', 'groups.json'], category: 'config', target: ['plugin', 'groups.json'] },
  { old: ['packs', 'plugin', 'workspaces.json'], category: 'config', target: ['plugin', 'workspaces.json'] },
  { old: ['packs', 'plugin', 'catalog.json'], category: 'cache', target: ['plugin', 'catalog.json'] },
  { old: ['packs', 'space', 'settings.json'], category: 'config', target: ['space', 'settings.json'] },
  { old: ['logs', 'bind-command.log'], category: 'state', target: ['logs', 'bind-command.log'] },
  { old: ['logs', 'skill-pack-diagnose.log'], category: 'state', target: ['logs', 'skill-pack-diagnose.log'] },
]

const MARKER = ['migrations', 'home-v1.json'] as const

export interface HomeMigrationResult {
  readonly status: 'already-migrated' | 'migrated'
  /** 本次复制并校验通过的 `category/space-pack/...`。 */
  readonly copied: readonly string[]
  /** 新路径已有同字节文件，或并发者先发布了同字节文件。 */
  readonly skippedExisting: readonly string[]
  /** 新路径已有不同内容；保留新文件、不覆盖，旧文件不动。 */
  readonly conflicts: readonly string[]
}

function labelOf(entry: LegacyEntry): string {
  return [entry.category, SPACE_PACK_OWNER, ...entry.target].join('/')
}

function completed(marker: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(marker, 'utf8')) as { version?: unknown }
    return parsed.version === 1
  } catch {
    return false
  }
}

function sameBytes(a: string, b: string): boolean {
  if (statSync(a).size !== statSync(b).size) return false
  const hash = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
  return hash(a) === hash(b)
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code
}

/**
 * 启动时一次性把旧目录复制进新路径，返回本次结果。
 *
 * 新路径只发布校验过字节的副本，且绝不覆盖已存在的文件；逐个文件拷完才写完成标记。
 * 中途失败不写标记，下次重跑只会补缺失项。标记存在后不再读旧目录，避免旧副本在
 * 新数据被删后复活。旧文件全程保留，由人工确认验收后再删。
 */
export function migrateLegacySpacePackHome(dshHome?: string): HomeMigrationResult {
  const root = dshHome !== undefined && dshHome.trim() !== '' ? dshHome : resolveDshHome()
  const marker = spacePackPathIn(root, 'state', ...MARKER)
  if (completed(marker)) {
    return { status: 'already-migrated', copied: [], skippedExisting: [], conflicts: [] }
  }

  const copied: string[] = []
  const skippedExisting: string[] = []
  const conflicts: string[] = []

  for (const entry of ENTRIES) {
    const label = labelOf(entry)
    const source = join(root, ...entry.old)
    let sourceStat
    try {
      sourceStat = statSync(source)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue
      throw new Error(`space-pack: 无法读取旧文件 ${label}：${String(error)}`)
    }
    if (!sourceStat.isFile()) continue

    const destination = spacePackPathIn(root, entry.category, ...entry.target)
    if (existsSync(destination)) {
      if (sameBytes(source, destination)) skippedExisting.push(label)
      else conflicts.push(label)
      continue
    }

    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
    const temp = `${destination}.migrating-${process.pid}.tmp`
    try {
      copyFileSync(source, temp)
      chmodSync(temp, sourceStat.mode & 0o777)
      if (!sameBytes(source, temp)) throw new Error('副本字节校验不一致')
      try {
        // 同目录硬链接原子发布，目标已存在时失败，绝不替换。
        linkSync(temp, destination)
      } catch (error) {
        const code = errorCode(error)
        if ((code === 'EEXIST' || code === 'EPERM') && existsSync(destination)) {
          if (sameBytes(source, destination)) skippedExisting.push(label)
          else conflicts.push(label)
          continue
        }
        throw error
      }
      copied.push(label)
    } catch (error) {
      throw new Error(`space-pack: 迁移 ${label} 失败，旧文件未动：${String(error)}`)
    } finally {
      try {
        unlinkSync(temp)
      } catch {
        // temp 可能尚未创建或已被发布；清理残留失败不改变已完成文件的结论。
      }
    }
  }

  mkdirSync(dirname(marker), { recursive: true, mode: 0o700 })
  const tempMarker = `${marker}.${process.pid}.tmp`
  const record = { version: 1, completedAt: new Date().toISOString(), copied, skippedExisting, conflicts }
  try {
    writeFileSync(tempMarker, JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tempMarker, marker)
  } catch (error) {
    try {
      unlinkSync(tempMarker)
    } catch {
      // 同上。
    }
    throw new Error(`space-pack: 写迁移完成标记失败，下次会重跑：${String(error)}`)
  }
  return { status: 'migrated', copied, skippedExisting, conflicts }
}
