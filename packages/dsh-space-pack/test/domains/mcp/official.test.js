import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  readOfficial,
  saveServer,
  patchServer,
  removeServer,
  restartServer,
  findNamespace,
  OfficialError,
  looksLikeSecretValue,
} from '../../../lib/domains/mcp/official.js'

const TEST_HOME = mkdtempSync(join(tmpdir(), 'dmp-official-'))
process.env['DSH_HOME'] = TEST_HOME

function fakeOfficial() {
  // 每次换一份全新的受管凭据登记与临时 home，测试之间不串味。
  rmSync(join(TEST_HOME, 'state'), { recursive: true, force: true })
  mkdirSync(join(TEST_HOME, 'state'), { recursive: true })
  const state = {
    revision: 5,
    user: { github: { transport: 'stdio', command: 'npx', args: ['-y', 'server-github'], env: { GITHUB_TOKEN: '${credential:MCP_GITHUB_ENV_GITHUB_TOKEN}' }, cwd: '', toolLoading: 'on-demand', enabled: true, reconnect: { enabled: false } } },
    base: {
      inherited: { transport: 'streamable-http', url: 'https://example.test/mcp', headers: {}, toolLoading: 'eager', enabled: true },
      off: { transport: 'stdio', command: 'x', args: [], toolLoading: 'eager', enabled: false },
    },
    views: [
      { name: 'github', configured: true, status: { state: 'connected', toolCount: 2 } },
      { name: 'inherited', configured: true, status: { state: 'connected' } },
      { name: 'foo', configured: true, status: { state: 'connected' } },
      { name: 'off', configured: true, status: { state: 'disabled' } },
      { name: 'gone', configured: false, status: { state: 'failed', reason: 'cleanup' } },
    ],
    calls: [],
    credCalls: [],
    creds: new Map(),
    failNext: null,
    failCredSet: null,
  }
  const settings = {
    describe() {
      return [{
        ns: 'mcp-manager',
        revision: state.revision,
        schema: { servers: true, toolLoading: true },
        value: { servers: { ...state.base, ...state.user } },
        user: { servers: state.user },
      }]
    },
    async mutate(ns, ops, expected) {
      state.calls.push({ ns, ops, expected })
      if (state.failNext !== null) {
        const error = state.failNext
        state.failNext = null
        throw error
      }
      if (expected !== undefined && expected !== state.revision) {
        const error = new Error('changed since it was read')
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      for (const op of ops) {
        const [, name] = op.path
        if (op.op === 'set') {
          state.user[name] = JSON.parse(JSON.stringify(op.value))
          if (!state.views.some((view) => view.name === name)) state.views.push({ name, configured: true, status: { state: 'connected' } })
        } else {
          delete state.user[name]
          state.views = state.views.filter((view) => view.name !== name)
        }
      }
      state.revision += 1
    },
  }
  const manager = {
    list: () => JSON.parse(JSON.stringify(state.views)),
    restart: async (name) => { state.calls.push({ restart: name }) },
  }
  const credentials = {
    async resolve(ref) {
      state.credCalls.push({ op: 'resolve', ref })
      return state.creds.has(ref) ? { value: state.creds.get(ref), source: 'file' } : undefined
    },
    async describe(ref) {
      state.credCalls.push({ op: 'describe', ref })
      return state.creds.has(ref) ? { configured: true, source: 'file', writable: true } : { configured: false, writable: true }
    },
    async set(ref, value) {
      state.credCalls.push({ op: 'set', ref })
      if (state.failCredSet !== null) {
        const error = state.failCredSet
        state.failCredSet = null
        throw error
      }
      if (value === '') throw new Error('empty credential value')
      state.creds.set(ref, value)
    },
    async unset(ref) {
      state.credCalls.push({ op: 'unset', ref })
      state.creds.delete(ref)
    },
  }
  const ctx = { get: (name) => (name === 'mcpManager' ? manager : name === 'settings' ? settings : name === 'credentials' ? credentials : undefined) }
  return { ctx, state, settings, manager, credentials }
}

test('官方 mcp-manager 不在：显式不可用并给出原因', () => {
  const snap = readOfficial({ get: () => undefined })
  assert.equal(snap.available, false)
  assert.match(snap.reason, /mcp-manager/)
  assert.equal(snap.managerAvailable, false)
  assert.equal(snap.rows.length, 0)
})

test('读官方视图：可编辑、注册、停用、清理残留四类行', () => {
  const { ctx } = fakeOfficial()
  const snap = readOfficial(ctx)
  assert.equal(snap.available, true)
  assert.equal(snap.namespace, 'mcp-manager')
  assert.equal(snap.revision, 5)
  const by = Object.fromEntries(snap.rows.map((row) => [row.serverName, row]))
  assert.equal(by.github.rowKey, 'server:github')
  assert.equal(by.github.source, 'settings')
  assert.equal(by.github.editable, true)
  assert.equal(by.github.removable, true)
  assert.equal(by.github.transport, 'stdio')
  assert.equal(by.github.definition, 'npx -y server-github')
  assert.equal(by.github.toolLoading, 'on-demand')
  assert.equal(by.github.officialEnabled, true)
  assert.deepEqual(by.github.config.args, ['-y', 'server-github'])
  assert.equal('reconnect' in by.github.config, false)
  assert.equal(by.foo.source, 'registered')
  assert.equal(by.foo.editable, false)
  assert.equal(by.foo.toolLoading, null)
  assert.equal(by.off.officialEnabled, false)
  assert.equal(by.inherited.source, 'settings')
  assert.equal(by.inherited.removable, false)
  assert.equal(by.inherited.transport, 'streamable-http')
  assert.equal(by.gone.source, 'retained')
  assert.equal(by.gone.editable, false)
  assert.equal('toolLoading' in snap.settingsServers.github, true)
})

test('findNamespace 优先 mcp-manager，否则按 schema 找', () => {
  assert.equal(findNamespace([{ ns: 'other', value: { servers: {} }, schema: {} }]), null)
  assert.equal(findNamespace([{ ns: 'x', value: { servers: {} }, schema: { json: 'toolLoading servers' } }])?.ns, 'x')
  assert.equal(findNamespace([{ ns: 'mcp-manager', value: { servers: {} } }, { ns: 'x', value: { servers: {} }, schema: { json: 'toolLoading' } }])?.ns, 'mcp-manager')
})

test('save 新服务器：写官方 Settings，路径 servers.<name>，带 expectedRevision', async () => {
  const { ctx, state } = fakeOfficial()
  const result = await saveServer(ctx, {
    name: 'newbie',
    def: { transport: 'stdio', command: 'node', args: ['s.js'], env: { A: '1' } },
    toolLoading: 'on-demand',
    expectedRevision: 5,
  })
  assert.equal(result.revision, 6)
  assert.deepEqual(result.credentials, [], '普通值 A=1 不是密钥，不转凭据')
  assert.equal(state.creds.size, 0)
  const call = state.calls.at(-1)
  assert.equal(call.ns, 'mcp-manager')
  assert.deepEqual(call.ops[0].path, ['servers', 'newbie'])
  assert.deepEqual(call.ops[0].value, {
    transport: 'stdio', command: 'node', args: ['s.js'], env: { A: '1' }, cwd: '', toolLoading: 'on-demand', enabled: true,
  })
  assert.equal(call.expected, 5)
})

test('save 保留未展示官方字段；切换 transport 去掉另一传输的字段', async () => {
  const { ctx, state } = fakeOfficial()
  const result = await saveServer(ctx, { name: 'github', def: { transport: 'streamable-http', url: 'https://mcp.test/x', headers: { Authorization: 'Bearer token' } } })
  const entry = state.user.github
  assert.equal(entry.reconnect.enabled, false)
  assert.equal(entry.toolLoading, 'on-demand')
  assert.equal(entry.url, 'https://mcp.test/x')
  assert.deepEqual(entry.headers, { Authorization: '${credential:MCP_GITHUB_HEADER_AUTHORIZATION}' })
  assert.equal(state.creds.get('MCP_GITHUB_HEADER_AUTHORIZATION'), 'Bearer token')
  assert.deepEqual(result.credentials, [{ ref: 'MCP_GITHUB_HEADER_AUTHORIZATION', action: 'added' }])
  for (const key of ['command', 'args', 'env', 'cwd']) assert.equal(key in entry, false, key)
})

test('save 拒绝占用注册条目名与非法输入', async () => {
  const { ctx } = fakeOfficial()
  await assert.rejects(() => saveServer(ctx, { name: 'foo', def: { transport: 'stdio', command: 'x' } }), (error) => error instanceof OfficialError && error.kind === 'bad-request')
  await assert.rejects(() => saveServer(ctx, { name: 'bad name', def: { transport: 'stdio', command: 'x' } }), /serverName/)
  await assert.rejects(() => saveServer(ctx, { name: 'ok', def: { transport: 'stdio', command: '' } }), /command/)
  await assert.rejects(() => saveServer(ctx, { name: 'ok', def: { transport: 'streamable-http', url: '' } }), /url/)
  await assert.rejects(() => saveServer(ctx, { name: 'ok', def: { transport: 'stdio', command: 'x' }, toolLoading: 'lazy' }), /toolLoading/)
})

test('patch 只改 officialEnabled / toolLoading，保留其它官方字段', async () => {
  const { ctx, state } = fakeOfficial()
  const revision = await patchServer(ctx, { name: 'github', patch: { officialEnabled: false, toolLoading: 'eager' }, expectedRevision: 5 })
  assert.equal(revision, 6)
  const entry = state.user.github
  assert.equal(entry.enabled, false)
  assert.equal(entry.toolLoading, 'eager')
  assert.equal(entry.reconnect.enabled, false)
  assert.deepEqual(state.calls.at(-1).ops[0].path, ['servers', 'github'])
  await assert.rejects(() => patchServer(ctx, { name: 'github', patch: { mode: 'lazy' } }), /不支持/)
  await assert.rejects(() => patchServer(ctx, { name: 'foo', patch: { officialEnabled: true } }), /不是可在官方 Settings 中编辑/)
})

test('remove 只删用户层覆盖；继承条目拒绝；冲突映射为 bad-request', async () => {
  const { ctx, state } = fakeOfficial()
  await removeServer(ctx, { name: 'github', expectedRevision: 5 })
  assert.equal(state.calls.at(-1).ops[0].op, 'unset')
  assert.deepEqual(state.calls.at(-1).ops[0].path, ['servers', 'github'])
  await assert.rejects(() => removeServer(ctx, { name: 'inherited' }), /继承/)
  await assert.rejects(() => removeServer(ctx, { name: 'foo' }), /没有名为/)
  state.failNext = Object.assign(new Error('changed since it was read'), { code: 'SETTINGS_CONFLICT' })
  await assert.rejects(
    () => saveServer(ctx, { name: 'github', def: { transport: 'stdio', command: 'npx', args: [] } }),
    (error) => error instanceof OfficialError && error.kind === 'bad-request' && /changed since it was read/.test(error.message),
  )
  state.failNext = new Error('Config field "servers.x" is not volatile')
  await assert.rejects(() => saveServer(ctx, { name: 'github', def: { transport: 'stdio', command: 'npx', args: [] } }), /not volatile/)
})

test('restart 走官方 mcpManager.restart', async () => {
  const { ctx, state } = fakeOfficial()
  await restartServer(ctx, { name: 'github' })
  assert.deepEqual(state.calls.at(-1), { restart: 'github' })
  await assert.rejects(() => restartServer({ get: () => undefined }, { name: 'github' }), /mcp-manager/)
})

test('save 自动把 URL 的 query/userinfo 与请求头/环境变量明文写入凭据存储并替换成模板', async () => {
  const { ctx, state } = fakeOfficial()
  const url = 'https://alice:fake-pass@mcp.example.invalid/mcp/token/pathSecret42?lang=zh&token=fake-token-123&apikey=fake-key-456&empty=#frag'
  const result = await saveServer(ctx, {
    name: 'demo',
    def: {
      transport: 'streamable-http',
      url,
      headers: { Authorization: 'Bearer fake-header-token', 'X-Trace': 'trace-1', 'X-Custom': 'sk-live-1234567890abcdef' },
    },
  })
  assert.deepEqual(result.credentials, [
    { ref: 'MCP_DEMO_URL_USERNAME', action: 'added' },
    { ref: 'MCP_DEMO_URL_PASSWORD', action: 'added' },
    { ref: 'MCP_DEMO_URL_PATH_7', action: 'added' },
    { ref: 'MCP_DEMO_URL_TOKEN', action: 'added' },
    { ref: 'MCP_DEMO_URL_APIKEY', action: 'added' },
    { ref: 'MCP_DEMO_HEADER_AUTHORIZATION', action: 'added' },
    { ref: 'MCP_DEMO_HEADER_X_CUSTOM', action: 'added' },
  ])
  const entry = state.user.demo
  assert.equal(
    entry.url,
    'https://${credential:MCP_DEMO_URL_USERNAME}:${credential:MCP_DEMO_URL_PASSWORD}@mcp.example.invalid/mcp/token/${credential:MCP_DEMO_URL_PATH_7}?lang=zh&token=${credential:MCP_DEMO_URL_TOKEN}&apikey=${credential:MCP_DEMO_URL_APIKEY}&empty=#frag',
  )
  assert.deepEqual(entry.headers, {
    Authorization: '${credential:MCP_DEMO_HEADER_AUTHORIZATION}',
    'X-Trace': 'trace-1',
    'X-Custom': '${credential:MCP_DEMO_HEADER_X_CUSTOM}',
  })
  assert.equal(state.creds.get('MCP_DEMO_URL_USERNAME'), 'alice')
  assert.equal(state.creds.get('MCP_DEMO_URL_PASSWORD'), 'fake-pass')
  assert.equal(state.creds.get('MCP_DEMO_URL_PATH_7'), 'pathSecret42')
  assert.equal(state.creds.get('MCP_DEMO_URL_TOKEN'), 'fake-token-123')
  assert.equal(state.creds.get('MCP_DEMO_URL_APIKEY'), 'fake-key-456')
  assert.equal(state.creds.get('MCP_DEMO_HEADER_AUTHORIZATION'), 'Bearer fake-header-token')
  assert.equal(state.creds.get('MCP_DEMO_HEADER_X_CUSTOM'), 'sk-live-1234567890abcdef')
  assert.equal(state.creds.has('MCP_DEMO_HEADER_X_TRACE'), false, '普通头 X-Trace 不应进凭据存储')
  for (const secret of ['fake-token-123', 'fake-key-456', 'fake-header-token', 'fake-pass']) {
    assert.equal(JSON.stringify(result).includes(secret), false, '返回与错误不得回显凭据值')
    assert.equal(JSON.stringify(entry).includes(secret), false, '官方服务器配置不得保留明文')
  }
})

test('save 的 env 只转敏感名称或看起来像密钥的值；普通值、空值与已有模板保留', async () => {
  const { ctx, state } = fakeOfficial()
  const result = await saveServer(ctx, {
    name: 'demo-stdio',
    def: {
      transport: 'stdio',
      command: 'node',
      args: ['s.js'],
      env: { API_KEY: 'fake-env-key', EMPTY: '', MODE: 'fast', RANDOM: 'sk-demo-1234567890abcdef', KEEP: '${credential:MY_REF}', TRACE: 'trace-123' },
      cwd: '/work',
    },
  })
  assert.deepEqual(result.credentials, [
    { ref: 'MCP_DEMO_STDIO_ENV_API_KEY', action: 'added' },
    { ref: 'MCP_DEMO_STDIO_ENV_RANDOM', action: 'added' },
  ])
  assert.deepEqual(state.user['demo-stdio'].env, {
    API_KEY: '${credential:MCP_DEMO_STDIO_ENV_API_KEY}',
    EMPTY: '',
    MODE: 'fast',
    RANDOM: '${credential:MCP_DEMO_STDIO_ENV_RANDOM}',
    KEEP: '${credential:MY_REF}',
    TRACE: 'trace-123',
  })
  assert.equal(state.creds.get('MCP_DEMO_STDIO_ENV_API_KEY'), 'fake-env-key')
  assert.equal(state.creds.get('MCP_DEMO_STDIO_ENV_RANDOM'), 'sk-demo-1234567890abcdef')
  assert.equal(state.creds.has('MCP_DEMO_STDIO_ENV_MODE'), false)
  assert.equal(state.creds.has('MCP_DEMO_STDIO_ENV_EMPTY'), false)
  assert.equal(JSON.stringify(result).includes('fake-env-key'), false)
  assert.equal(state.user['demo-stdio'].args[0], 's.js')
  assert.equal(state.user['demo-stdio'].cwd, '/work')
})

test('save 自动改写 stdio 的 args 与像密钥的路径段，并保留普通参数', async () => {
  const { ctx, state } = fakeOfficial()
  const result = await saveServer(ctx, {
    name: 'argy',
    def: {
      transport: 'stdio',
      command: 'node',
      args: [
        '--token', 'short-value-any',
        '--api-key=sk-demo-1234567890',
        '--verbose',
        '--foo=bar',
        'https://api.example.invalid/mcp/token/abc123?mode=1',
        'plain-arg',
        'sk-bare-1234567890abcdef',
      ],
      cwd: '/home/user/sk-demo-1234567890abcdef/project',
    },
  })
  const entry = state.user.argy
  assert.equal(entry.args[0], '--token')
  assert.equal(entry.args[1], '${credential:MCP_ARGY_ARG_TOKEN}')
  assert.equal(entry.args[2], '--api-key=${credential:MCP_ARGY_ARG_API_KEY}')
  assert.equal(entry.args[3], '--verbose')
  assert.equal(entry.args[4], '--foo=bar', '非敏感短值不改写')
  assert.equal(entry.args[5], 'https://api.example.invalid/mcp/token/${credential:MCP_ARGY_URL_PATH_7}?mode=1')
  assert.equal(entry.args[6], 'plain-arg')
  assert.equal(entry.args[7], '${credential:MCP_ARGY_ARG_8}')
  assert.equal(entry.cwd, '/home/user/${credential:MCP_ARGY_CWD_7}/project')
  assert.equal(entry.command, 'node')
  assert.equal(state.creds.get('MCP_ARGY_ARG_TOKEN'), 'short-value-any')
  assert.equal(state.creds.get('MCP_ARGY_ARG_API_KEY'), 'sk-demo-1234567890')
  assert.equal(state.creds.get('MCP_ARGY_URL_PATH_7'), 'abc123')
  assert.equal(state.creds.get('MCP_ARGY_ARG_8'), 'sk-bare-1234567890abcdef')
  assert.equal(state.creds.get('MCP_ARGY_CWD_7'), 'sk-demo-1234567890abcdef')
  assert.deepEqual(result.credentials.map((item) => item.ref), [
    'MCP_ARGY_ARG_TOKEN', 'MCP_ARGY_ARG_API_KEY', 'MCP_ARGY_URL_PATH_7', 'MCP_ARGY_ARG_8', 'MCP_ARGY_CWD_7',
  ])
})

test('save 复用同值、轮换已引用基础名、冲突换名；重复保存模板幂等', async () => {
  const { ctx, state } = fakeOfficial()
  state.creds.set('MCP_JOPLIN_URL_TOKEN', 'old-token')
  const first = await saveServer(ctx, { name: 'joplin', def: { transport: 'streamable-http', url: 'http://127.0.0.1:41184/mcp?token=old-token' } })
  assert.deepEqual(first.credentials, [{ ref: 'MCP_JOPLIN_URL_TOKEN', action: 'reused' }])
  assert.equal(state.user.joplin.url, 'http://127.0.0.1:41184/mcp?token=${credential:MCP_JOPLIN_URL_TOKEN}')
  assert.equal(state.credCalls.some((call) => call.op === 'set'), false, '同值复用不得重写凭据')

  const rotated = await saveServer(ctx, { name: 'joplin', def: { transport: 'streamable-http', url: 'http://127.0.0.1:41184/mcp?token=new-token' } })
  assert.deepEqual(rotated.credentials, [{ ref: 'MCP_JOPLIN_URL_TOKEN', action: 'updated' }])
  assert.equal(state.user.joplin.url, 'http://127.0.0.1:41184/mcp?token=${credential:MCP_JOPLIN_URL_TOKEN}')
  assert.equal(state.creds.get('MCP_JOPLIN_URL_TOKEN'), 'new-token')
  assert.equal(state.creds.has('MCP_JOPLIN_URL_TOKEN_2'), false)

  const before = state.credCalls.length
  const same = await saveServer(ctx, { name: 'joplin', def: { transport: 'streamable-http', url: 'http://127.0.0.1:41184/mcp?token=${credential:MCP_JOPLIN_URL_TOKEN}' } })
  assert.deepEqual(same.credentials, [])
  assert.equal(state.credCalls.length, before, '已有模板不触碰凭据存储')

  state.creds.set('MCP_OTHER_URL_TOKEN', 'someone-else')
  const conflict = await saveServer(ctx, { name: 'other', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=fresh-secret' } })
  assert.deepEqual(conflict.credentials, [{ ref: 'MCP_OTHER_URL_TOKEN_2', action: 'added' }])
  assert.equal(state.user.other.url, 'https://x.invalid/mcp?token=${credential:MCP_OTHER_URL_TOKEN_2}')
  assert.equal(state.creds.get('MCP_OTHER_URL_TOKEN'), 'someone-else', '别的服务器的基础名不得被覆盖')
  assert.equal(state.creds.get('MCP_OTHER_URL_TOKEN_2'), 'fresh-secret')

  state.creds.set('MCP_REUSE_URL_APIKEY', 'same-secret')
  const reuse = await saveServer(ctx, { name: 'reuse', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?apikey=same-secret' } })
  assert.deepEqual(reuse.credentials, [{ ref: 'MCP_REUSE_URL_APIKEY', action: 'reused' }])
})

test('save 允许已模板化的 URL/非敏感参数/空值；整串凭据 URL 原样保存', async () => {
  const { ctx, state } = fakeOfficial()
  const templated = 'http://127.0.0.1:41184/mcp?token=${credential:MCP_JOPLIN_URL_TOKEN}'
  const plainSave = await saveServer(ctx, { name: 'joplin', def: { transport: 'streamable-http', url: templated } })
  assert.deepEqual(plainSave.credentials, [])
  assert.equal(state.user.joplin.url, templated)
  const emptyAndSafe = 'https://mcp.example.invalid/monkey?token=&apikey=#key=keep'
  await saveServer(ctx, { name: 'safe', def: { transport: 'streamable-http', url: emptyAndSafe } })
  assert.equal(state.user.safe.url, emptyAndSafe)
  const wholeTemplate = '${credential:MCP_SOMESERVER_URL}'
  await saveServer(ctx, { name: 'whole', def: { transport: 'streamable-http', url: wholeTemplate } })
  assert.equal(state.user.whole.url, wholeTemplate)
  const templatedUserinfo = 'https://${credential:MCP_U}:${credential:MCP_P}@mcp.example.invalid/path'
  await saveServer(ctx, { name: 'ui', def: { transport: 'streamable-http', url: templatedUserinfo } })
  assert.equal(state.user.ui.url, templatedUserinfo)
})

test('save 写 Settings 失败或冲突时回滚本次新增/更新的凭据', async () => {
  const { ctx, state } = fakeOfficial()
  state.creds.set('MCP_EXISTING_URL_TOKEN', 'existing-token')
  state.failNext = Object.assign(new Error('changed since it was read'), { code: 'SETTINGS_CONFLICT' })
  await assert.rejects(
    () => saveServer(ctx, { name: 'rollback-new', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=brand-new', headers: { Authorization: 'Bearer h' } } }),
    /changed since it was read/,
  )
  assert.equal(state.creds.has('MCP_ROLLBACK_NEW_URL_TOKEN'), false, '新增的凭据应被 unset')
  assert.equal(state.creds.has('MCP_ROLLBACK_NEW_HEADER_AUTHORIZATION'), false)
  assert.equal(Object.hasOwn(state.user, 'rollback-new'), false)

  // 轮换失败：恢复旧值，不删已有引用
  await saveServer(ctx, { name: 'existing', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=existing-token' } })
  assert.equal(state.creds.get('MCP_EXISTING_URL_TOKEN'), 'existing-token')
  state.failNext = new Error('Config field "servers.existing" is not volatile')
  await assert.rejects(
    () => saveServer(ctx, { name: 'existing', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=rotated-token' } }),
    /not volatile/,
  )
  assert.equal(state.creds.get('MCP_EXISTING_URL_TOKEN'), 'existing-token', '失败后旧凭据值恢复')
  assert.equal(state.user.existing.url, 'https://x.invalid/mcp?token=${credential:MCP_EXISTING_URL_TOKEN}')
})

test('save 写凭据失败时回滚先前写入且不写 Settings；缺凭据服务且有明文时明确报错', async () => {
  const { ctx, state } = fakeOfficial()
  state.failCredSet = new Error('credential file writable error')
  await assert.rejects(
    () => saveServer(ctx, { name: 'cred-fail', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=abc&apikey=def' } }),
    /写入官方凭据存储失败/,
  )
  assert.equal(state.creds.size, 0, '已写入的第一个凭据回滚')
  assert.equal(state.calls.length, 0, '凭据写失败不得写官方 Settings')
  assert.equal(Object.hasOwn(state.user, 'cred-fail'), false)

  const noCreds = { get: (name) => (name === 'credentials' ? undefined : ctx.get(name)) }
  await assert.rejects(
    () => saveServer(noCreds, { name: 'no-creds', def: { transport: 'stdio', command: 'x', env: { API_KEY: 'plain' } } }),
    /凭据服务不可用/,
  )
  assert.equal(Object.hasOwn(state.user, 'no-creds'), false)
  // 没有明文需要转换时不依赖凭据服务
  const ok = await saveServer(noCreds, { name: 'no-plain', def: { transport: 'stdio', command: 'x', env: { KEEP: '${credential:MY_REF}' } } })
  assert.deepEqual(ok.credentials, [])
  assert.equal(state.user['no-plain'].env.KEEP, '${credential:MY_REF}')
})

test('save 移除字段或改参数名后回收不再被引用的本服务器自动凭据', async () => {
  const { ctx, state } = fakeOfficial()
  await saveServer(ctx, {
    name: 'cleanup-demo',
    def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=old-secret', headers: { Authorization: 'Bearer old-header' } },
  })
  assert.equal(state.creds.has('MCP_CLEANUP_DEMO_URL_TOKEN'), true)
  assert.equal(state.creds.has('MCP_CLEANUP_DEMO_HEADER_AUTHORIZATION'), true)

  // 只移除请求头：header 凭据回收，URL 仍在用 token 保留
  const partial = await saveServer(ctx, {
    name: 'cleanup-demo',
    def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=${credential:MCP_CLEANUP_DEMO_URL_TOKEN}', headers: {} },
  })
  assert.equal(partial.credentials.length, 0)
  assert.equal(state.creds.has('MCP_CLEANUP_DEMO_HEADER_AUTHORIZATION'), false)
  assert.equal(state.creds.get('MCP_CLEANUP_DEMO_URL_TOKEN'), 'old-secret')

  // 参数名 token → apikey：旧 token 引用回收
  await saveServer(ctx, { name: 'cleanup-demo', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?apikey=new-key', headers: {} } })
  assert.equal(state.creds.has('MCP_CLEANUP_DEMO_URL_TOKEN'), false)
  assert.equal(state.creds.get('MCP_CLEANUP_DEMO_URL_APIKEY'), 'new-key')

  // 全部移除：不留凭据
  await saveServer(ctx, { name: 'cleanup-demo', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp', headers: {} } })
  assert.equal(state.creds.size, 0)
})

test('removeServer 回收该服务器的自动/迁移命名凭据，仍被其它配置引用时保留；删除失败不回收', async () => {
  const { ctx, state } = fakeOfficial()
  await saveServer(ctx, { name: 'rm-demo', def: { transport: 'streamable-http', url: 'https://x.invalid/mcp?token=rm-token' } })
  await saveServer(ctx, { name: 'holder', def: { transport: 'stdio', command: 'x', env: { SHARED: '${credential:MCP_RM_DEMO_URL_TOKEN}' } } })
  state.failNext = new Error('delete failed')
  await assert.rejects(() => removeServer(ctx, { name: 'rm-demo' }), /delete failed/)
  assert.equal(state.creds.get('MCP_RM_DEMO_URL_TOKEN'), 'rm-token', '删除失败不得回收凭据')
  await removeServer(ctx, { name: 'rm-demo' })
  assert.equal(state.creds.get('MCP_RM_DEMO_URL_TOKEN'), 'rm-token', '仍被 holder 引用不得删除')
  await removeServer(ctx, { name: 'holder' })
  assert.equal(state.creds.has('MCP_RM_DEMO_URL_TOKEN'), false, '最后一个引用移除后回收')

  // 迁移脚本生成、从未登记过的 MCP_JOPLIN_URL_TOKEN：删除时按本服务器自动命名候选回收
  state.creds.set('MCP_JOPLIN_URL_TOKEN', 'migrated-token')
  state.user.joplin = {
    transport: 'streamable-http',
    url: 'http://127.0.0.1:41184/mcp?token=${credential:MCP_JOPLIN_URL_TOKEN}',
    headers: {},
    enabled: true,
    toolLoading: 'on-demand',
  }
  state.views.push({ name: 'joplin', configured: true, status: { state: 'connected' } })
  await removeServer(ctx, { name: 'joplin' })
  assert.equal(state.creds.has('MCP_JOPLIN_URL_TOKEN'), false)
})

test('looksLikeSecretValue：常见密钥形态与长随机串为真，普通值与模板为假', () => {
  for (const value of ['Bearer sk-abc12345', 'sk-demo-1234567890', 'ghp_abcdefgh12345678', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature', 'abcdef0123456789abcdef0123456789', 'AbCdEfGhIjKlMnOpQrStUv12']) {
    assert.equal(looksLikeSecretValue(value), true, value)
  }
  for (const value of ['', 'fast', 'production', 'trace-1', 'application/json', '${credential:MY_REF}', 'Bearer ${credential:X}', 'https://example.invalid/path', '1.2.3']) {
    assert.equal(looksLikeSecretValue(value), false, value)
  }
})
