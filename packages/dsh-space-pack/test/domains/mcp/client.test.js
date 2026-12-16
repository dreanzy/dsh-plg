import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pendingKeyOf } from '../../../lib/core/pendingKeys.js'
import { loadClient, loadPanel, walk } from '../../../../../scripts/test-helpers/panel.mjs'

/**
 * 客户端面板的测试面。
 *
 * 这里不测渲染（仓库没有 DOM 环境），测三件会被结构漂移破坏、又真能回归的东西：
 * 1. factory 的测试出口还在——替代 scripts/check-panels.mjs 里的字符串计数；
 * 2. `apply` 在服务缺失时不抛：它抛错会把 web boot 判成 entry failed，桌面端起不来；
 * 3. 待保存队列的键规则：同键后写覆盖，不可覆盖的命令不落格。
 *
 * 宿主全程是假的：vm 里只有一个捕获 factory 的 window，React 是桩。
 */
const CLIENT = new URL('../../../client/client.js', import.meta.url)

test('factory 暴露测试出口', () => {
  const __internals = loadClient(CLIENT).__internals.mcp
  assert.ok(__internals, '缺少 __internals 测试出口')
  for (const name of ["pendingKey","usePending","TABS","GroupsPage","PackSettings","WorkspacePage","SettingsPanel","ServersBlock","RowsBoard","RowEditor","RowLine","PendingBar","listWorkspaceCwds"]) assert.ok(__internals[name], '测试出口缺少 ' + name)
})

test('apply 在服务缺失时只降级，不抛错', () => {
  const { apply } = loadClient(CLIENT)
  const ctx = {
    get() {
      throw new Error('service unavailable')
    },
    on() {
      return () => undefined
    },
    effect() {
      return undefined
    },
    slots: {
      inject(_name, callback) {
        callback()
        return () => undefined
      },
      register() {
        return () => undefined
      },
    },
  }
  assert.doesNotThrow(() => apply(ctx))
})

test('待保存键覆盖每一类可覆盖命令', () => {
  const { pendingKey } = loadClient(CLIENT).__internals.mcp
  assert.equal(typeof pendingKey, 'function')
  const CASES = [
    [{ op: 'packRow', packId: 'p1', rowKey: 'r1' }, 'packRow:p1:r1'],
    [{ op: 'packGroup', packId: 'p1', groupId: 'g1' }, 'packGroup:p1:g1'],
    // Windows 下 normalizeCwd 转小写：这条分支以前在沙箱里永远走不到。
    [{ op: 'bind', cwd: 'C:/w' }, 'bind:c:/w'],
    [{ op: 'assign', rowKey: 'r1' }, 'assign:r1'],
    [{ op: 'renamePack', packId: 'p1' }, 'renamePack:p1'],
    [{ op: 'renameGroup', groupId: 'g1' }, 'renameGroup:g1'],
    // 复制与新建同类：每条都是独立一次决定，没有可覆盖的目标。
    [{ op: 'duplicatePack', packId: 'p1' }, null],
  ]
  for (const [command, expected] of CASES) {
    assert.equal(pendingKey(command), expected)
    // bind 是唯一例外：客户端按归一化后的 cwd 算键（渲染处也按它查），服务端按原值
    // 算（归一化发生在落盘时）。其余 op 两边必须逐字相同，否则同一格改动不会被去重。
    if (command.op === 'bind') continue
    assert.equal(pendingKeyOf(command), expected, '服务端规则与客户端漂移了：' + String(command.op))
  }
  assert.equal(pendingKey({ op: 'unknown-op' }), null, '可覆盖之外的命令不落格')
})

test('待保存键在非 Windows 平台不转小写', () => {
  // 同一份用例跑两遍：win32 转小写、linux 不转。两边算出来的键必须与服务端一致，
  // 否则「这一行有没有未保存改动」在某个平台上永远为假。
  const { pendingKey } = loadClient(CLIENT, { platform: 'linux' }).__internals.mcp
  assert.equal(pendingKey({ op: 'bind', cwd: 'C:/w' }), 'bind:C:/w')
})

test('待保存队列：同键后写覆盖，键为 null 的命令各占一条', () => {
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.mcp
  const queue = createQueue(pendingKey)
  queue.push({ op: 'bind', cwd: 'C:/a' })
  queue.push({ op: 'bind', cwd: 'C:/a' })
  assert.equal(queue.count, 1, '同键必须覆盖，不是追加')
  queue.push({ op: 'createPack', packId: 'p1' })
  queue.push({ op: 'createPack', packId: 'p1' })
  assert.equal(queue.count, 3, '没有可覆盖目标的命令每条都独立')
  assert.equal(queue.keys().size, 1, '只有带键的条目进 keys')
  assert.equal(queue.commands().length, 3)
})

