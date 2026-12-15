import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createScopeSnapshot } from '../../../lib/domains/mcp/snapshot.js'
import { scanRows } from '../../../lib/domains/mcp/inventory.js'
import { normalizeCwd } from '../../../lib/domains/mcp/policy.js'
import { readOwned } from '../../../lib/domains/mcp/servers.js'
import { loadState, packsPath } from '../../../lib/domains/mcp/store.js'
import { handleApply, handleGlobal, handleServers, handleWorkspace, parseCommands } from '../../../lib/domains/mcp/routes.js'

const MCP = '@deepseek-ai/dsh-mcp-client'

/** 一条 mcp-client 的 Loader 行。不清 shape 的话 scanRows 会整行跳过。 */
function mcpEntry(serverName, config = {}) {
  return {
    options: {
      name: MCP,
      id: 'mcp-' + serverName,
      config: { transport: 'stdio', serverName, command: 'node', args: ['x.js'], ...config },
    },
    parent: { tree: { filename: '/profile/cordis.patch.yml' } },
  }
}

function plainEntry(name) {
  return { options: { name, id: 'other' }, parent: { tree: { filename: '/profile/cordis.patch.yml' } } }
}

function fakeCtx(entries, agents = null) {
  return {
    get: (name) => {
      if (name === 'loader') return { entries: () => entries }
      if (name === 'agents') return agents ?? { list: () => [], get: () => undefined }
      return undefined
    },
    logger: { warn() {} },
  }
}

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dmp-mcp-routes-'))
  process.env['DSH_HOME'] = home
  return home
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function packsFile(packs, ui = {}) {
  return { version: 1, ui, packs }
}

function workspacesFile(bindings) {
  return { version: 1, bindings }
}

function makeSnapshot(entries) {
  return createScopeSnapshot({
    scan: () => scanRows({ entries: () => entries }),
    load: async (cwd) => {
      const policy = await loadState(cwd)
      const owned = await readOwned()
      return { policy, owned: owned.value, warnings: owned.warnings }
    },
  })
}

function deps(entries, afterWrite) {
  const snapshot = makeSnapshot(entries)
  return { snapshot, afterWrite }
}

test('pack 名册按名字排，default 恒置顶', async () => {
  const home = await freshHome()
  // id 与名字故意反序：按 id 排会得到 p1/p2/p3，按名字排才是 alpha/mid/zeta。
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), packsFile({
    default: { name: '默认' },
    p1: { name: 'zeta' },
    p2: { name: 'alpha' },
    p3: { name: 'mid' },
  }))
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  assert.equal(view.ok, true)
  assert.deepEqual(view.value.packs.map((pack) => pack.name), ['默认', 'alpha', 'mid', 'zeta'])
})

test('pack 重名时按 id 兜底，顺序仍是全序', async () => {
  const home = await freshHome()
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), packsFile({
    default: { name: '默认' },
    p2: { name: '同名' },
    p1: { name: '同名' },
  }))
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  assert.deepEqual(view.value.packs.map((pack) => pack.id), ['default', 'p1', 'p2'])
})

