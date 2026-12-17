import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const PANEL = new URL('../../../client/domains/mcp/panel.js', import.meta.url)
const PROTOCOL = new URL('../../../client/domains/mcp/protocol.js', import.meta.url)

test('factory 暴露测试出口', () => {
  const __internals = loadClient(CLIENT).__internals.mcp
  assert.ok(__internals, '缺少 __internals 测试出口')
  for (const name of ["pendingKey","usePending","TABS","GroupsPage","PackSettings","WorkspacePage","SettingsPanel","RowsBoard","RowEditor","RowLine","PendingBar","listWorkspaceCwds"]) assert.ok(__internals[name], '测试出口缺少 ' + name)
  for (const name of ["ServerForm","ServersBlock","credentialNotice","isOwned","parseKeyValueText","formatKeyValueText","withRevision"]) assert.equal(__internals[name], undefined, '服务器写面出口应删除：' + name)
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

const READONLY_GUIDE = /插件 → 连接器 → 自定义 MCP 服务器/u

function rowFixture(extra) {
  return {
    rowKey: 'server:alpha',
    serverName: 'alpha',
    transport: 'stdio',
    definition: 'npx -y alpha',
    source: 'settings',
    configured: true,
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

/** 渲染树里的写控件：原生输入/文本框/下拉/按钮，以及共享写组件。 */
function writeControlsOf(tree) {
  const found = []
  walk(tree, (node) => {
    if (node.type === 'input' || node.type === 'textarea' || node.type === 'select' || node.type === 'button') {
      found.push('tag:' + String(node.type))
      return
    }
    if (typeof node.type === 'function' && ['Switch', 'TriState', 'Button', 'ConfirmButton'].includes(node.type.name)) {
      found.push('component:' + node.type.name)
    }
  })
  return found
}

test('RowEditor 只读展示：名称、状态、加载方式、transport、definition、source，且没有任何写控件', () => {
  const mcp = loadPanel(CLIENT, { initialStates: [true] }).mcp
  const opened = mcp.RowEditor({
    row: rowFixture({
      transport: 'streamable-http',
      definition: 'https://example.test/mcp',
      source: 'registered',
      officialEnabled: true,
      status: { state: 'ready' },
      toolLoading: 'on-demand',
    }),
  })
  const text = renderedText(opened)
  assert.match(text, /alpha/)
  assert.match(text, /streamable-http/)
  assert.match(text, /已注册/)
  assert.match(text, /https:\/\/example\.test\/mcp/)
  assert.match(text, /状态：ready/)
  assert.match(text, /加载：按需/)
  assert.match(text, /（只读）/)
  assert.deepEqual(writeControlsOf({ type: 'input', props: {} }), ['tag:input'], '写控件探针必须真能抓到输入框')
  assert.deepEqual(writeControlsOf(opened), [], '只读行不能有输入框、开关或保存/删除/重启按钮')
  assert.equal(findButton(opened, '保存'), null)
  assert.equal(findButton(opened, '删除'), null)
  assert.equal(findButton(opened, '重启连接'), null)
  assert.equal(findSwitch(opened), null)
  assert.equal(findDeleteConfirm(opened), null)

  // 行头右侧的状态与加载方式是完整信息：不能被左侧的长定义挤掉，也不能用省略号折叠。
  const statusStyles = []
  walk(opened, (node) => {
    const style = node.props ? node.props.style : undefined
    const children = node.props ? node.props.children : undefined
    if (typeof children === 'string' && children.startsWith('状态：') && style !== undefined) statusStyles.push(style)
  })
  assert.equal(statusStyles.length, 1, '应找到行头右侧的状态文本')
  assert.equal(statusStyles[0].flex, '0 0 auto', '右侧状态文本不可被压缩')
  assert.equal(statusStyles[0].whiteSpace, 'nowrap')
  assert.notEqual(statusStyles[0].overflow, 'hidden', '状态文本不能被裁切')
  assert.notEqual(statusStyles[0].textOverflow, 'ellipsis', '状态文本不能用省略号折叠')

  // 折叠态：行头仍给出名称、状态、加载方式与定义摘要。
  const folded = loadPanel(CLIENT, { initialStates: [false] }).mcp.RowEditor({
    row: rowFixture({ source: 'settings', transport: 'stdio', definition: 'npx -y alpha' }),
  })
  const foldedText = renderedText(folded)
  assert.match(foldedText, /alpha/)
  assert.match(foldedText, /stdio/)
  assert.match(foldedText, /官方设置/)
  assert.match(foldedText, /npx -y alpha/)
  assert.match(foldedText, /状态：ready/)
  assert.match(foldedText, /加载：按需/)
  assert.deepEqual(writeControlsOf(folded), [])
})

test('停用行（officialEnabled=false、status=null）显示官方已停用且不崩，行级信息仍只读展示', () => {
  for (const source of ['registered', 'settings']) {
    const mcp = loadPanel(CLIENT, { initialStates: [true] }).mcp
    let tree = null
    assert.doesNotThrow(() => {
      tree = mcp.RowEditor({
        row: rowFixture({
          source,
          officialEnabled: false,
          status: null,
          toolLoading: 'on-demand',
          definition: 'npx -y alpha',
          config: { transport: 'stdio', command: 'npx', args: ['-y', 'alpha'], env: {}, cwd: '' },
        }),
      })
    })
    const text = renderedText(tree)
    assert.match(text, /官方已停用/)
    assert.match(text, /加载：按需/)
    assert.match(text, /npx -y alpha/)
    assert.match(text, source === 'registered' ? /已注册/ : /官方设置/)
    assert.ok(!text.includes('undefined'), 'status=null 不能把 undefined 漏到界面上')
    assert.ok(!text.includes('null'), 'status=null 不能把 null 漏到界面上')
    assert.deepEqual(writeControlsOf(tree), [], '停用行也只能只读展示')
  }
})

test('retained 行只读：来源「保留」、toolLoading 为 null 显示未知，不渲染写控件', () => {
  const mcp = loadPanel(CLIENT, { initialStates: [true] }).mcp
  const tree = mcp.RowEditor({
    row: rowFixture({ source: 'retained', officialEnabled: true, status: null, toolLoading: null, definition: '', config: null }),
  })
  const text = renderedText(tree)
  assert.match(text, /保留/)
  assert.match(text, /只读/)
  assert.match(text, /状态：未知/)
  assert.match(text, /加载：未知/)
  assert.match(text, /（无摘要）/)
  assert.deepEqual(writeControlsOf(tree), [])
})

test('RowsBoard 只读清单：显示官方页指引与全部行（含停用行），没有任何写控件', () => {
  const mcp = loadPanel(CLIENT).mcp
  const rows = [
    rowFixture(),
    rowFixture({
      rowKey: 'server:beta',
      serverName: 'beta',
      source: 'registered',
      officialEnabled: false,
      status: null,
      toolLoading: 'eager',
      definition: 'beta-cmd --serve',
    }),
  ]
  const tree = mcp.RowsBoard({ data: { rows } })
  const text = renderedText(tree)
  assert.match(text, /2 台/)
  assert.match(text, /官方 MCP 服务器/)
  assert.match(text, /只读/)
  assert.match(text, READONLY_GUIDE)
  assert.match(text, /新增、编辑、删除、测试连接与停用/)
  assert.match(text, /alpha/)
  assert.match(text, /beta/)
  assert.match(text, /官方已停用/)
  assert.match(text, /加载：常驻/)
  assert.deepEqual(writeControlsOf(tree), [], '只读清单不能出现新增/保存/删除/重启/官方开关控件')

  const empty = mcp.RowsBoard({ data: { rows: [] } })
  const emptyText = renderedText(empty)
  assert.match(emptyText, /官方 mcp-manager 里还没有服务器/)
  assert.match(emptyText, READONLY_GUIDE, '空清单也保留去官方页的指引')
  assert.deepEqual(writeControlsOf(empty), [])
})

test('源码只读约束：无服务器表单与写命令；保留行级 TriState 和去官方页的指引', () => {
  const panel = readFileSync(PANEL, 'utf8')
  const protocol = readFileSync(PROTOCOL, 'utf8')
  const prelude = readFileSync(new URL('../../../client/domains/mcp/prelude.js', import.meta.url), 'utf8')
  const client = readFileSync(CLIENT, 'utf8')
  for (const source of [panel, protocol]) {
    assert.ok(!source.includes('/api/mcp-pack/servers'), '源码仍引用已删除的服务器路由')
    assert.ok(!/\bapi\s*\.\s*servers\b/u.test(source), '源码仍有 api.servers 调用')
    assert.ok(!/\bop:\s*'(save|patch|remove|restart)'/u.test(source), '源码仍有服务器定义写命令')
  }
  assert.ok(!protocol.includes('servers:'), '协议层 PATHS/api 不应再有 servers')
  assert.ok(!panel.includes('ServerForm'), 'ServerForm 应删除')
  assert.ok(!panel.includes('ServersBlock'), 'ServersBlock 新增服务器表单应删除')
  assert.ok(!panel.includes('新增服务器'), '新增服务器表单应删除')
  assert.ok(!panel.includes('重启连接'), '重启连接按钮应删除')
  assert.ok(!panel.includes('官方全局开关'), '官方全局开关写控件应删除')
  assert.ok(!panel.includes('parseKeyValueText') && !protocol.includes('parseKeyValueText'))
  assert.ok(!panel.includes('formatKeyValueText') && !protocol.includes('formatKeyValueText'))
  assert.ok(!protocol.includes('withRevision') && !panel.includes('withRevision'))
  assert.ok(!protocol.includes('isOwned') && !panel.includes('isOwned'))
  assert.ok(!prelude.includes('toolInput') && !prelude.includes('multiInput'), '只被写表单使用的样式键应删除')
  assert.ok(!client.includes('/api/mcp-pack/servers'), '产物不应含已删除的服务器路由')
  assert.ok(!client.includes('api.servers'), '产物不应含 api.servers')

  const rowLineStart = panel.indexOf('function RowLine(props)')
  const rowLineEnd = panel.indexOf('function PackSettings(props)', rowLineStart)
  assert.ok(rowLineStart >= 0 && rowLineEnd > rowLineStart, 'RowLine 应仍在 PackSettings 之前')
  const rowLine = panel.slice(rowLineStart, rowLineEnd)
  assert.ok(rowLine.includes('h(TriState, {'), '行级 TriState 必须保留')
  assert.ok(rowLine.includes("op: 'packRow'"), '行级三态仍应发 packRow 命令')
  assert.match(panel, /插件 → 连接器 → 自定义 MCP 服务器/u, '必须保留去官方页的指引')
  assert.match(panel, /官方已停用/u)
})

test('设置页：官方不可用时只渲染不可用原因，不渲染服务器清单与开关编辑', () => {
  const data = {
    availability: { ok: false, reason: '官方 mcp-manager 未安装', manager: false },
    rows: [rowFixture()],
    packs: [],
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    warnings: [],
    stale: [],
    ui: { showChip: true, defaultTab: 'groups' },
    complete: false,
    diff: [],
  }
  const tree = loadPanel(CLIENT, { initialStates: [{ loading: false, data }, null] }).mcp.SettingsPanel({ host: {} })
  const text = rawText(tree)
  assert.match(text, /官方 mcp-manager 未安装/)
  assert.match(text, /需要官方 MCP manager/)
  assert.ok(!text.includes('打开设置时默认显示'), '不可用时不渲染 tabs/开关编辑')
  assert.ok(!text.includes('官方 MCP 服务器'), '不可用时不渲染服务器清单')
  assert.ok(!text.includes('插件 → 连接器'), '不可用时不渲染去官方页的指引')
  assert.ok(!text.includes('包内开关'), '不可用时不渲染分包开关')
  assert.ok(!text.includes('在输入框右侧显示入口'), '不可用时不渲染 UI 开关')
})

test('设置页：清单不完整提示保留，自检展示新 diag 快照', () => {
  const data = {
    availability: { ok: true, reason: null, manager: true },
    complete: false,
    warnings: [],
    stale: [],
    rows: [],
    packs: [{ id: 'default', name: '默认', groups: {}, rows: {}, builtin: true }],
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    ui: { showChip: true, defaultTab: 'servers' },
    diff: [],
  }
  const diag = { agents: [], availability: { ok: true, reason: null, manager: true }, rows: 0, lastApplied: [] }
  const tree = loadPanel(CLIENT, {
    initialStates: [{ loading: false, data }, null, 'servers', diag, false],
  }).mcp.SettingsPanel({ host: {} })
  const text = rawText(tree)
  assert.match(text, /官方 MCP manager 清单不完整或不可用/)
  assert.ok(!text.includes('行扫描不完整'), '旧「行扫描不完整」文案不应回潮')
  assert.match(text, /运行期自检（已采集）/)
  assert.match(text, /"lastApplied"/, '自检展示服务端返回的新 diag 形状')
  assert.ok(!text.includes('timings'), 'diag 不再含 timings')
  assert.ok(!text.includes('适配器、闸门、连接池'), '自检标题不再引用旧适配器/闸门/连接池')
  assert.ok(!text.includes('个托管 server 没连上'), '不再渲染旧 MountErrorsNotice')
  assert.match(text, /加载方式（常驻\/按需）是官方每台服务器配置里的 toolLoading/)
  assert.ok(!text.includes('工具规则'), '设置页文案不再提工具规则')
})

test('设置页 MCP 页：只读服务器清单与官方页指引，无服务器写控件', () => {
  const data = {
    availability: { ok: true, reason: null, manager: true },
    complete: true,
    warnings: [],
    stale: [],
    rows: [
      rowFixture({ source: 'registered' }),
      rowFixture({
        rowKey: 'server:beta',
        serverName: 'beta',
        source: 'registered',
        officialEnabled: false,
        status: null,
        toolLoading: 'on-demand',
        definition: 'beta-cmd',
      }),
    ],
    packs: [{ id: 'default', name: '默认', groups: {}, rows: {}, builtin: true }],
    groups: { groups: [], assignments: {} },
    bindings: { bindings: {} },
    ui: { showChip: true, defaultTab: 'servers' },
    diff: [],
  }
  const diag = { agents: [], availability: { ok: true, reason: null, manager: true }, rows: 2, lastApplied: [] }
  const tree = loadPanel(CLIENT, {
    initialStates: [{ loading: false, data }, null, 'servers', diag, false],
  }).mcp.SettingsPanel({ host: {} })
  const text = renderedText(tree)
  assert.match(text, /官方 MCP 服务器/)
  assert.match(text, READONLY_GUIDE)
  assert.match(text, /官方已停用/)
  assert.match(text, /只读/)
  assert.match(text, /alpha/)
  assert.match(text, /beta/)
})
