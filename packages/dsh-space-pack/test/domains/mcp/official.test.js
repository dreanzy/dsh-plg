import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as official from '../../../lib/domains/mcp/official.js'

const { readOfficial, findNamespace } = official

const SERVER_ROW = '@deepseek-ai/dsh-mcp-manager/server'

function serverRow(serverName, config, { disabled = false } = {}) {
  return {
    entry: {
      options: {
        id: `mcp-server-${serverName}`,
        name: SERVER_ROW,
        config: { serverName, ...config },
      },
      disabled,
    },
    inherited: {},
    override: {},
    inserted: true,
  }
}

function dictEntry(overrides = {}) {
  return {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'server-github'],
    env: { GITHUB_TOKEN: '${credential:MCP_GITHUB_ENV_GITHUB_TOKEN}', MODE: 'fast' },
    cwd: '',
    toolLoading: 'on-demand',
    enabled: true,
    reconnect: { enabled: false },
    ...overrides,
  }
}

function fakeOfficial({
  views,
  userServers = {},
  baseServers = {},
  configRows = [],
  withConfigEditor = true,
  withSettings = true,
  configEditorThrows = false,
  settingsThrows = false,
  namespaces,
} = {}) {
  const state = {
    views: views ?? [],
    configRows,
    configEditorCalls: 0,
    describeCalls: 0,
  }
  const dict = { ...baseServers, ...userServers }
  const settings = {
    describe() {
      state.describeCalls += 1
      if (settingsThrows) throw new Error('settings down')
      if (namespaces !== undefined) return namespaces
      return [{ ns: 'mcp-manager', revision: 5, schema: { servers: true, toolLoading: true }, value: { servers: dict }, user: { servers: userServers } }]
    },
  }
  const manager = { list: () => state.views }
  const configEditor = {
    configuration() {
      state.configEditorCalls += 1
      if (configEditorThrows) throw new Error('config editor down')
      return state.configRows
    },
  }
  const ctx = {
    get(name) {
      if (name === 'mcpManager') return manager
      if (name === 'settings') return withSettings ? settings : undefined
      if (name === 'configEditor') return withConfigEditor ? configEditor : undefined
      return undefined
    },
  }
  return { ctx, state }
}

test('官方 mcp-manager 不在：显式不可用并给出原因，不抛', () => {
  const snap = readOfficial({ get: () => undefined })
  assert.equal(snap.available, false)
  assert.match(snap.reason, /mcp-manager/)
  assert.equal(snap.managerAvailable, false)
  assert.deepEqual(snap.rows, [])
  assert.equal(snap instanceof Promise, false, 'readOfficial 必须保持同步')

  const throwing = readOfficial({ get: () => { throw new Error('not ready') } })
  assert.equal(throwing.available, false)
  assert.equal(throwing.managerAvailable, false)
})

