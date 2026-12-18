import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPanel, walk } from '../../../../../scripts/test-helpers/panel.mjs'

const CLIENT = new URL('../../../client/client.js', import.meta.url)

process.env['DSH_HOME'] = await mkdtemp(join(tmpdir(), 'dmp-routes-'))
const routes = await import('../../../lib/domains/mcp/routes.js')
const { handleGlobal, handleWorkspace, handleApply, parseCommands } = routes
const { packsPath, groupsPath, workspacesPath } = await import('../../../lib/domains/mcp/store.js')

const SERVER_ROW = '@deepseek-ai/dsh-mcp-manager/server'

function serverRow(serverName, config, { disabled = false } = {}) {
  return {
    entry: {
      options: { id: `mcp-server-${serverName}`, name: SERVER_ROW, config: { serverName, ...config } },
      disabled,
    },
    inserted: true,
  }
}

function fakeCtx({ userValue, configRows = [], withConfigEditor = true, agents, extraViews = [] } = {}) {
  const state = {
    revision: 3,
    user: userValue ?? { github: { transport: 'stdio', command: 'npx', args: ['-y', 'gh'], cwd: '', toolLoading: 'on-demand', enabled: true } },
    calls: [],
  }
  const settings = {
    describe: () => [{ ns: 'mcp-manager', revision: state.revision, schema: { toolLoading: true, servers: true }, value: { servers: { ...state.user } }, user: { servers: state.user } }],
    async mutate(ns, ops, expected) {
      state.calls.push({ ns, ops, expected })
      for (const op of ops) {
        const name = op.path[1]
        if (op.op === 'set') state.user[name] = JSON.parse(JSON.stringify(op.value))
        else delete state.user[name]
      }
      state.revision += 1
    },
  }
  const manager = {
    list: () => [
      { name: 'github', configured: true, status: { state: 'connected' } },
      { name: 'local', configured: true, status: { state: 'connected' } },
      ...extraViews,
    ],
    restart: async (name) => { state.calls.push({ restart: name }) },
  }
  const configEditor = { configuration: () => configRows }
  return {
    state,
    ctx: {
      get: (name) => (name === 'mcpManager' ? manager
        : name === 'settings' ? settings
          : name === 'configEditor' ? (withConfigEditor ? configEditor : undefined)
            : name === 'agents' ? agents
              : undefined),
      logger: { warn() {}, info() {} },
      label: 'dsh-mcp-pack',
    },
  }
}

async function resetPolicy() {
  for (const file of [packsPath(), groupsPath(), workspacesPath()]) {
    try { await writeFile(file, '', 'utf8') } catch { /* ignore */ }
  }
}

test('parseCommands：packRow 只接受 enabled；旧 mode/tools/description 拒绝', () => {
  const ok = parseCommands([{ op: 'packRow', packId: 'default', rowKey: 'server:github', patch: { enabled: false } }])
  assert.equal(ok.ok, true)
  for (const key of ['mode', 'tools', 'description']) {
    const bad = parseCommands([{ op: 'packRow', packId: 'default', rowKey: 'server:github', patch: { [key]: 'x' } }])
    assert.equal(bad.ok, false)
    assert.match(bad.message, /不再支持/)
  }
})

test('global 视图：官方清单 × pack 默认全开；不吐写字段/修订号；不可用时显式空视图', async () => {
  await resetPolicy()
  const { ctx, state } = fakeCtx()
  const view = await handleGlobal(ctx)
  assert.equal(view.ok, true)
  assert.equal(view.value.complete, true)
  assert.deepEqual(view.value.availability, { ok: true, reason: null, manager: true })
  assert.equal('revision' in view.value, false)
  assert.equal('settings' in view.value.availability, false)
  assert.equal('namespace' in view.value.availability, false)
  assert.deepEqual(view.value.rows.map((r) => r.rowKey), ['server:github', 'server:local'])
  assert.equal(view.value.rows[0].open, true)
  assert.equal(view.value.rows[0].itemWorkspace, null)
  assert.equal(view.value.rows[0].toolLoading, 'on-demand')
  assert.equal(view.value.rows[0].source, 'settings')
  assert.equal(view.value.rows[0].configured, true)
  assert.equal(view.value.rows[0].officialEnabled, true)
  assert.equal(view.value.rows[0].config.command, 'npx')
  assert.deepEqual(view.value.rows[0].status, { state: 'connected' })
  assert.equal(view.value.rows[1].source, 'registered')
  assert.equal(view.value.rows[1].toolLoading, null)
  assert.equal(view.value.rows[1].config, null)
  for (const row of view.value.rows) {
    assert.equal('editable' in row, false)
    assert.equal('removable' in row, false)
  }
  assert.deepEqual(view.value.paths, { packs: packsPath(), groups: groupsPath(), workspaces: workspacesPath() })
  assert.equal('mode' in view.value.rows[0], false)
  assert.equal(state.calls.length, 0, '读视图不写官方配置')

  const missing = await handleGlobal({ get: () => undefined, logger: { warn() {}, info() {} }, label: 'dsh-mcp-pack' })
  assert.equal(missing.ok, true)
  assert.equal(missing.value.availability.ok, false)
  assert.equal(missing.value.availability.manager, false)
  assert.deepEqual(Object.keys(missing.value.availability).sort(), ['manager', 'ok', 'reason'])
  assert.match(missing.value.availability.reason, /mcp-manager/)
  assert.equal('revision' in missing.value, false)
  assert.equal(missing.value.complete, false)
  assert.deepEqual(missing.value.rows, [])
})