test('待保存队列：undo / discard / drop', () => {
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.mcp
  const queue = createQueue(pendingKey)
  queue.push([{ op: 'bind', cwd: 'C:/a' }, { op: 'createPack', packId: 'p1' }, { op: 'createPack', packId: 'p1' }])
  assert.equal(queue.count, 3)
  queue.undo()
  assert.equal(queue.count, 2)
  assert.equal(queue.drop((command) => command.packId === 'p1'), 1)
  assert.equal(queue.count, 1)
  assert.equal(queue.drop(() => true), 1)
  assert.equal(queue.count, 0)
  queue.push({ op: 'bind', cwd: 'C:/b' })
  queue.discard()
  assert.equal(queue.count, 0)
})

test('待保存队列：touch 换引用但不改内容，试算才会重跑', () => {
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.mcp
  const queue = createQueue(pendingKey)
  queue.push({ op: 'bind', cwd: 'C:/a' })
  const before = queue.entries
  const after = queue.touch()
  assert.notEqual(after, before, '引用必须换，否则 effect 不会重跑')
  assert.equal(queue.count, 1)
})

test('冻结排序：待保存期间沿用改动前的组名，未冻结时返回空表', () => {
  const { frozenGroupNames } = loadClient(CLIENT).__internals.mcp
  const base = { groups: { groups: [{ id: 'g1', name: 'alpha' }, { id: 'g2', name: 'beta' }] } }
  assert.equal(frozenGroupNames(base, false).size, 0, '未冻结时不提供回溯表')
  const map = frozenGroupNames(base, true)
  assert.equal(map.get('g1'), 'alpha')
  assert.equal(map.get('g2'), 'beta')
  assert.equal(frozenGroupNames(null, true).size, 0, '没有 base 也不能抛')
  assert.equal(frozenGroupNames({}, true).size, 0)
})

test('工作区清单按路径排序，与最近更新无关', async () => {
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.mcp
  const host = {
    remote: {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              { sessionId: 's1', cwd: 'D:/work/Zeta', updatedAt: 300 },
              { sessionId: 's2', cwd: 'C:/Users/Ann', updatedAt: 100 },
              { sessionId: 's3', cwd: 'D:/work/Alpha', updatedAt: 200 },
              // 同一目录的另一种写法：只留一条，取最近更新的那条。
              { sessionId: 's4', cwd: 'd:/work/alpha', updatedAt: 50 },
            ],
          },
        }),
      },
    },
  }
  const cwds = await listWorkspaceCwds(host)
  assert.equal(cwds.join(','), 'C:/Users/Ann,D:/work/Alpha,D:/work/Zeta')
})

test('工作区清单全量返回，不被 30 条截断', async () => {
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.mcp
  const items = []
  for (let index = 0; index < 31; index += 1) {
    items.push({ sessionId: 's' + index, cwd: 'C:/w/' + String(index).padStart(2, '0'), updatedAt: index })
  }
  const host = { remote: { session: { list: async () => ({ ok: true, value: { items } }) } } }
  const cwds = await listWorkspaceCwds(host)
  assert.equal(cwds.length, 31)
  assert.equal(cwds[0], 'C:/w/00', '最早用过的目录也保留，展示仍从路径最小开始')
  assert.equal(cwds[30], 'C:/w/30')
})

/** `workspaces` 服务的假快照源。删除工作区只删注册，会话还留着，所以两边的差集才是判据。 */
function workspaceSource(paths, phase = 'ready') {
  const snapshot = {
    items: paths.map((path, index) => ({ workspaceId: 'w' + index, path, title: path })),
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: phase === 'error' ? 'error' : phase === 'pending' ? 'loading' : 'idle',
    phase: phase === 'pending' ? 'pending' : 'ready',
    error: null,
  }
  return { getSnapshot: () => snapshot, subscribe: () => () => undefined }
}

test('已删除的工作区不再出现在清单里', async () => {
  // 上游删工作区只删注册：目录与 Session 都留着，会话 header 的 cwd 仍进 session.list。
  // 只看会话列表，工作区页就会一直列着已删的目录。
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.mcp
  const host = {
    remote: {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              { sessionId: 's1', cwd: 'C:\\Users\\Daniel', updatedAt: 300 },
              { sessionId: 's2', cwd: 'C:\\Users\\Daniel\\.dsh', updatedAt: 200 },
              { sessionId: 's3', cwd: 'D:/work/Alpha', updatedAt: 100 },
            ],
          },
        }),
      },
    },
    workspaces: { list: workspaceSource(['D:/work/Alpha']) },
  }
  assert.equal((await listWorkspaceCwds(host)).join(','), 'D:/work/Alpha')
})