test('只读视图：字典条目归 settings，插件注册归 registered，清理残留归 retained；无写字段', () => {
  const views = [
    { name: 'github', configured: true, status: { state: 'connected', toolCount: 2 } },
    { name: 'inherited', configured: true, status: { state: 'connected' } },
    { name: 'foo', configured: true, status: { state: 'connected' } },
    { name: 'off', configured: true, status: { state: 'disabled' } },
    { name: 'plaindoc', configured: true, status: { state: 'connected' } },
    { name: 'gone', configured: false, status: { state: 'failed', reason: 'cleanup' } },
    { name: 'gonedict', configured: false, status: { state: 'failed', reason: 'cleanup' } },
  ]
  const { ctx } = fakeOfficial({
    views,
    userServers: {
      github: dictEntry(),
      off: dictEntry({ command: 'x', args: [], toolLoading: 'eager', enabled: false }),
      plaindoc: { transport: 'stdio', command: 'plain', args: [] },
      gonedict: dictEntry({ command: 'gone', args: [], enabled: false }),
    },
    baseServers: {
      inherited: { transport: 'streamable-http', url: 'https://example.test/mcp', headers: {}, toolLoading: 'eager', enabled: true },
    },
  })
  const snap = readOfficial(ctx)
  assert.equal(snap.available, true)
  assert.equal(snap.reason, null)
  assert.equal(snap.managerAvailable, true)
  assert.deepEqual(snap.warnings, [])
  assert.equal('settingsAvailable' in snap, false)
  assert.equal('namespace' in snap, false)
  assert.equal('revision' in snap, false)
  assert.equal('settingsServers' in snap, false)
  assert.equal('userOwned' in snap, false)
  assert.deepEqual(snap.rows.map((row) => row.rowKey), [
    'server:github', 'server:inherited', 'server:foo', 'server:off', 'server:plaindoc', 'server:gone', 'server:gonedict',
  ])

  const by = Object.fromEntries(snap.rows.map((row) => [row.serverName, row]))
  assert.equal(by.github.source, 'settings')
  assert.equal(by.github.configured, true)
  assert.equal(by.github.officialEnabled, true)
  assert.equal(by.github.transport, 'stdio')
  assert.equal(by.github.definition, 'npx -y server-github')
  assert.equal(by.github.toolLoading, 'on-demand')
  assert.deepEqual(by.github.status, { state: 'connected', toolCount: 2 })
  assert.deepEqual(by.github.config.args, ['-y', 'server-github'])
  assert.deepEqual(by.github.config.env, { GITHUB_TOKEN: '${credential:MCP_GITHUB_ENV_GITHUB_TOKEN}', MODE: 'fast' })
  assert.equal(by.github.config.enabled, true)
  assert.equal(by.github.config.toolLoading, 'on-demand')
  assert.equal('reconnect' in by.github.config, false)
  assert.equal('editable' in by.github, false)
  assert.equal('removable' in by.github, false)

  assert.equal(by.inherited.source, 'settings')
  assert.equal(by.inherited.transport, 'streamable-http')
  assert.equal(by.inherited.definition, 'https://example.test/mcp')
  assert.equal(by.inherited.toolLoading, 'eager')
  assert.equal(by.inherited.officialEnabled, true)
  assert.equal('editable' in by.inherited, false)
  assert.equal('removable' in by.inherited, false)

  assert.equal(by.foo.source, 'registered')
  assert.equal(by.foo.configured, true)
  assert.equal(by.foo.officialEnabled, true)
  assert.equal(by.foo.toolLoading, null)
  assert.equal(by.foo.config, null)
  assert.equal(by.foo.definition, '')
  assert.equal(by.foo.transport, 'unknown')
  assert.deepEqual(by.foo.status, { state: 'connected' })

  assert.equal(by.off.source, 'settings')
  assert.equal(by.off.officialEnabled, false)
  assert.equal(by.off.toolLoading, 'eager')
  assert.deepEqual(by.off.status, { state: 'disabled' })

  assert.equal(by.plaindoc.source, 'settings', '字典缺省 toolLoading 仍归 settings')
  assert.equal(by.plaindoc.toolLoading, 'eager', '缺省按官方默认 eager，不回落成 on-demand')
  assert.equal(by.plaindoc.officialEnabled, true, '字典缺省 enabled 为开')

  assert.equal(by.gone.source, 'retained')
  assert.equal(by.gone.configured, false)
  assert.equal(by.gone.config, null)
  assert.equal(by.gone.toolLoading, null)
  assert.equal(by.gone.officialEnabled, true)
  assert.deepEqual(by.gone.status, { state: 'failed', reason: 'cleanup' })

  assert.equal(by.gonedict.source, 'retained', 'retained 优先于字典归类')
  assert.equal(by.gonedict.configured, false)
  assert.equal(by.gonedict.definition, 'gone')
  assert.equal(by.gonedict.config.command, 'gone', 'retained 的展示配置仍来自字典')
  assert.equal(by.gonedict.officialEnabled, false)
  assert.equal(by.gonedict.toolLoading, 'on-demand')
})