test('全局视图列出 Loader 行与托管行，并给出三份策略路径', async () => {
  const home = await freshHome()
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'servers.json'), {
    version: 1,
    servers: { managed1: { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' } },
  })
  const entries = [mcpEntry('a'), plainEntry('@deepseek-ai/dsh-tool-bash')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  assert.equal(view.ok, true)
  assert.equal(view.value.complete, true)
  assert.deepEqual(view.value.rows.map((row) => row.serverName).sort(), ['a', 'managed1'])
  const managed = view.value.rows.find((row) => row.serverName === 'managed1')
  assert.equal(managed.owned, true)
  assert.equal(managed.source, 'managed')
  assert.match(view.value.paths.packs, /config[\\/]space-pack[\\/]mcp[\\/]packs\.json$/u)
  assert.match(view.value.paths.groups, /groups\.json$/u)
  assert.match(view.value.paths.workspaces, /workspaces\.json$/u)
  assert.match(view.value.paths.servers, /servers\.json$/u)
  // 全局视图只按 default 求值：绑定与 pack 名册依然原样给出来。
  assert.equal(view.value.binding, null)
  assert.equal(view.value.packId, 'default')
  assert.deepEqual(view.value.packs.map((pack) => pack.id), ['default'])
  assert.equal(view.value.packs[0].builtin, true)
  // 全局视图没有绑定 pack：生效值与「只按 default 求值」的那一份必然相同。
  const row = view.value.rows.find((item) => item.serverName === 'a')
  assert.equal(row.open, true)
  assert.equal(row.openGlobal, true)
  assert.equal(row.itemWorkspace, null)
  assert.equal(row.itemGlobal, null)
  assert.equal(row.decidedBy, 'default')
  assert.equal(row.decidedVia, 'builtin')
})

test('没有 loader 时返回 internal 错误', async () => {
  await freshHome()
  const ctx = { get: () => undefined, logger: { warn() {} } }
  const view = await handleGlobal(ctx, deps([]))
  assert.equal(view.ok, false)
  assert.equal(view.error.code, 'internal')
})

test('工作区视图缺少 sessionId 时拒绝', async () => {
  await freshHome()
  const view = await handleWorkspace(fakeCtx([]), {}, deps([]))
  assert.equal(view.ok, false)
  assert.equal(view.error.code, 'bad-request')
})

test('工作区视图解析不出会话时拒绝', async () => {
  await freshHome()
  const view = await handleWorkspace(fakeCtx([]), { sessionId: 'missing' }, deps([]))
  assert.equal(view.ok, false)
  assert.equal(view.error.code, 'unknown-session')
})

test('工作区视图按该会话绑定的 pack 求值', async () => {
  const home = await freshHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dmp-ws-'))
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({
      default: { name: 'default', rows: { 'global:a': { mode: 'lazy' } } },
      p1: { name: '工作', rows: { 'global:a': { enabled: false } } },
    }),
  )
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'workspaces.json'), workspacesFile({ [normalizeCwd(cwd)]: 'p1' }))
  const agent = { id: 's1', session: { header: { cwd } } }
  const agents = { list: () => [agent], get: (id) => (id === 's1' ? agent : undefined) }
  const entries = [mcpEntry('a')]
  const view = await handleWorkspace(fakeCtx(entries, agents), { sessionId: 's1' }, deps(entries))
  assert.equal(view.ok, true)
  assert.equal(view.value.cwd, cwd)
  assert.equal(view.value.live, true)
  assert.equal(view.value.binding, 'p1')
  assert.equal(view.value.packId, 'p1')
  assert.equal(view.value.packName, '工作')
  const row = view.value.rows[0]
  assert.equal(row.open, false)
  assert.equal(row.decidedBy, 'p1')
  assert.equal(row.decidedVia, 'item')
  assert.equal(row.itemWorkspace, false)
  assert.equal(row.itemGlobal, null)
  // mode 在绑定 pack 里没记录，跟随 default。
  assert.equal(row.mode, 'lazy')
  assert.equal(row.openGlobal, true)
  assert.deepEqual(row.packEntry, { enabled: false })
  assert.deepEqual(row.defaultEntry, { mode: 'lazy' })
})

test('悬空绑定按 default 求值并原样报出绑定 id', async () => {
  await freshHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dmp-ws-'))
  await writeJson(
    join(process.env['DSH_HOME'], 'config', 'space-pack', 'mcp', 'workspaces.json'),
    workspacesFile({ [normalizeCwd(cwd)]: 'p1-gone' }),
  )
  const agent = { id: 's1', session: { header: { cwd } } }
  const agents = { list: () => [agent], get: (id) => (id === 's1' ? agent : undefined) }
  const entries = [mcpEntry('a')]
  const view = await handleWorkspace(fakeCtx(entries, agents), { sessionId: 's1' }, deps(entries))
  assert.equal(view.ok, true)
  assert.equal(view.value.binding, 'p1-gone')
  assert.equal(view.value.packId, 'default')
  assert.equal(view.value.packName, '默认')
  assert.equal(view.value.rows[0].packEntry, null)
})