test('global 视图：停用服务器行不在 list() 也进名册，config 取自行配置且无写字段', async () => {
  await resetPolicy()
  const { ctx } = fakeCtx({
    configRows: [
      serverRow('alpha', { transport: 'streamable-http', url: 'https://alpha.test/mcp', toolLoading: 'on-demand' }, { disabled: true }),
      serverRow('docs', { transport: 'stdio', command: 'node', args: ['docs.mjs'], env: { MODE: 'fast' } }),
    ],
    extraViews: [{ name: 'docs', configured: true, status: { state: 'connected' } }],
  })
  const view = await handleGlobal(ctx)
  assert.equal(view.ok, true)
  assert.deepEqual(view.value.rows.map((r) => r.serverName), ['github', 'local', 'docs', 'alpha'])
  const alpha = view.value.rows.find((r) => r.serverName === 'alpha')
  assert.equal(alpha.rowKey, 'server:alpha')
  assert.equal(alpha.source, 'registered')
  assert.equal(alpha.configured, false)
  assert.equal(alpha.officialEnabled, false)
  assert.equal(alpha.status, null)
  assert.equal(alpha.toolLoading, 'on-demand')
  assert.equal(alpha.transport, 'streamable-http')
  assert.equal(alpha.definition, 'https://alpha.test/mcp')
  assert.equal(alpha.config.url, 'https://alpha.test/mcp')
  assert.equal(alpha.config.enabled, false)
  assert.equal(alpha.open, true, '停用行仍参与名册与策略求值')
  const docs = view.value.rows.find((r) => r.serverName === 'docs')
  assert.equal(docs.source, 'registered')
  assert.equal(docs.configured, true)
  assert.equal(docs.officialEnabled, true)
  assert.equal(docs.config.command, 'node')
  assert.deepEqual(docs.config.env, { MODE: 'fast' })
  assert.equal(docs.toolLoading, 'eager')
  for (const row of view.value.rows) {
    assert.equal('editable' in row, false)
    assert.equal('removable' in row, false)
  }
})

test('workspace 视图：新形状同样只有 ok/reason/manager 且无 revision', async () => {
  await resetPolicy()
  const { ctx } = fakeCtx({
    configRows: [serverRow('alpha', { transport: 'stdio', command: 'x', args: [] }, { disabled: true })],
    agents: {
      get: (id) => (id === 'sess-1' ? { id: 'sess-1', session: { header: { cwd: 'D:/proj' } } } : undefined),
    },
  })
  const view = await handleWorkspace(ctx, { sessionId: 'sess-1' })
  assert.equal(view.ok, true)
  assert.equal(view.value.live, true)
  assert.equal(view.value.cwd, 'D:/proj')
  assert.deepEqual(view.value.availability, { ok: true, reason: null, manager: true })
  assert.equal('revision' in view.value, false)
  assert.equal(view.value.complete, true)
  assert.deepEqual(view.value.rows.map((r) => r.rowKey), ['server:github', 'server:local', 'server:alpha'])
  assert.equal(view.value.rows[2].source, 'registered')
  assert.equal(view.value.rows[2].status, null)
  assert.equal('editable' in view.value.rows[0], false)

  const bad = await handleWorkspace(ctx, null)
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'bad-request')
  const unknown = await handleWorkspace(ctx, { sessionId: 'missing' })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'unknown-session')
})