test('取不到 workspaces 服务时按旧行为列全部目录，不清空整页', async () => {
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.mcp
  const items = [{ sessionId: 's1', cwd: 'D:/work/Alpha', updatedAt: 100 }]
  const host = { remote: { session: { list: async () => ({ ok: true, value: { items } }) } } }
  assert.equal((await listWorkspaceCwds(host)).join(','), 'D:/work/Alpha')
  // 服务在、但快照报错时同样降级：宁可多列，也不把绑定过的目录一次性抹掉。
  const broken = { ...host, workspaces: { list: workspaceSource(['D:/other'], 'error') } }
  assert.equal((await listWorkspaceCwds(broken)).join(','), 'D:/work/Alpha')
})

test('快照还没到时就等它到，不拿空快照把清单清空', async () => {
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.mcp
  const items = [
    { sessionId: 's1', cwd: 'C:/Users/Ann', updatedAt: 200 },
    { sessionId: 's2', cwd: 'D:/work/Alpha', updatedAt: 100 },
  ]
  let snapshot = workspaceSource([], 'pending').getSnapshot()
  const listeners = new Set()
  const source = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      // 模拟 follow 流随后吐 baseline。
      setTimeout(() => {
        snapshot = workspaceSource(['D:/work/Alpha']).getSnapshot()
        for (const one of listeners) one()
      }, 0)
      return () => listeners.delete(listener)
    },
  }
  const host = { remote: { session: { list: async () => ({ ok: true, value: { items } }) } }, workspaces: { list: source } }
  assert.equal((await listWorkspaceCwds(host)).join(','), 'D:/work/Alpha')
})


test('渲染面板组件（含 effect 回调）时不引用未声明的标识符', () => {
  // 切分或抽取源码时漏掉一个顶层声明，只有真正渲染才会暴露：`node --check` 不报，
  // check-panels 的产物一致性也不报（源码与产物一致地少一个变量）。mcp 迁移时
  // `requestSeq` 就是这么丢的，用户在设置页看到「面板渲染失败」才发现。
  const __internals = loadClient(CLIENT, { runEffects: true }).__internals.mcp
  const problems = []
  for (const [name, value] of Object.entries(__internals)) {
    if (typeof value !== 'function' || !/^[A-Z]/u.test(name)) continue
    try {
      value({})
    } catch (error) {
      // 只认「未声明的标识符」：缺 props 导致的 TypeError 不是这一类。
      // vm 里抛的 ReferenceError 与宿主的不是同一个构造器，按 name 判。
      if (error && error.name === 'ReferenceError') problems.push(name + ': ' + error.message)
    }
  }
  assert.deepEqual(problems, [])
})

test('分包页「跟随」的落点只走 enabled 链', () => {
  const { landingOf } = loadClient(CLIENT).__internals.mcp
  const empty = { rows: {}, groups: {} }
  // 任何 pack 都没表态时内置缺省为开；旧宿主声明的禁用位第五参不再参与求值。
  assert.equal(landingOf(empty, empty, 'server:x', null), true)
  assert.equal(landingOf(empty, empty, 'server:x', null, false), true)
  assert.equal(landingOf(empty, empty, 'server:x', null, true), true)
  const onByRow = { rows: { 'server:x': { enabled: true } }, groups: {} }
  assert.equal(landingOf(empty, onByRow, 'server:x', null), true)
  const offByGroup = { rows: {}, groups: { g1: false } }
  assert.equal(landingOf(empty, offByGroup, 'server:x', 'g1'), false)
  // 选中 pack 的行级记录压过它的组级记录；default 层的行、组依次兜底。
  const offByRow = { rows: { 'server:x': { enabled: false } }, groups: {} }
  assert.equal(landingOf(offByRow, onByRow, 'server:x', null), false)
  const onByPackGroup = { rows: {}, groups: { g1: true } }
  assert.equal(landingOf(onByPackGroup, offByGroup, 'server:x', 'g1'), true)
  const onByDefaultGroup = { rows: {}, groups: { g1: true } }
  assert.equal(landingOf(empty, onByDefaultGroup, 'server:x', 'g1'), true)
})