test('行视图的三种来源：pack 记录、default 记录、跟随到内置缺省', async () => {
  const home = await freshHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dmp-ws-'))
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({
      default: { name: 'default', rows: { 'global:b': { enabled: false }, 'global:c': { mode: 'lazy' } } },
      p1: { name: '工作', rows: { 'global:a': { enabled: false } } },
    }),
  )
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'groups.json'), { version: 1, groups: [], assignments: {} })
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'workspaces.json'), workspacesFile({ [normalizeCwd(cwd)]: 'p1' }))
  const agent = { id: 's1', session: { header: { cwd } } }
  const agents = { list: () => [agent], get: (id) => (id === 's1' ? agent : undefined) }
  const entries = [mcpEntry('a'), mcpEntry('b'), mcpEntry('c')]
  const view = await handleWorkspace(fakeCtx(entries, agents), { sessionId: 's1' }, deps(entries))
  assert.equal(view.ok, true)
  const byName = Object.fromEntries(view.value.rows.map((row) => [row.serverName, row]))

  const fromPack = byName['a']
  assert.equal(fromPack.open, false)
  assert.equal(fromPack.itemWorkspace, false)
  assert.equal(fromPack.itemGlobal, null)
  assert.equal(fromPack.decidedBy, 'p1')
  assert.equal(fromPack.decidedVia, 'item')

  const fromDefault = byName['b']
  assert.equal(fromDefault.open, false)
  assert.equal(fromDefault.itemWorkspace, null)
  assert.equal(fromDefault.itemGlobal, false)
  assert.equal(fromDefault.decidedBy, 'default')
  assert.equal(fromDefault.decidedVia, 'item')

  const fromBuiltin = byName['c']
  assert.equal(fromBuiltin.open, true)
  assert.equal(fromBuiltin.openGlobal, true)
  assert.equal(fromBuiltin.itemWorkspace, null)
  assert.equal(fromBuiltin.itemGlobal, null)
  assert.equal(fromBuiltin.decidedBy, 'default')
  assert.equal(fromBuiltin.decidedVia, 'builtin')
  // mode 只读 default，与 enabled 来自哪一层无关。
  assert.equal(fromBuiltin.mode, 'lazy')
})

test('悬空分组在视图里按未分组处理', async () => {
  const home = await freshHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dmp-ws-'))
  // 组已被删，但 pack 里留着它的旧开关、assignments 里留着旧引用：
  // 两处都是悬空数据，求值必须当未分组，不能被遗留开关关掉。
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), packsFile({ default: { name: 'default', groups: { 'g-gone': false } } }))
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'groups.json'), {
    version: 1,
    groups: [],
    assignments: { 'global:a': 'g-gone' },
  })
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'workspaces.json'), workspacesFile({ [normalizeCwd(cwd)]: 'p1' }))
  const agent = { id: 's1', session: { header: { cwd } } }
  const agents = { list: () => [agent], get: (id) => (id === 's1' ? agent : undefined) }
  const entries = [mcpEntry('a')]
  const view = await handleWorkspace(fakeCtx(entries, agents), { sessionId: 's1' }, deps(entries))
  assert.equal(view.ok, true)
  const row = view.value.rows[0]
  assert.equal(row.groupId, null)
  assert.equal(row.open, true)
  assert.equal(row.decidedVia, 'builtin')
})