test('findNamespace 优先 mcp-manager，否则按 schema 找', () => {
  assert.equal(findNamespace([{ ns: 'other', value: { servers: {} }, schema: {} }]), null)
  assert.equal(findNamespace([{ ns: 'x', value: { servers: {} }, schema: { json: 'toolLoading servers' } }])?.ns, 'x')
  assert.equal(findNamespace([{ ns: 'mcp-manager', value: { servers: {} } }, { ns: 'x', value: { servers: {} }, schema: { json: 'toolLoading' } }])?.ns, 'mcp-manager')
})

test('活动服务器行归 registered，config 取自行配置；同名时字典条目仍归 settings', () => {
  const views = [
    { name: 'github', configured: true, status: { state: 'connected' } },
    { name: 'docs', configured: true, status: { state: 'connected', toolCount: 3 }, authorization: { state: 'pending' } },
    { name: 'shared', configured: true, status: { state: 'connected' } },
  ]
  const configRows = [
    serverRow('docs', {
      transport: 'stdio',
      command: 'node',
      args: ['docs.mjs', '--port', '1'],
      env: { MODE: 'fast' },
      cwd: '/srv',
    }),
    serverRow('shared', { transport: 'stdio', command: 'from-row', args: ['row-arg'], toolLoading: 'on-demand' }),
    { entry: { options: { id: 'mcp-server-other', name: '@other/plugin', config: { serverName: 'not-a-server-row' } } }, disabled: false },
    { entry: { options: { id: 'mcp-server-noname', name: SERVER_ROW, config: { transport: 'stdio', command: 'x' } } }, disabled: false },
    { entry: { options: { id: 'mcp-server-notconfig', name: SERVER_ROW, config: 'oops' } }, disabled: false },
    null,
  ]
  const { ctx } = fakeOfficial({
    views,
    configRows,
    userServers: {
      github: dictEntry(),
      shared: dictEntry({ command: 'from-dict', args: ['dict-arg'], toolLoading: 'eager' }),
    },
  })
  const snap = readOfficial(ctx)
  assert.deepEqual(snap.warnings, [])
  assert.deepEqual(snap.rows.map((row) => row.serverName), ['github', 'docs', 'shared'])
  const by = Object.fromEntries(snap.rows.map((row) => [row.serverName, row]))

  assert.equal(by.docs.source, 'registered')
  assert.equal(by.docs.configured, true)
  assert.equal(by.docs.officialEnabled, true)
  assert.equal(by.docs.transport, 'stdio')
  assert.equal(by.docs.definition, 'node docs.mjs --port 1')
  assert.equal(by.docs.toolLoading, 'eager', '行配置缺省 toolLoading 按官方默认 eager')
  assert.deepEqual(by.docs.status, { state: 'connected', toolCount: 3 })
  assert.deepEqual(by.docs.authorization, { state: 'pending' })
  assert.deepEqual(by.docs.config, {
    transport: 'stdio',
    command: 'node',
    args: ['docs.mjs', '--port', '1'],
    env: { MODE: 'fast' },
    cwd: '/srv',
    enabled: true,
  })
  assert.equal('serverName' in by.docs.config, false)
  assert.equal('editable' in by.docs, false)
  assert.equal('removable' in by.docs, false)

  assert.equal(by.shared.source, 'settings', 'settings 字典条目优先于同名服务器行')
  assert.equal(by.shared.config.command, 'from-dict')
  assert.equal(by.shared.toolLoading, 'eager')

  assert.equal(snap.rows.some((row) => row.serverName === 'not-a-server-row'), false)
  assert.equal(snap.rows.some((row) => row.serverName === 'oops'), false)
})