test('新行形状的纯函数：rowKey/来源/传输/加载方式与 RowPolicy 只有 enabled', () => {
  const mcp = loadClient(CLIENT).__internals.mcp
  const row = {
    rowKey: 'server:alpha',
    serverName: 'alpha',
    transport: 'streamable-http',
    source: 'settings',
    editable: true,
    removable: true,
    officialEnabled: true,
    toolLoading: 'on-demand',
    status: { state: 'ready' },
  }
  assert.equal(mcp.rowKeyOf(row), 'server:alpha')
  assert.equal(mcp.rowKeyOf({ serverName: 'alpha' }), 'server:alpha')
  assert.equal(mcp.rowNameOf({ rowKey: 'server:alpha' }), 'alpha')
  assert.equal(mcp.rowNameOf(row), 'alpha')
  assert.equal(mcp.rowTransportOf(row), 'streamable-http')
  assert.equal(mcp.rowTransportOf({ transport: 'stdio' }), 'stdio')
  assert.equal(mcp.rowTransportOf({ transport: 'unknown' }), 'unknown')
  assert.equal(mcp.rowTransportOf({}), 'unknown')
  assert.equal(mcp.rowSourceOf(row), '官方设置')
  assert.equal(mcp.rowSourceOf({ source: 'registered' }), '已注册')
  assert.equal(mcp.rowSourceOf({ source: 'retained' }), '保留')
  assert.equal(mcp.isOwned(row), true)
  assert.equal(mcp.isOwned({ source: 'registered', editable: false }), false)
  assert.equal(mcp.toolLoadingLabel('eager'), '常驻')
  assert.equal(mcp.toolLoadingLabel('on-demand'), '按需')
  assert.equal(mcp.toolLoadingLabel(null), '未知')
  // RowPolicy 只有 enabled：mode/tools/description 不再读出。
  assert.equal(mcp.entryField({ enabled: false, mode: 'eager', tools: ['read_*'], description: '旧' }, 'enabled'), false)
  assert.equal(mcp.entryField({ enabled: true, mode: 'eager', tools: ['read_*'], description: '旧' }, 'mode'), null)
  assert.equal(mcp.entryField({ enabled: true, tools: ['read_*'] }, 'tools'), null)
  assert.equal(mcp.entryField({ enabled: true, description: '旧' }, 'description'), null)
  assert.equal(mcp.entryField(null, 'enabled'), null)
  assert.deepEqual(mcp.defaultEntryOf({ defaultEntry: { enabled: false } }, null), { enabled: false })
  assert.deepEqual(
    mcp.defaultEntryOf({ rowKey: 'server:x', defaultEntry: null }, { rows: { 'server:x': { enabled: true } } }),
    { enabled: true },
  )
})

test('KEY=VALUE 文本解析与格式化稳健：缺等号给可读错误，不污染原型', () => {
  const { parseKeyValueText, formatKeyValueText, withRevision } = loadClient(CLIENT).__internals.mcp
  // vm 里创建的对象原型属于另一个 realm，转成普通 JSON 结构再比较。
  const plain = (value) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(parseKeyValueText('', '环境变量')), {})
  assert.deepEqual(plain(parseKeyValueText('  \n\r\n', '请求头')), {})
  assert.deepEqual(plain(parseKeyValueText('A=1\n\n B = two words ', '环境变量')), { A: '1', B: 'two words' })
  assert.deepEqual(plain(parseKeyValueText('TOKEN=a=b\r\nURL=https://x/y?z=1', '请求头')), { TOKEN: 'a=b', URL: 'https://x/y?z=1' })
  assert.deepEqual(plain(parseKeyValueText('EMPTY=', '环境变量')), { EMPTY: '' })
  assert.throws(() => parseKeyValueText('A=1\nBROKEN', '环境变量'), /环境变量第 2 行缺少「=」/)
  assert.throws(() => parseKeyValueText('=x', '请求头'), /请求头第 1 行缺少键名/)
  const proto = parseKeyValueText('__proto__=x', '环境变量')
  assert.equal(Object.getPrototypeOf(proto), Object.getPrototypeOf(parseKeyValueText('A=1', '环境变量')), '不能污染原型')
  assert.equal(Object.getOwnPropertyDescriptor(proto, '__proto__').value, 'x')
  assert.equal(formatKeyValueText({ A: '1', B: 'two words' }), 'A=1\nB=two words')
  assert.equal(formatKeyValueText(null), '')
  assert.equal(formatKeyValueText(['not', 'a', 'map']), '')
  assert.deepEqual(plain(withRevision({ op: 'patch' }, 4)), { op: 'patch', expectedRevision: 4 })
  assert.deepEqual(plain(withRevision({ op: 'patch' }, 0)), { op: 'patch', expectedRevision: 0 })
  assert.deepEqual(plain(withRevision({ op: 'patch' }, null)), { op: 'patch' })
  assert.deepEqual(plain(withRevision({ op: 'patch' }, undefined)), { op: 'patch' })
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function captureFetch() {
  const requests = []
  const fetch = (url, init) => {
    let body = null
    if (init && typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }
    requests.push({ url: String(url), body })
    return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, value: { revision: 2 } }) })
  }
  return { requests, fetch }
}

function rowFixture(extra) {
  return {
    rowKey: 'server:alpha',
    serverName: 'alpha',
    transport: 'stdio',
    definition: 'npx -y alpha',
    source: 'settings',
    configured: true,
    editable: true,
    removable: true,
    officialEnabled: true,
    toolLoading: 'on-demand',
    status: { state: 'ready' },
    config: { transport: 'stdio', command: 'npx', args: ['-y', 'alpha'], env: { TOKEN: 'abc' }, cwd: '/work' },
    groupId: null,
    open: true,
    rank: 'explicit-on',
    ...extra,
  }
}

function findButton(tree, label) {
  let found = null
  walk(tree, (node) => {
    if (found !== null) return
    if (node.type === 'button' && node.props.children === label && typeof node.props.onClick === 'function') found = node
  })
  return found
}

