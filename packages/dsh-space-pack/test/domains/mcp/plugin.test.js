import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, name, inject } from '../../../lib/domains/mcp/index.js'
import { INVENTORY_SECTION } from '../../../lib/domains/mcp/inventory-section.js'

// apply 会异步读策略文件；不隔离开就会读到跑测试的人自己的 $DSH_HOME。
process.env['DSH_HOME'] = await mkdtemp(join(tmpdir(), 'dmp-plugin-'))

const MCP = '@deepseek-ai/dsh-mcp-client'

function fakeLoader(entries) {
  return { *entries() { for (const entry of entries) yield entry } }
}

function mcpEntry({ id, serverName, command = 'npx' }) {
  return {
    options: { id, name: MCP, config: { transport: 'stdio', serverName, command } },
    parent: { tree: { filename: 'D:\\p\\mcp.cordis.yml' } },
  }
}

function fakeCtx(services) {
  const sections = []
  const routes = []
  const effects = []
  const warns = []
  return {
    sections,
    routes,
    effects,
    warns,
    get: (key) => services[key],
    inject: (_names, callback) => { callback() },
    effect: (callback) => { effects.push(callback()) },
    logger: { info() {}, warn: (message) => warns.push(message) },
  }
}

const systemPrompt = {
  section: (spec) => { systemPrompt.__sections.push(spec); return () => {} },
  __sections: [],
  getSectionOrder: (key) => (key === 'MCP_SERVERS' ? 3100 : undefined),
}

function connection() {
  return { fetch: { register: (spec) => { connection.__routes.push(spec); return () => {} } } }
}
connection.__routes = []

test('插件声明', () => {
  assert.equal(name, 'dsh-mcp-pack')
  assert.deepEqual([...inject], ['loader'])
})

test('apply 注册五条路由，且不在 root 上注册名册段', () => {
  systemPrompt.__sections.length = 0
  connection.__routes.length = 0
  const ctx = fakeCtx({ loader: fakeLoader([mcpEntry({ id: 'a', serverName: 'playwright' })]), systemPrompt, connection: connection() })
  apply(ctx)
  // root 段故意不注册：宿主禁止同层同名段重复注册，root 段会让每个 agent 的段都冲突。
  const section = systemPrompt.__sections.find((spec) => spec.name === INVENTORY_SECTION)
  assert.equal(section, undefined, 'root 段不该被注册')
  const paths = connection.__routes.map((spec) => spec.path).sort()
  assert.deepEqual(paths, [
    '/api/mcp-pack/apply',
    '/api/mcp-pack/diag',
    '/api/mcp-pack/global',
    '/api/mcp-pack/servers',
    '/api/mcp-pack/workspace',
  ])
})

/** 轮询等待条件成立：首次重算要读盘，固定等待在不同机器上不稳。 */
async function waitFor(check, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return check()
}

test('没有 systemPrompt 时不抛错，只 warn', () => {
  const ctx = fakeCtx({ loader: fakeLoader([]), connection: connection() })
  assert.doesNotThrow(() => apply(ctx))
})

test('没有 connection 时不抛错', () => {
  const ctx = fakeCtx({ loader: fakeLoader([]), systemPrompt })
  assert.doesNotThrow(() => apply(ctx))
})

test('托管 server 挂载失败记进自检快照，不再只落一行日志', async () => {
  // 改前：挂载抛错只 `logger.warn` 一行，面板上「当前生效」照常显示，用户以为配好了。
  // 现在失败原因进 diag，面板据此在定义区上方摊出来。
  const home = process.env['DSH_HOME']
  const dir = join(home, 'config', 'space-pack', 'mcp')
  await mkdir(dir, { recursive: true })
  const serversFile = join(dir, 'servers.json')
  const packsFile = join(dir, 'packs.json')
  await writeFile(
    serversFile,
    JSON.stringify({ version: 1, servers: { srv: { transport: 'stdio', command: 'node' } } }),
  )
  // 只有 eager 才真挂：dynamic 行按需连接，不经过这条路径。
  await writeFile(
    packsFile,
    JSON.stringify({ version: 1, packs: { default: { name: '默认', rows: { 'own:srv': { mode: 'eager' } } } } }),
  )
  try {
    const loader = {
      *entries() {},
      internal: { async import() { return { apply() {} } } },
    }
    connection.__routes.length = 0
    const ctx = fakeCtx({ loader, connection: connection() })
    ctx.plugin = () => {
      throw new Error('宿主拒绝挂载')
    }
    apply(ctx)
    const spec = connection.__routes.find((route) => route.path === '/api/mcp-pack/diag')
    assert.ok(spec, 'diag 路由没注册')
    let seen = null
    for (let attempt = 0; attempt < 120 && seen === null; attempt += 1) {
      const response = await spec.fetch(new Request('http://x/api/mcp-pack/diag', { method: 'POST', body: '{}' }))
      const payload = await response.json()
      const errors = payload.value && payload.value.mountErrors
      if (errors !== undefined && typeof errors.srv === 'string') seen = errors.srv
      else await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.match(String(seen), /宿主拒绝挂载/u)
  } finally {
    await rm(serversFile, { force: true })
    await rm(packsFile, { force: true })
  }
})