test('apply 写入后视图立即反映新值，且落在 packs.json', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  let writes = 0
  d.afterWrite = async () => {
    writes += 1
    await d.snapshot.refresh(null)
  }
  const first = await handleApply(
    fakeCtx(entries),
    {
      commands: [
        { op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: false } },
      ],
    },
    d,
  )
  assert.equal(first.ok, true)
  assert.equal(writes, 1)
  assert.equal(first.value.rows[0].open, false)

  const onDisk = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  assert.deepEqual(onDisk.packs.default.rows['global:a'], { enabled: false })

  const second = await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: true } }] },
    d,
  )
  assert.equal(second.value.rows[0].open, true)
})

test('packRow 的 null 表示回到跟随，与写 false 是两件事', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: false } }] },
    d,
  )
  const cleared = await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: null } }] },
    d,
  )
  assert.equal(cleared.ok, true)
  assert.equal(cleared.value.rows[0].open, true)
  const onDisk = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  // 没有行就整个 rows 段都不写，不留空对象。
  assert.equal(onDisk.packs.default.rows, undefined)
})

test('组级只影响 enabled，不影响 mode', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  const applied = await handleApply(
    fakeCtx(entries),
    {
      commands: [
        { op: 'createGroup', name: '本地' },
        { op: 'assign', rowKey: 'global:a', groupId: 'g1' },
        { op: 'packGroup', packId: 'default', groupId: 'g1', value: false },
        { op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { mode: 'eager' } },
      ],
    },
    d,
  )
  assert.equal(applied.ok, true)
  const row = applied.value.rows[0]
  assert.equal(row.open, false)
  assert.equal(row.decidedBy, 'default')
  assert.equal(row.decidedVia, 'group')
  assert.equal(row.mode, 'eager')
  assert.equal(row.groupId, 'g1')
  assert.deepEqual((await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))).packs.default.groups, { g1: false })
})

test('bind 不依赖 sessionId，写入后可读回该工作区的绑定', async () => {
  const home = await freshHome()
  const cwd = 'D:/proj/bound'
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  const created = await handleApply(fakeCtx(entries), { commands: [{ op: 'createPack', name: '工作' }] }, d)
  assert.equal(created.ok, true)
  const bound = await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'bind', cwd, packId: 'p1' }] },
    d,
  )
  assert.equal(bound.ok, true)
  const onDisk = await readJson(join(home, 'config', 'space-pack', 'mcp', 'workspaces.json'))
  assert.deepEqual(onDisk.bindings, { [normalizeCwd(cwd)]: 'p1' })
})

test('apply 遇到未知会话时报错且不落盘', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const result = await handleApply(
    fakeCtx(entries),
    { sessionId: 'nope', commands: [{ op: 'showChip', value: false }] },
    deps(entries),
  )
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'unknown-session')
  const exists = await readFile(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), 'utf8').then(
    () => true,
    () => false,
  )
  assert.equal(exists, false)
})

test('坏命令整批拒绝，一条都不写', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  const result = await handleApply(
    fakeCtx(entries),
    {
      commands: [
        { op: 'showChip', value: false },
        { op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { mode: 'bogus' } },
      ],
    },
    d,
  )
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'bad-request')
  const exists = await readFile(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), 'utf8').then(
    () => true,
    () => false,
  )
  assert.equal(exists, false)
})

test('写入被拒不再回 error.code：仍是 ok，失败说明进 warnings', async () => {
  await freshHome()
  const entries = [mcpEntry('a')]
  const broken = '{ oops'
  await mkdir(dirname(packsPath()), { recursive: true })
  await writeFile(packsPath(), broken)
  const result = await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'showChip', value: false }] },
    deps(entries),
  )
  assert.equal(result.ok, true)
  assert.equal(result.value.warnings.some((line) => /已拒写以免覆盖/u.test(line)), true, result.value.warnings.join('；'))
  // 原文件不动，视图照常给出来。
  assert.equal(await readFile(packsPath(), 'utf8'), broken)
  assert.equal(result.value.packId, 'default')
})

