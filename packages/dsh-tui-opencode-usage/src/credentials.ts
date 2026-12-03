/** 找到的一把 opencode-go key，以及它来自哪一层。 */
export interface UsageCredential {
  readonly key: string
  readonly source: 'env' | 'dsh'
}

const ACCOUNT_PREFIX = 'DSH_OPENCODE_GO_ACCOUNT_'

/**
 * 从 `.credentials.yaml` 的 `refs:` 段取 opencode-go 的 key。
 * 只认该前缀的行，不做完整 YAML 解析：这份文件属于宿主，插件只借一个值。
 */
export function refsCredential(text: string): string | undefined {
  let inRefs = false
  for (const line of text.split(/\r?\n/)) {
    if (/^refs\s*:\s*$/.test(line)) {
      inRefs = true
      continue
    }
    if (inRefs && /^\S/.test(line)) inRefs = false
    if (!inRefs) continue
    const match = /^\s+([A-Za-z0-9_]+):\s*(\S+)\s*$/.exec(line)
    if (match === null) continue
    const key = match[1]
    const value = match[2]
    if (key === undefined || value === undefined) continue
    if (key.startsWith(ACCOUNT_PREFIX) && value !== '') return value
  }
  return undefined
}

/** 环境变量优先，其次宿主凭据文件；都找不到就是不显示，不是错误。 */
export function findCredential(
  env: Record<string, string | undefined>,
  readText: (path: string) => string | undefined,
  credentialsPath: string,
): UsageCredential | undefined {
  const fromEnv = env.OPENCODE_API_KEY
  if (typeof fromEnv === 'string' && fromEnv !== '') return { key: fromEnv, source: 'env' }
  const text = readText(credentialsPath)
  if (text === undefined) return undefined
  const key = refsCredential(text)
  return key === undefined ? undefined : { key, source: 'dsh' }
}