test('/apply：试算只改响应不改磁盘；真写落盘只留 enabled', async () => {
  await resetPolicy()
  const { ctx, state } = fakeCtx()
  let after = 0
  const hooks = { afterWrite: async () => { after += 1 } }
  const commands = [{ op: 'packRow', packId: 'default', rowKey: 'server:github', patch: { enabled: false } }]
  const preview = await handleApply(ctx, { commands, dryRun: true }, hooks)
  assert.equal(preview.ok, true)
  assert.equal(preview.value.rows[0].open, false)
  assert.equal(preview.value.rows[0].itemGlobal, false)
  assert.equal(after, 0)
  await assert.rejects(readFile(packsPath(), 'utf8'))
  assert.equal((await handleGlobal(ctx)).value.rows[0].open, true)

  const applied = await handleApply(ctx, { commands }, hooks)
  assert.equal(applied.ok, true)
  assert.equal(after, 1)
  assert.equal(applied.value.rows[0].open, false)
  const disk = JSON.parse(await readFile(packsPath(), 'utf8'))
  assert.deepEqual(disk.packs.default.rows['server:github'], { enabled: false })
  const text = await readFile(packsPath(), 'utf8')
  assert.ok(!text.includes('mode'))
  assert.ok(!text.includes('tools'))
  assert.ok(!text.includes('description'))
  assert.equal(state.calls.length, 0, '/apply 只写策略文件，不写官方配置')
})

test('打包操作：复制只带 enabled，绑定与分组可用', async () => {
  await resetPolicy()
  const { ctx, state } = fakeCtx()
  const r = await handleApply(ctx, {
    commands: [
      { op: 'packRow', packId: 'default', rowKey: 'server:github', patch: { enabled: false } },
      { op: 'duplicatePack', packId: 'default', name: '工作' },
      { op: 'createGroup', name: '开发' },
      { op: 'bind', cwd: 'D:/proj', packId: 'p1' },
    ],
  }, {})
  assert.equal(r.ok, true)
  assert.deepEqual(r.value.warnings, [])
  assert.ok(r.value.packs.some((p) => p.name === '工作'))
  const disk = JSON.parse(await readFile(packsPath(), 'utf8'))
  assert.deepEqual(disk.packs.p1.rows['server:github'], { enabled: false })
  const bindings = JSON.parse(await readFile(workspacesPath(), 'utf8'))
  assert.equal(bindings.bindings['d:/proj'], 'p1')
  assert.equal(state.calls.length, 0)
})

test('残留键：官方清单里已不存在的行与分组归属被报出', async () => {
  const { ctx } = fakeCtx()
  await mkdir(join(process.env.DSH_HOME, 'config', 'space-pack', 'mcp'), { recursive: true })
  await writeFile(packsPath(), JSON.stringify({ version: 1, ui: { showChip: true, defaultTab: 'groups' }, packs: { default: { name: '默认', rows: { 'server:ghost': { enabled: true } } } } }))
  await writeFile(groupsPath(), JSON.stringify({ version: 1, groups: [], assignments: { 'server:ghost2': 'g1' } }))
  await writeFile(workspacesPath(), JSON.stringify({ version: 1, bindings: {} }))
  const view = await handleGlobal(ctx)
  const stale = view.value.stale.map((s) => s.key)
  assert.ok(stale.includes('server:ghost'))
  assert.ok(stale.includes('server:ghost2'))
  await resetPolicy()
})

test('/servers 不再导出也不再注册：index.apply 只注册四条既有路由，diag 无 timings', async () => {
  assert.equal('handleServers' in routes, false)
  const { apply } = await import('../../../lib/domains/mcp/index.js')
  const specs = []
  const disposers = []
  const ctx = {
    get(name) {
      if (name === 'connection') return { fetch: { register(spec) { specs.push(spec); return () => {} } } }
      return undefined
    },
    inject(_names, callback) { callback(); return () => {} },
    effect(callback) { disposers.push(callback()); return () => {} },
    on() { return () => {} },
    logger: { info() {}, warn() {} },
  }
  const app = apply(ctx)
  assert.deepEqual(specs.map((spec) => spec.path).sort(), [
    '/api/mcp-pack/apply', '/api/mcp-pack/diag', '/api/mcp-pack/global', '/api/mcp-pack/workspace',
  ])
  assert.equal(specs.some((spec) => spec.path === '/api/mcp-pack/servers'), false)
  assert.ok(specs.every((spec) => spec.methods.length === 1 && spec.methods[0] === 'POST'))

  const diagSpec = specs.find((spec) => spec.path === '/api/mcp-pack/diag')
  const response = await diagSpec.fetch(new Request('http://test/api/mcp-pack/diag', { method: 'POST', body: '{}' }))
  const envelope = await response.json()
  assert.equal(envelope.ok, true)
  assert.deepEqual(Object.keys(envelope.value).sort(), ['agents', 'availability', 'lastApplied', 'rows'])
  assert.equal('timings' in envelope.value, false)
  assert.deepEqual(Object.keys(envelope.value.availability).sort(), ['manager', 'ok', 'reason'])
  assert.equal(envelope.value.availability.ok, false)
  assert.equal(envelope.value.availability.manager, false)
  assert.match(envelope.value.availability.reason, /mcp-manager/)
  assert.equal(envelope.value.rows, 0)
  assert.deepEqual(envelope.value.agents, [])
  assert.equal(Array.isArray(envelope.value.lastApplied), true)
  app.dispose()
  for (const dispose of disposers) {
    if (typeof dispose === 'function') dispose()
  }
})