test('托管定义与 Loader 行重名时拒绝新增', async () => {
  await freshHome()
  const entries = [mcpEntry('a')]
  const result = await handleServers(
    fakeCtx(entries),
    { op: 'upsert', name: 'a', def: { transport: 'stdio', command: 'node', args: [] } },
    {},
  )
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'bad-request')
})

test('托管定义可增可删，删除后各 pack 里的行键一并清掉', async () => {
  const home = await freshHome()
  const entries = []
  const added = await handleServers(
    fakeCtx(entries),
    { op: 'upsert', name: 's1', def: { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' } },
    {},
  )
  assert.equal(added.ok, true)
  assert.equal(Object.keys(added.value.servers).includes('s1'), true)

  const d = deps(entries)
  await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'packRow', packId: 'default', rowKey: 'own:s1', patch: { enabled: false } }] },
    d,
  )
  const before = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  assert.deepEqual(before.packs.default.rows['own:s1'], { enabled: false })

  const removed = await handleServers(fakeCtx(entries), { op: 'remove', name: 's1' }, {})
  assert.equal(removed.ok, true)
  assert.equal(Object.keys(removed.value.servers).includes('s1'), false)

  const after = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  assert.equal(after.packs.default?.rows?.['own:s1'], undefined)
})

test('parseCommands 收下全部合法 op', () => {
  const parsed = parseCommands([
    { op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: false, mode: null } },
    { op: 'packGroup', packId: 'default', groupId: 'g1', value: true },
    { op: 'createPack', name: '一' },
    { op: 'renamePack', packId: 'p1', name: '二' },
    { op: 'deletePack', packId: 'p1' },
    { op: 'bind', cwd: 'D:/p', packId: null },
    { op: 'assign', rowKey: 'global:a', groupId: 'g1' },
    { op: 'createGroup', name: '本地' },
    { op: 'renameGroup', groupId: 'g1', name: '远程' },
    { op: 'deleteGroup', groupId: 'g1' },
    { op: 'showChip', value: false },
    { op: 'defaultTab', value: 'workspace' },
    { op: 'defaultTab', value: 'servers' },
  ])
  assert.equal(parsed.ok, true)
  assert.equal(parsed.commands.length, 13)
  assert.deepEqual(parsed.commands[0].patch, { enabled: false, mode: null })
  assert.equal(parsed.commands[5].packId, null)
})

test('手动添加目录的两条命令已被移除：parseCommands 不认 addExtra / removeExtra', () => {
  // 能力整个删掉，命令模型里也没有这两条：发过来就当未知 op 拒绝，不再静默写盘。
  assert.equal(parseCommands([{ op: 'addExtra', cwd: 'D:/q' }]).ok, false)
  assert.equal(parseCommands([{ op: 'removeExtra', cwd: 'D:/q' }]).ok, false)
})

test('命令条数超过上限时拒绝，不进入 O(n²) 路径', () => {
  // 上限原先只有 skill 与 plugin 有，mcp 与 model 没有：2 万条要跑 70 秒并阻塞
  // 宿主主线程。骨架收进 core 后四包一起受保护。
  const many = Array.from({ length: 1001 }, () => ({ op: 'showChip', value: false }))
  const result = parseCommands(many)
  assert.equal(result.ok, false)
  assert.match(result.message, /最多 1000 条/)
})

test('parseCommands 对坏条目拒绝整批', () => {
  assert.equal(parseCommands('nope').ok, false)
  assert.equal(parseCommands([]).ok, false)
  assert.equal(parseCommands([null]).ok, false)
  assert.equal(parseCommands([{ op: 'nope' }]).ok, false)
  assert.equal(parseCommands([{ op: 'showChip', value: 'no' }]).ok, false)
  assert.equal(parseCommands([{ op: 'defaultTab', value: 'nope' }]).ok, false)
  assert.equal(parseCommands([{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { tools: [1] } }]).ok, false)
  assert.equal(parseCommands([{ op: 'bind', cwd: '', packId: null }]).ok, false)
  assert.equal(parseCommands([{ op: 'assign', rowKey: 'global:a', groupId: 3 }]).ok, false)
  assert.equal(parseCommands([{ op: 'packGroup', packId: 'default', groupId: 'g1', value: 'yes' }]).ok, false)
})