function findSwitch(tree) {
  let found = null
  walk(tree, (node) => {
    if (found !== null) return
    if (node.type === 'button' && node.props && 'aria-pressed' in node.props && typeof node.props.onClick === 'function') found = node
  })
  return found
}

function findDeleteConfirm(tree) {
  let found = null
  walk(tree, (node) => {
    if (found !== null) return
    if (
      node.props &&
      typeof node.props.onConfirm === 'function' &&
      typeof node.props.title === 'string' &&
      node.props.title.indexOf('删除') >= 0
    ) {
      found = node.props.onConfirm
    }
  })
  return found
}

function renderedText(tree) {
  const parts = []
  walk(tree, (node) => {
    const children = node.props ? node.props.children : undefined
    if (typeof children === 'string' || typeof children === 'number') parts.push(String(children))
    else if (Array.isArray(children)) {
      for (const child of children) if (typeof child === 'string' || typeof child === 'number') parts.push(String(child))
    }
  })
  return parts.join('\n')
}

function rawText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(rawText).join('\n')
  if (typeof node === 'object' && node.type === 'style') return ''
  if (typeof node === 'object' && node.props) return rawText(node.props.children)
  return ''
}

test('服务器编辑表单：保存发送 save 新契约并刷新 pending 预览', async () => {
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, { fetch: captured.fetch, initialStates: [true] }).mcp
  let reloads = 0
  let resets = 0
  let refreshes = 0
  let diagReloads = 0
  const tree = mcp.RowEditor({
    row: rowFixture(),
    revision: 7,
    reload: async () => {
      reloads += 1
    },
    pending: {
      resetPreview: () => {
        resets += 1
      },
      refresh: () => {
        refreshes += 1
      },
    },
    notify: () => {},
    rowDeps: () => () => false,
    reloadDiag: () => {
      diagReloads += 1
    },
  })
  const save = findButton(tree, '保存')
  assert.ok(save, '可编辑服务器应渲染保存按钮')
  save.props.onClick()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  assert.equal(captured.requests[0].url, '/api/mcp-pack/servers')
  assert.deepEqual(captured.requests[0].body, {
    op: 'save',
    name: 'alpha',
    def: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'alpha'],
      env: { TOKEN: 'abc' },
      cwd: '/work',
    },
    toolLoading: 'on-demand',
    expectedRevision: 7,
  })
  assert.equal(reloads, 1, '保存成功必须重读视图')
  assert.equal(resets, 1, '重读后重置试算预览')
  assert.equal(refreshes, 1, '重读后刷新试算预览')
  assert.equal(diagReloads, 1, '保存后重读运行期自检')
})

test('服务器编辑表单：toolLoading 选择参与保存，http 只发 url 与 headers', async () => {
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, { fetch: captured.fetch, initialStates: [true] }).mcp
  const row = rowFixture({
    transport: 'streamable-http',
    definition: 'https://x/mcp',
    toolLoading: 'eager',
    config: { transport: 'streamable-http', url: 'https://x/mcp', headers: { Authorization: 'Bearer t' } },
  })
  const tree = mcp.RowEditor({ row, revision: null, reload: async () => {} })
  assert.match(renderedText(tree), /常驻/)
  const save = findButton(tree, '保存')
  assert.ok(save)
  save.props.onClick()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  const body = captured.requests[0].body
  assert.equal(body.op, 'save')
  assert.equal(body.name, 'alpha')
  assert.equal(body.toolLoading, 'eager')
  assert.deepEqual(body.def, { transport: 'streamable-http', url: 'https://x/mcp', headers: { Authorization: 'Bearer t' } })
  assert.equal('expectedRevision' in body, false, 'revision 为 null 时不带 expectedRevision')
})

test('服务器官方全局开关即时 patch，不走待保存队列', async () => {
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, { fetch: captured.fetch, initialStates: [true] }).mcp
  let reloads = 0
  const tree = mcp.RowEditor({
    row: rowFixture({ officialEnabled: true }),
    revision: 3,
    reload: async () => {
      reloads += 1
    },
  })
  const toggle = findSwitch(tree)
  assert.ok(toggle, '可编辑行应渲染官方全局开关')
  toggle.props.onClick()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  assert.equal(captured.requests[0].url, '/api/mcp-pack/servers')
  assert.deepEqual(captured.requests[0].body, {
    op: 'patch',
    name: 'alpha',
    patch: { officialEnabled: false },
    expectedRevision: 3,
  })
  assert.equal(reloads, 1)
})

test('重启连接发送 restart，不带 expectedRevision', async () => {
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, { fetch: captured.fetch, initialStates: [true] }).mcp
  let reloads = 0
  const tree = mcp.RowEditor({
    row: rowFixture(),
    revision: 9,
    reload: async () => {
      reloads += 1
    },
  })
  const restart = findButton(tree, '重启连接')
  assert.ok(restart, '展开的服务器详情应有重启连接按钮')
  restart.props.onClick()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  assert.deepEqual(captured.requests[0].body, { op: 'restart', name: 'alpha' })
  assert.equal(reloads, 1)
})