test('残留键清理：面板「清理全部」生成的命令经 /apply 能把 stale 清空并落盘', async () => {
  await mkdir(join(process.env.DSH_HOME, 'config', 'space-pack', 'mcp'), { recursive: true })
  await writeFile(packsPath(), JSON.stringify({
    version: 1,
    ui: { showChip: true, defaultTab: 'groups' },
    packs: {
      default: { name: '默认', rows: { 'server:ghost-row': { enabled: false } } },
      p1: { name: '工作', rows: { 'server:ghost-row': { enabled: true } }, groups: { 'g-host': true, 'g-ghost': false } },
    },
  }))
  await writeFile(groupsPath(), JSON.stringify({
    version: 1,
    groups: [{ id: 'g-host', name: '保留' }],
    assignments: { 'server:ghost-assign': 'g-host' },
  }))
  await writeFile(workspacesPath(), JSON.stringify({ version: 1, bindings: {} }))
  const { ctx } = fakeCtx()
  const before = await handleGlobal(ctx)
  assert.equal(before.ok, true)
  assert.deepEqual(
    before.value.stale.map((entry) => entry.kind + ':' + entry.key),
    ['group:g-ghost', 'assignment:server:ghost-assign', 'item:server:ghost-row'],
  )

  const { StaleKeys } = loadPanel(CLIENT).mcp
  assert.equal(typeof StaleKeys, 'function', '缺少 StaleKeys 测试出口')
  let cleared = null
  const tree = StaleKeys({ entries: before.value.stale, onClear: (commands) => { cleared = commands } })
  let clearAll = null
  walk(tree, (node) => {
    if (clearAll === null && node.type === 'button' && node.props.children === '清理全部 3 个') clearAll = node
  })
  assert.ok(clearAll, '缺少「清理全部」按钮')
  clearAll.props.onClick()
  // 命令数组来自 vm 里的客户端闭包，跨 realm 的原型不同；按 JSON 形状比较。
  assert.deepEqual(JSON.parse(JSON.stringify(cleared)), [
    { op: 'packGroup', packId: 'p1', groupId: 'g-ghost', value: null },
    { op: 'assign', rowKey: 'server:ghost-assign', groupId: null },
    { op: 'packRow', packId: 'default', rowKey: 'server:ghost-row', patch: { enabled: null } },
    { op: 'packRow', packId: 'p1', rowKey: 'server:ghost-row', patch: { enabled: null } },
  ])

  const applied = await handleApply(ctx, { commands: cleared }, {})
  assert.equal(applied.ok, true, applied.ok ? '' : applied.error.code + ': ' + applied.error.message)
  assert.deepEqual(applied.value.stale, [])
  assert.deepEqual((await handleGlobal(ctx)).value.stale, [])
  const packsOnDisk = JSON.parse(await readFile(packsPath(), 'utf8'))
  assert.deepEqual(packsOnDisk.packs.default.rows ?? {}, {})
  assert.deepEqual(packsOnDisk.packs.p1.rows ?? {}, {})
  assert.deepEqual(packsOnDisk.packs.p1.groups, { 'g-host': true })
  const groupsOnDisk = JSON.parse(await readFile(groupsPath(), 'utf8'))
  assert.deepEqual(groupsOnDisk.groups, [{ id: 'g-host', name: '保留' }])
  assert.deepEqual(groupsOnDisk.assignments, {})
  await resetPolicy()
})