test('parseCommands 拒绝在非默认 pack 里设全局属性，全 null 的清理补丁放行', () => {
  // 三项只按 default 求值，写进别的 pack 会落盘却不生效（见 ADR 0033）。
  for (const patch of [{ mode: 'eager' }, { tools: ['read_*'] }, { description: '浏览器' }]) {
    const result = parseCommands([{ op: 'packRow', packId: 'p1', rowKey: 'global:a', patch }])
    assert.equal(result.ok, false, '应拒绝：' + JSON.stringify(patch))
    assert.match(result.message, /全局属性/)
  }
  // `null` 是删除语义：删托管定义时靠全 null 的补丁清各 pack 里的残留键。
  const clearing = parseCommands([
    {
      op: 'packRow',
      packId: 'p1',
      rowKey: 'own:ghost',
      patch: { enabled: null, mode: null, tools: null, description: null },
    },
  ])
  assert.equal(clearing.ok, true)
  // `enabled` 照旧可以按 pack 覆盖，这是 pack 存在的理由。
  assert.equal(parseCommands([{ op: 'packRow', packId: 'p1', rowKey: 'global:a', patch: { enabled: false } }]).ok, true)
  // default 里三项都能写。
  assert.equal(parseCommands([{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { mode: 'eager' } }]).ok, true)
})

/**
 * 试算路由：面板的待保存改动每一步都用它渲染「改了之后会是什么样」。
 *
 * 判据有三条：视图按试算后的策略算出来、磁盘字节不变、写入后的重算一次都不跑。
 */
test('apply 带 dryRun 时返回试算视图、不落盘、也不触发写入后的重算', async () => {
  const home = await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  let afterWrite = 0
  d.afterWrite = async () => {
    afterWrite += 1
  }

  const result = await handleApply(
    fakeCtx(entries),
    { commands: [{ op: 'packRow', packId: 'default', rowKey: 'global:a', patch: { enabled: false } }], dryRun: true },
    d,
  )

  assert.equal(result.ok, true)
  // 试算视图里这一行已经关了——面板就是拿它渲染「改了之后」。
  assert.equal(result.value.rows[0].open, false)
  assert.deepEqual(result.value.packs[0].rows['global:a'], { enabled: false })
  assert.equal(afterWrite, 0)
  assert.equal(
    await readFile(join(home, 'config', 'space-pack', 'mcp', 'packs.json'), 'utf8').then(
      () => true,
      () => false,
    ),
    false,
  )
})

test('同一个 dryRun 请求连发两次结果一致：命令是绝对状态，试算可重放', async () => {
  await freshHome()
  const entries = [mcpEntry('a')]
  const d = deps(entries)
  const body = {
    commands: [{ op: 'createPack', name: '工作' }],
    dryRun: true,
  }

  const first = await handleApply(fakeCtx(entries), body, d)
  const second = await handleApply(fakeCtx(entries), body, d)
  assert.deepEqual(second.value.packs, first.value.packs)
  assert.deepEqual(second.value.warnings, first.value.warnings)
  assert.equal(first.value.packs.length, 2)
})
test('原型链上的 op 被当成未知操作，不是 internal', () => {
  for (const op of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const parsed = parseCommands([{ op }])
    assert.equal(parsed.ok, false, op)
    assert.match(parsed.message, /不是已知操作/u)
  }
})