test('服务器删除只在 removable 时出现，发送 remove 并丢弃该行的待保存命令', async () => {
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, { fetch: captured.fetch, initialStates: [true] }).mcp
  let reloads = 0
  let resets = 0
  let refreshes = 0
  let dropped = null
  const notices = []
  const tree = mcp.RowEditor({
    row: rowFixture({ removable: true }),
    revision: 4,
    reload: async () => {
      reloads += 1
    },
    pending: {
      drop: (predicate) => {
        dropped = predicate
        return 2
      },
      resetPreview: () => {
        resets += 1
      },
      refresh: () => {
        refreshes += 1
      },
    },
    notify: (text) => notices.push(text),
    rowDeps: (rowKey) => (command) =>
      (command.op === 'packRow' || command.op === 'assign') && command.rowKey === rowKey,
    reloadDiag: () => {},
  })
  const onConfirm = findDeleteConfirm(tree)
  assert.equal(typeof onConfirm, 'function', 'removable 行应渲染删除入口')
  onConfirm()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  assert.deepEqual(captured.requests[0].body, { op: 'remove', name: 'alpha', expectedRevision: 4 })
  assert.equal(dropped({ op: 'packRow', packId: 'default', rowKey: 'server:alpha', patch: { enabled: true } }), true)
  assert.equal(dropped({ op: 'assign', rowKey: 'server:alpha', groupId: 'g1' }), true)
  assert.equal(dropped({ op: 'packRow', packId: 'default', rowKey: 'server:beta', patch: { enabled: true } }), false)
  assert.equal(dropped({ op: 'bind', cwd: 'C:/w', packId: 'p1' }), false)
  assert.equal(notices.length, 1)
  assert.match(notices[0], /2 项未保存改动/)
  assert.equal(reloads, 1)
  assert.equal(resets, 1)
  assert.equal(refreshes, 1)

  // 继承层 / 不可移除条目：不渲染删除入口。
  const readonly = loadPanel(CLIENT, { fetch: captureFetch().fetch, initialStates: [true] }).mcp
  const noDelete = readonly.RowEditor({ row: rowFixture({ removable: false }), revision: 1 })
  assert.equal(findDeleteConfirm(noDelete), null)
  assert.equal(findButton(noDelete, '保存') !== null, true, 'removable=false 但 editable 的行仍可编辑保存')
})

test('删除进行中显示“删除中…”并禁用按钮；空闲时是可点的“删除”', () => {
  const findConfirm = (tree) => {
    let found = null
    walk(tree, (node) => {
      if (found === null && node.props && typeof node.props.onConfirm === 'function' && typeof node.props.title === 'string' && node.props.title.includes('删除')) found = node
    })
    return found
  }
  const removing = loadPanel(CLIENT, { initialStates: [false, null, true, true] }).mcp.RowEditor({
    row: rowFixture({ removable: true }),
    revision: 2,
    reload: async () => {},
  })
  const busyConfirm = findConfirm(removing)
  assert.ok(busyConfirm)
  assert.equal(busyConfirm.props.label, '删除中…')
  assert.equal(busyConfirm.props.disabled, true)
  assert.match(renderedText(removing), /删除中…/)

  const idle = loadPanel(CLIENT, { initialStates: [false, null, false, false] }).mcp.RowEditor({
    row: rowFixture({ removable: true }),
    revision: 2,
    reload: async () => {},
  })
  const idleConfirm = findConfirm(idle)
  assert.equal(idleConfirm.props.label, '删除')
  assert.equal(idleConfirm.props.disabled, false)
})

test('registered / retained 只读行：展示状态与未知 toolLoading，不渲染编辑控件', () => {
  for (const source of ['registered', 'retained']) {
    const mcp = loadPanel(CLIENT, { fetch: captureFetch().fetch, initialStates: [true] }).mcp
    const tree = mcp.RowEditor({
      row: rowFixture({
        source,
        configured: source === 'registered',
        editable: false,
        removable: false,
        officialEnabled: true,
        toolLoading: null,
        status: { state: 'failed' },
        config: null,
        definition: '',
      }),
      revision: null,
    })
    const controls = []
    walk(tree, (node) => {
      if (node.type === 'input' || node.type === 'textarea' || node.type === 'select') controls.push(node)
    })
    assert.deepEqual(controls, [], source + ' 不应渲染编辑输入控件')
    assert.equal(findButton(tree, '保存'), null, source + ' 不应渲染保存按钮')
    assert.equal(findSwitch(tree), null, source + ' 不应渲染可编辑的官方开关')
    assert.equal(findDeleteConfirm(tree), null, source + ' 不可删除')
    const text = renderedText(tree)
    assert.match(text, /failed/, source + ' 应展示官方状态 state')
    assert.match(text, /未知/, source + ' 的 toolLoading 为 null 时显示未知')
    assert.match(text, /只读/)
    assert.match(text, source === 'registered' ? /已注册/ : /保留/)
    assert.ok(!text.includes('常驻') && !text.includes('按需'), '只读行的空 toolLoading 不显示常驻/按需')
  }
})

