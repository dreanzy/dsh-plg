import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env['DSH_HOME'] = await mkdtemp(join(tmpdir(), 'dmp-routes-'))
const { handleGlobal, handleApply, handleServers, parseCommands } = await import('../../../lib/domains/mcp/routes.js')
const { packsPath, groupsPath, workspacesPath } = await import('../../../lib/domains/mcp/store.js')
const { bindDomain } = await import('../../../lib/domains/mcp/command.js')

function fakeCtx({ userValue } = {}) {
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
    ],
    restart: async (name) => { state.calls.push({ restart: name }) },
  }
  return {
    state,
    ctx: {
      get: (name) => (name === 'mcpManager' ? manager : name === 'settings' ? settings : undefined),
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

test('global 视图：官方清单 × pack 默认全开；不可用时显式空视图', async () => {
  await resetPolicy()
  const { ctx } = fakeCtx()
  const view = await handleGlobal(ctx)
  assert.equal(view.ok, true)
  assert.equal(view.value.complete, true)
  assert.equal(view.value.availability.ok, true)
  assert.equal(view.value.availability.namespace, 'mcp-manager')
  assert.equal(view.value.revision, 3)
  assert.deepEqual(view.value.rows.map((r) => r.rowKey), ['server:github', 'server:local'])
  assert.equal(view.value.rows[0].open, true)
  assert.equal(view.value.rows[0].itemWorkspace, null)
  assert.equal(view.value.rows[0].toolLoading, 'on-demand')
  assert.equal(view.value.rows[0].editable, true)
  assert.equal(view.value.rows[1].editable, false)
  assert.deepEqual(view.value.paths, { packs: packsPath(), groups: groupsPath(), workspaces: workspacesPath() })
  assert.equal('mode' in view.value.rows[0], false)

  const missing = await handleGlobal({ get: () => undefined, logger: { warn() {}, info() {} }, label: 'dsh-mcp-pack' })
  assert.equal(missing.ok, true)
  assert.equal(missing.value.availability.ok, false)
  assert.match(missing.value.availability.reason, /mcp-manager/)
  assert.equal(missing.value.complete, false)
  assert.deepEqual(missing.value.rows, [])
})

test('/apply：试算只改响应不改磁盘；真写落盘只留 enabled', async () => {
  await resetPolicy()
  const { ctx } = fakeCtx()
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

test('/servers：save/patch/remove/restart 都走官方接口并触发 afterWrite', async () => {
  const user = { github: { transport: 'stdio', command: 'npx', args: ['-y', 'gh'], cwd: '', toolLoading: 'on-demand', enabled: true } }
  const { ctx, state } = fakeCtx({ userValue: user })
  let after = 0
  const hooks = { afterWrite: async () => { after += 1 } }
  const saved = await handleServers(ctx, { op: 'save', name: 'github', def: { transport: 'stdio', command: 'npx', args: ['-y', 'gh2'], env: { A: '${credential:X}' } }, toolLoading: 'on-demand', expectedRevision: 3 }, hooks)
  assert.equal(saved.ok, true)
  assert.equal(saved.value.revision, 4)
  assert.equal(state.calls.at(-1).expected, 3)
  assert.deepEqual(state.calls.at(-1).ops[0].value.args, ['-y', 'gh2'])

  const patched = await handleServers(ctx, { op: 'patch', name: 'github', patch: { officialEnabled: false, toolLoading: 'eager' } }, hooks)
  assert.equal(patched.ok, true)
  assert.equal(state.calls.at(-1).ops[0].value.enabled, false)

  const restart = await handleServers(ctx, { op: 'restart', name: 'github' }, hooks)
  assert.equal(restart.ok, true)
  assert.deepEqual(state.calls.at(-1), { restart: 'github' })

  const removed = await handleServers(ctx, { op: 'remove', name: 'github' }, hooks)
  assert.equal(removed.ok, true)
  assert.equal(state.calls.at(-1).ops[0].op, 'unset')
  assert.equal(after, 4)

  const bad = await handleServers(ctx, { op: 'bogus' }, hooks)
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'bad-request')
  const noManager = await handleServers({ get: () => undefined, logger: { warn() {}, info() {} }, label: 'x' }, { op: 'save', name: 'a', def: { transport: 'stdio', command: 'x' } }, hooks)
  assert.equal(noManager.ok, false)
  assert.equal(noManager.error.code, 'bad-request')
})

test('/sp mcp：官方 mcp-manager 不在时返回同一原因', async () => {
  const domain = bindDomain({ get: () => undefined, inject() {}, effect() {}, logger: { warn() {} } }, async () => {})
  await assert.rejects(() => domain.view('D:/proj'), /mcp-manager/)
})