test('残留键：策略里有、Loader 里没有的行键列出来', async () => {
  const home = await freshHome()
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({
      default: { name: '默认', rows: { 'own:ghost': { enabled: false }, 'own:a': { enabled: true } } },
      p1: { name: 'code', rows: { 'own:ghost': { enabled: true } } },
    }),
  )
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  assert.equal(view.ok, true)
  const item = view.value.stale.find((entry) => entry.key === 'own:ghost' && entry.kind === 'item')
  assert.ok(item, '行级残留键要列出来：' + JSON.stringify(view.value.stale))
  assert.deepEqual([...item.packs].sort(), ['default', 'p1'])
  // 这条 entry 的 parent 是 profile patch，行键是 global:a，它在 Loader 里，不该出现。
  assert.equal(
    view.value.stale.some((entry) => entry.key === 'global:a'),
    false,
  )
})

test('残留键：组级键按组注册表判定', async () => {
  const home = await freshHome()
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({ default: { name: '默认', groups: { 'g-gone': false } } }),
  )
  await writeJson(join(home, 'config', 'space-pack', 'mcp', 'groups.json'), {
    version: 1,
    groups: [{ id: 'g1', name: '官方' }],
    assignments: {},
  })
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  const group = view.value.stale.find((entry) => entry.key === 'g-gone' && entry.kind === 'group')
  assert.ok(group, '组级残留键要列出来：' + JSON.stringify(view.value.stale))
  assert.deepEqual([...group.packs], ['default'])
})

test('清理残留键：整条行键条目消失，其余行不受影响', async () => {
  const home = await freshHome()
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({
      default: {
        name: '默认',
        rows: { 'own:ghost': { enabled: false, mode: 'lazy' }, 'global:a': { enabled: true } },
      },
    }),
  )
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  const item = view.value.stale.find((entry) => entry.key === 'own:ghost' && entry.kind === 'item')
  // 四个字段全设 null：applyPatch 在结果为空时整条删掉行键条目。
  const clear = { enabled: null, mode: null, tools: null, description: null }
  const commands = item.packs.map((packId) => ({ op: 'packRow', packId, rowKey: 'own:ghost', patch: clear }))
  const applied = await handleApply(fakeCtx(entries), { commands }, deps(entries))
  assert.equal(applied.ok, true)

  const book = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  // 整条行键条目消失：不是只删 enabled 一个字段。
  assert.equal(Object.hasOwn(book.packs.default.rows ?? {}, 'own:ghost'), false)
  assert.equal(book.packs.default.rows['global:a'].enabled, true)
  assert.deepEqual(applied.value.stale, [], '清完不该再有残留键')
})

test('非默认 pack 里的残留键也能清掉：null 补丁不被全局属性的拦截挡下', async () => {
  const home = await freshHome()
  await writeJson(
    join(home, 'config', 'space-pack', 'mcp', 'packs.json'),
    packsFile({
      default: { name: '默认' },
      p1: { name: '工作', rows: { 'own:ghost': { enabled: false, mode: 'lazy' } } },
    }),
  )
  const entries = [mcpEntry('a')]
  const view = await handleGlobal(fakeCtx(entries), deps(entries))
  const item = view.value.stale.find((entry) => entry.key === 'own:ghost' && entry.kind === 'item')
  assert.deepEqual([...item.packs], ['p1'], '残留键要指认它落在哪张 pack 里')

  const clear = { enabled: null, mode: null, tools: null, description: null }
  const commands = item.packs.map((packId) => ({ op: 'packRow', packId, rowKey: 'own:ghost', patch: clear }))
  const applied = await handleApply(fakeCtx(entries), { commands }, deps(entries))
  assert.equal(applied.ok, true)

  const book = await readJson(join(home, 'config', 'space-pack', 'mcp', 'packs.json'))
  assert.equal(Object.hasOwn(book.packs.p1.rows ?? {}, 'own:ghost'), false)
  assert.deepEqual(applied.value.stale, [], '清完不该再有残留键')
})