test('新增服务器 ServersBlock：save 新契约、toolLoading 默认 on-demand、env/headers 可选', async () => {
  // stdio 带 env 与 cwd
  const captured = captureFetch()
  const mcp = loadPanel(CLIENT, {
    fetch: captured.fetch,
    initialStates: [true, 'new-one', 'stdio', 'npx', '-y server', 'TOKEN=abc\nMODE=fast', '/work', '', '', false, ''],
  }).mcp
  let reloads = 0
  let resets = 0
  let refreshes = 0
  let diagReloads = 0
  const tree = mcp.ServersBlock({
    data: { revision: 5 },
    reload: async () => {
      reloads += 1
    },
    pending: {
      resetPreview: () => {
        resets += 1
      },
      refresh: () => {
        refreshes += 1
      },
    },
    reloadDiag: () => {
      diagReloads += 1
    },
  })
  const save = findButton(tree, '保存')
  assert.ok(save)
  save.props.onClick()
  await tick()
  await tick()
  assert.equal(captured.requests.length, 1)
  assert.equal(captured.requests[0].url, '/api/mcp-pack/servers')
  assert.deepEqual(captured.requests[0].body, {
    op: 'save',
    name: 'new-one',
    def: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'server'],
      env: { TOKEN: 'abc', MODE: 'fast' },
      cwd: '/work',
    },
    toolLoading: 'on-demand',
    expectedRevision: 5,
  })
  assert.equal(reloads, 1)
  assert.equal(resets, 1)
  assert.equal(refreshes, 1)
  assert.equal(diagReloads, 1)

  // http 带 headers；env/headers 文本为空时解析成空对象
  const capturedHttp = captureFetch()
  const http = loadPanel(CLIENT, {
    fetch: capturedHttp.fetch,
    initialStates: [true, 'web', 'streamable-http', '', '', '', '', 'https://x/mcp', 'Authorization=Bearer t\nX-Trace=1', false, ''],
  }).mcp
  const httpTree = http.ServersBlock({ data: { revision: null }, reload: async () => {} })
  const httpSave = findButton(httpTree, '保存')
  assert.ok(httpSave)
  httpSave.props.onClick()
  await tick()
  await tick()
  assert.equal(capturedHttp.requests.length, 1)
  assert.deepEqual(capturedHttp.requests[0].body, {
    op: 'save',
    name: 'web',
    def: { transport: 'streamable-http', url: 'https://x/mcp', headers: { Authorization: 'Bearer t', 'X-Trace': '1' } },
    toolLoading: 'on-demand',
  })

  // 等号缺失时原地报错，不发请求
  const capturedBad = captureFetch()
  const bad = loadPanel(CLIENT, {
    fetch: capturedBad.fetch,
    initialStates: [true, 'bad-env', 'stdio', 'npx', '', 'BROKEN', '', '', '', false, ''],
  }).mcp
  const badTree = bad.ServersBlock({ data: { revision: 1 }, reload: async () => {} })
  findButton(badTree, '保存').props.onClick()
  await tick()
  assert.equal(capturedBad.requests.length, 0, '解析失败不应发送 save')
})