test('停用/未启动的服务器行不在 list() 也进名册，按配置顺序补后；config 来自行配置', () => {
  const views = [
    { name: 'github', configured: true, status: { state: 'connected' } },
    { name: 'docs', configured: true, status: { state: 'connected' } },
  ]
  const configRows = [
    serverRow('alpha', { transport: 'streamable-http', url: 'https://alpha.test/mcp', headers: { 'X-Test': '1' }, toolLoading: 'on-demand' }, { disabled: true }),
    serverRow('docs', { transport: 'stdio', command: 'node', args: ['docs.mjs'] }),
    serverRow('ghost', { transport: 'streamable-http', url: 'https://ghost.test/mcp' }),
    serverRow('docs', { transport: 'stdio', command: 'duplicate', args: [] }),
    serverRow('alpha', { transport: 'stdio', command: 'duplicate', args: [] }, { disabled: true }),
  ]
  const { ctx } = fakeOfficial({ views, configRows, userServers: { github: dictEntry() } })
  const snap = readOfficial(ctx)
  assert.deepEqual(snap.warnings, [])
  assert.equal(snap.available, true)
  assert.deepEqual(snap.rows.map((row) => row.serverName), ['github', 'docs', 'alpha', 'ghost'])
  assert.equal(views.some((view) => view.name === 'alpha'), false, '停用行确实不在 list() 里')
  const by = Object.fromEntries(snap.rows.map((row) => [row.serverName, row]))

  assert.equal(by.alpha.source, 'registered')
  assert.equal(by.alpha.configured, false)
  assert.equal(by.alpha.officialEnabled, false)
  assert.equal(by.alpha.status, null)
  assert.equal(by.alpha.transport, 'streamable-http')
  assert.equal(by.alpha.definition, 'https://alpha.test/mcp')
  assert.equal(by.alpha.toolLoading, 'on-demand')
  assert.deepEqual(by.alpha.config, {
    transport: 'streamable-http',
    url: 'https://alpha.test/mcp',
    headers: { 'X-Test': '1' },
    toolLoading: 'on-demand',
    enabled: false,
  })
  assert.equal(by.alpha.config !== null && typeof by.alpha.config === 'object', true)

  assert.equal(by.ghost.source, 'registered')
  assert.equal(by.ghost.configured, false)
  assert.equal(by.ghost.officialEnabled, true, '未停用但未启动的行官方意图仍为开')
  assert.equal(by.ghost.status, null)
  assert.equal(by.ghost.toolLoading, 'eager')
  assert.deepEqual(by.ghost.config, {
    transport: 'streamable-http',
    url: 'https://ghost.test/mcp',
    enabled: true,
  })

  assert.equal(snap.rows.filter((row) => row.serverName === 'alpha').length, 1, '重名行只补一次')
  assert.equal(by.docs.definition, 'node docs.mjs', '同名行取配置顺序里的第一行')
  assert.equal(by.docs.source, 'registered')
})