test('新增服务器未输入时的占位与提示说明直接填 key/token，保存自动转存凭据', () => {
  const placeholders = (tree) => {
    const out = []
    walk(tree, (node) => {
      if (typeof node?.props?.placeholder === 'string') out.push(node.props.placeholder)
    })
    return out
  }
  const http = loadPanel(CLIENT, { initialStates: [true, '', 'streamable-http'] }).mcp
  const httpTree = http.ServersBlock({ data: { revision: null }, reload: async () => {} })
  const httpPlaceholders = placeholders(httpTree)
  assert.ok(httpPlaceholders.some((text) => text.includes('?token=你的token（保存时自动转存为凭据）')), 'URL 占位应说明可直接填 token')
  assert.ok(httpPlaceholders.some((text) => text.includes('Authorization=Bearer 你的token（保存时自动转存为凭据）')), '请求头占位应说明可直接填 Bearer token')
  assert.ok(!httpPlaceholders.some((text) => text.includes('${credential:')), '占位应直接教用户填明文 key/token')
  const httpText = rawText(httpTree)
  assert.match(httpText, /直接填在 URL（query 或路径段）或请求头里即可/)
  assert.match(httpText, /敏感参数、敏感请求头或看起来像密钥的值写入官方凭据存储 \.credentials\.yaml 的 refs/)
  assert.match(httpText, /改写成 \$\{credential:自动生成的引用名\}/)
  assert.match(httpText, /普通请求头（如 X-Trace）保持明文/)
  assert.match(httpText, /不用手工编辑凭据文件/)
  assert.match(httpText, /\?token=abc123、Authorization=Bearer sk-xxx/)

  const stdio = loadPanel(CLIENT, { initialStates: [true, '', 'stdio'] }).mcp
  const stdioTree = stdio.ServersBlock({ data: { revision: null }, reload: async () => {} })
  assert.ok(placeholders(stdioTree).some((text) => text.includes('API_KEY=sk-你的key（保存时自动转存为凭据）')), '环境变量占位应说明可直接填 key')
  const stdioText = rawText(stdioTree)
  assert.match(stdioText, /直接填在环境变量或参数里即可（如 API_KEY=sk-xxx、--token sk-xxx）/)
  assert.match(stdioText, /敏感名称（如 API_KEY、--token）或看起来像密钥的值写入官方凭据存储 \.credentials\.yaml 的 refs/)
  assert.match(stdioText, /MODE=fast 这类普通值保持明文/)
  assert.match(stdioText, /不用手工编辑凭据文件/)

  const { credentialNotice } = loadClient(CLIENT).__internals.mcp
  const notice = credentialNotice([
    { ref: 'MCP_DEMO_URL_TOKEN', action: 'added' },
    { ref: 'MCP_DEMO_HEADER_AUTHORIZATION', action: 'added' },
    { ref: 'MCP_DEMO_URL_APIKEY', action: 'updated' },
    { ref: 'MCP_DEMO_URL_MODE', action: 'reused' },
  ])
  assert.match(notice, /已写入官方凭据存储（\.credentials\.yaml 的 refs）：MCP_DEMO_URL_TOKEN、MCP_DEMO_HEADER_AUTHORIZATION/)
  assert.match(notice, /已更新凭据：MCP_DEMO_URL_APIKEY/)
  assert.match(notice, /复用已有同值凭据：MCP_DEMO_URL_MODE/)
  assert.match(notice, /不用手工编辑凭据文件/)
  assert.equal(credentialNotice([]), '')
  assert.equal(credentialNotice(undefined), '')
})

test('设置页：官方不可用时只渲染不可用原因，不渲染服务器/开关编辑', () => {
  const mcp = loadPanel(CLIENT).mcp
  const data = {
    availability: { ok: false, reason: '官方 mcp-manager 未安装', manager: false, settings: true, namespace: null },
    rows: [rowFixture()],
    packs: [],
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    warnings: [],
    stale: [],
    ui: { showChip: true, defaultTab: 'groups' },
    complete: false,
    diff: [],
    revision: null,
  }
  const tree = loadPanel(CLIENT, { initialStates: [{ loading: false, data }, null] }).mcp.SettingsPanel({ host: {} })
  const text = rawText(tree)
  assert.match(text, /官方 mcp-manager 未安装/)
  assert.match(text, /需要官方 MCP manager/)
  assert.ok(!text.includes('打开设置时默认显示'), '不可用时不渲染 tabs/开关编辑')
  assert.ok(!text.includes('新增服务器'), '不可用时不渲染新增服务器表单')
  assert.ok(!text.includes('官方 MCP 服务器'), '不可用时不渲染服务器清单')
  assert.ok(!text.includes('包内开关'), '不可用时不渲染分包开关')
  assert.ok(!text.includes('在输入框右侧显示入口'), '不可用时不渲染 UI 开关')
})

test('设置页：清单不完整提示改为官方 manager 文案，自检只展示原始快照', () => {
  const data = {
    availability: { ok: true, reason: null, manager: true, settings: true, namespace: 'mcp-manager' },
    complete: false,
    warnings: [],
    stale: [],
    rows: [],
    packs: [{ id: 'default', name: '默认', groups: {}, rows: {}, builtin: true }],
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    ui: { showChip: true, defaultTab: 'servers' },
    diff: [],
    revision: 3,
  }
  const tree = loadPanel(CLIENT, {
    initialStates: [{ loading: false, data }, null, 'servers', { ok: true, detail: '新 diag 形状' }, false],
  }).mcp.SettingsPanel({ host: {} })
  const text = rawText(tree)
  assert.match(text, /官方 MCP manager 清单不完整或不可用/)
  assert.ok(!text.includes('行扫描不完整'), '旧「行扫描不完整」文案不应回潮')
  assert.match(text, /运行期自检（已采集）/)
  assert.ok(!text.includes('适配器、闸门、连接池'), '自检标题不再引用旧适配器/闸门/连接池')
  assert.ok(!text.includes('个托管 server 没连上'), '不再渲染旧 MountErrorsNotice')
  assert.match(text, /加载方式（常驻\/按需）是官方每台服务器配置里的 toolLoading/)
  assert.ok(!text.includes('工具规则'), '设置页文案不再提工具规则')
})