test('configEditor 缺失或抛错：不退化成不可用，只知名册退回 list() 并给可读提示', () => {
  const views = [
    { name: 'github', configured: true, status: { state: 'connected' } },
    { name: 'foo', configured: true, status: { state: 'connected' } },
  ]
  const configRows = [serverRow('alpha', { transport: 'stdio', command: 'x', args: [] }, { disabled: true })]

  const missing = fakeOfficial({ views, userServers: { github: dictEntry() }, withConfigEditor: false, configRows })
  const snap = readOfficial(missing.ctx)
  assert.equal(snap.available, true)
  assert.equal(snap.managerAvailable, true)
  assert.deepEqual(snap.rows.map((row) => row.serverName), ['github', 'foo'])
  assert.equal(snap.rows[0].source, 'settings')
  assert.equal(snap.rows.some((row) => row.serverName === 'alpha'), false)
  assert.ok(snap.warnings.some((w) => w.includes('configEditor') && w.includes('停用或未启动的服务器行不在只读清单里')))

  const throwing = readOfficial(fakeOfficial({ views, configRows, configEditorThrows: true }).ctx)
  assert.equal(throwing.available, true)
  assert.deepEqual(throwing.rows.map((row) => row.serverName), ['github', 'foo'])
  assert.ok(throwing.warnings.some((w) => w.includes('configEditor') && w.includes('config editor down')))

  const inner = fakeOfficial({ views, configRows })
  const throwingGet = readOfficial({
    get(name) {
      if (name === 'configEditor') throw new Error('service not ready')
      return inner.ctx.get(name)
    },
  })
  assert.equal(throwingGet.available, true)
  assert.deepEqual(throwingGet.rows.map((row) => row.serverName), ['github', 'foo'])
  assert.ok(throwingGet.warnings.some((w) => w.includes('configEditor')))

  const notArray = readOfficial({
    get(name) {
      if (name === 'configEditor') return { configuration: () => ({}) }
      return inner.ctx.get(name)
    },
  })
  assert.equal(notArray.available, true)
  assert.deepEqual(notArray.rows.map((row) => row.serverName), ['github', 'foo'])
  assert.ok(notArray.warnings.some((w) => w.includes('configEditor')))
})

test('settings 不可用：仍可用且提示只为读字典所需，不出现写语义', () => {
  const views = [{ name: 'github', configured: true, status: { state: 'connected' } }]
  const snap = readOfficial(fakeOfficial({ views, withSettings: false }).ctx)
  assert.equal(snap.available, true)
  assert.equal(snap.managerAvailable, true)
  assert.equal(snap.rows.length, 1)
  assert.equal(snap.rows[0].source, 'registered')
  assert.equal(snap.rows[0].config, null)
  assert.equal(snap.rows[0].toolLoading, null)
  assert.ok(snap.warnings.some((w) => w.includes('settings') && w.includes('servers 字典')))
  assert.equal(snap.warnings.some((w) => /无法编辑|服务器定义只读/.test(w)), false)

  const failed = readOfficial(fakeOfficial({ views, settingsThrows: true }).ctx)
  assert.equal(failed.available, true)
  assert.equal(failed.rows.length, 1)
  assert.ok(failed.warnings.some((w) => w.includes('读取官方 Settings 失败') && w.includes('settings down')))
  assert.equal(failed.warnings.some((w) => /无法编辑|服务器定义只读/.test(w)), false)

  const noNamespace = readOfficial(fakeOfficial({
    views,
    namespaces: [{ ns: 'other', value: { servers: {} }, schema: {} }],
  }).ctx)
  assert.equal(noNamespace.available, true)
  assert.equal(noNamespace.rows.length, 1)
  assert.ok(noNamespace.warnings.some((w) => w.includes('Settings 命名空间')))
  assert.equal(noNamespace.warnings.some((w) => /无法编辑|服务器定义只读/.test(w)), false)
})

test('只读适配：不再导出任何服务器定义写函数，产物不含写路径/受管凭据', () => {
  assert.deepEqual(Object.keys(official).sort(), ['configEditorOf', 'findNamespace', 'managerOf', 'readOfficial', 'settingsOf'])
  const source = readFileSync(new URL('../../../lib/domains/mcp/official.js', import.meta.url), 'utf8')
  for (const name of [
    'saveServer', 'patchServer', 'removeServer', 'restartServer', 'CredentialPlanner',
    'sweepManagedCredentials', 'credentialsOf', 'managed-credentials.json', 'looksLikeSecretValue',
    'convertPathToTemplates', 'convertUrlToTemplates', 'recordMcpTiming', 'recentMcpTimings',
    'SERVER_NAME_PATTERN', 'writeFileAtomic', 'parseServerDefInput',
  ]) {
    assert.equal(source.includes(name), false, `official.js 不应残留 ${name}`)
  }
  assert.equal(source.includes('.mutate('), false, '不应再调用官方 settings 写入')
})
