import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pendingKeyOf } from '../../../lib/core/pendingKeys.js'
import { loadClient } from '../../../../../scripts/test-helpers/panel.mjs'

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
  const __internals = loadClient(CLIENT).__internals.model
  assert.ok(__internals, '缺少 __internals 测试出口')
  for (const name of ["pendingKey","usePending","TABS","PackRoster","WorkspaceBoard","ChipModal","currentWorkspaceCwd","listWorkspaceCwds"]) assert.ok(__internals[name], '测试出口缺少 ' + name)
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

/** 名册的形状：`data.state.packs.packs`，见 `packsOf`。 */
function rosterOf(packs) {
  return { state: { packs: { packs } } }
}

/**
 * 顺序断言。
 *
 * 不能用 `deepEqual`：`packListOf` 跑在 vm 沙箱里，数组原型与宿主不是同一个，
 * 结构相同也会被判成不等。拼成字符串比。
 */
function orderOf(entries, key) {
  return entries.map((entry) => entry[key]).join(',')
}

test('pack 名册按名字排，default 恒置顶', () => {
  const { packListOf } = loadClient(CLIENT).__internals.model
  // id 与名字故意反序：按 id 排会得到 p1/p2/p3，按名字排才是 alpha/mid/zeta。
  const data = rosterOf({
    default: { name: '默认' },
    p1: { name: 'zeta' },
    p2: { name: 'alpha' },
    p3: { name: 'mid' },
  })
  assert.equal(orderOf(packListOf(data), 'name'), '默认,alpha,mid,zeta')
})

test('pack 重名时按 id 兜底，顺序仍是全序', () => {
  const { packListOf } = loadClient(CLIENT).__internals.model
  const data = rosterOf({ default: { name: '默认' }, p2: { name: '同名' }, p1: { name: '同名' } })
  assert.equal(orderOf(packListOf(data), 'id'), 'default,p1,p2')
})

test('待保存期间沿用改动前的 id 序，改名不跳位', () => {
  const { packListOf } = loadClient(CLIENT).__internals.model
  const before = rosterOf({ default: { name: '默认' }, p1: { name: 'alpha' }, p2: { name: 'zeta' } })
  // 把 alpha 改名成 zzz：按名字排它会跳到末尾，冻结序必须把它留在原位。
  const after = rosterOf({ default: { name: '默认' }, p1: { name: 'zzz' }, p2: { name: 'zeta' } })
  const frozenOrder = packListOf(before).map((entry) => entry.id)
  assert.equal(orderOf(packListOf(after, frozenOrder), 'id'), 'default,p1,p2')
  // 不冻结时按新名字排：p2 的 zeta 在 p1 的 zzz 之前。
  assert.equal(orderOf(packListOf(after), 'id'), 'default,p2,p1')
})

test('待保存键覆盖每一类可覆盖命令', () => {
  const { pendingKey } = loadClient(CLIENT).__internals.model
  assert.equal(typeof pendingKey, 'function')
  const CASES = [
    [{ op: 'packSession', packId: 'p1' }, 'packSession:p1'],
    [{ op: 'packTier', packId: 'p1', tierId: 'fast' }, 'packTier:p1:fast'],
    [{ op: 'putPack', packId: 'p1' }, 'pack:p1'],
    [{ op: 'renamePack', packId: 'p1' }, 'renamePack:p1'],
    // Windows 下 normalizeCwd 转小写：这条分支以前在沙箱里永远走不到。
    [{ op: 'bind', cwd: 'C:/w' }, 'bind:c:/w'],
    // ADR-0006 记的差异：提示词补丁每条只带自己那几个键，按单键去重会丢键。
    [{ op: 'putPrompts' }, null],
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
  const { pendingKey } = loadClient(CLIENT, { platform: 'linux' }).__internals.model
  assert.equal(pendingKey({ op: 'bind', cwd: 'C:/w' }), 'bind:C:/w')
})

test('待保存队列：同键后写覆盖，键为 null 的命令各占一条', () => {
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.model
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
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.model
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
  const { createQueue, pendingKey } = loadClient(CLIENT).__internals.model
  const queue = createQueue(pendingKey)
  queue.push({ op: 'bind', cwd: 'C:/a' })
  const before = queue.entries
  const after = queue.touch()
  assert.notEqual(after, before, '引用必须换，否则 effect 不会重跑')
  assert.equal(queue.count, 1)
})

test('冻结排序：改动前的 id 序变成 rank 表，未冻结时为空', () => {
  const { frozenRank } = loadClient(CLIENT).__internals.model
  const rank = frozenRank(['b', 'a'])
  assert.equal(rank.get('b'), 0)
  assert.equal(rank.get('a'), 1)
  assert.equal(rank.size, 2)
  assert.equal(frozenRank(undefined).size, 0, '没有冻结序时不产生 rank')
  assert.equal(frozenRank([]).size, 0)
})

test('当前会话目录按会话解析，找不到时退回最近更新的根会话', async () => {
  const { currentWorkspaceCwd } = loadClient(CLIENT).__internals.model
  const host = {
    remote: {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              { sessionId: 's1', cwd: 'D:/work/Zeta', updatedAt: 100 },
              { sessionId: 's2', cwd: 'C:/Users/Ann', updatedAt: 400 },
              { sessionId: 's3', cwd: 'D:/work/Alpha', updatedAt: 200 },
            ],
          },
        }),
      },
    },
  }
  // 当前目录按 sessionId 取：既不读清单第一项，也不跟着最近更新走。
  assert.equal(await currentWorkspaceCwd(host, 's1'), 'D:/work/Zeta')
  // 会话不在清单里时才退回最近更新的根会话。
  assert.equal(await currentWorkspaceCwd(host, 'missing'), 'C:/Users/Ann')
})

test('model 工作区页只列工作区清单，当前会话目录仍照实解析', async () => {
  // 删工作区只删注册，Session 与它的 cwd 都还在；清单要按注册表过滤。
  // currentCwd 不过滤：当前会话确实在那个目录里，用户可能正想把它绑回去。
  const { currentWorkspaceCwd, listWorkspaceCwds } = loadClient(CLIENT).__internals.model
  const host = {
    remote: {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              { sessionId: 's1', cwd: 'C:\\Users\\Daniel', updatedAt: 300 },
              { sessionId: 's2', cwd: 'D:/work/Alpha', updatedAt: 100 },
            ],
          },
        }),
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({
          items: [{ workspaceId: 'w1', path: 'D:/work/Alpha', title: 'Alpha' }],
          archivedSessionIds: [],
          pinnedSessionIds: [],
          state: 'idle',
          phase: 'ready',
          error: null,
        }),
        subscribe: () => () => undefined,
      },
    },
  }
  assert.equal((await listWorkspaceCwds(host)).join(','), 'D:/work/Alpha')
  assert.equal(await currentWorkspaceCwd(host, 's1'), 'C:\\Users\\Daniel')
})

test('model 工作区清单全量返回，不被 30 条截断', async () => {
  const { listWorkspaceCwds } = loadClient(CLIENT).__internals.model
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


test('渲染面板组件（含 effect 回调）时不引用未声明的标识符', () => {
  // 切分或抽取源码时漏掉一个顶层声明，只有真正渲染才会暴露：`node --check` 不报，
  // check-panels 的产物一致性也不报（源码与产物一致地少一个变量）。mcp 迁移时
  // `requestSeq` 就是这么丢的，用户在设置页看到「面板渲染失败」才发现。
  const __internals = loadClient(CLIENT, { runEffects: true }).__internals.model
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

/** 目录快照：与 `useCatalog` 的 store 同形。 */
function catalogOf(phase, groups) {
  return { phase: phase, groups: groups || [], error: null }
}

const ONE_MODEL = catalogOf('ready', [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }])

test('目录没就绪时不算「不在目录」', () => {
  const { catalogSettled, missingRoutesOf } = loadClient(CLIENT).__internals.model
  assert.equal(catalogSettled(ONE_MODEL), true)
  for (const phase of ['idle', 'loading', 'error', 'unavailable']) {
    assert.equal(catalogSettled(catalogOf(phase, [])), false, phase + ' 不该被当成已就绪')
  }
  assert.equal(catalogSettled(undefined), false)
  // 目录缺席时 groups 为空，但这不是「每条路由都坏了」。
  const data = rosterOf({ default: { name: '默认', session: { provider: 'p', model: 'gone' } } })
  assert.equal(missingRoutesOf(data, catalogOf('error', [])).length, 0)
  assert.equal(missingRoutesOf(data, undefined).length, 0)
})

test('就绪目录下，会话路由与备选里的 miss 全部列出', () => {
  const { missingRoutesOf } = loadClient(CLIENT).__internals.model
  const data = rosterOf({
    default: { name: '默认' },
    p1: {
      name: '前端',
      session: { provider: 'p', model: 'gone' },
      tiers: {
        // 首选可用、备选不可用：只有备选该被列出。
        tier1: { name: 'Scout', primary: { provider: 'p', model: 'm' }, fallbacks: [{ provider: 'p', model: 'gone2' }] },
      },
    },
  })
  const found = missingRoutesOf(data, ONE_MODEL)
  // 用字符串比：vm 沙箱里的数组原型与宿主不是同一个，deepEqual 会误判。
  assert.equal(
    found.map((item) => item.packId + '|' + item.where + '|' + item.route).join(','),
    'p1|会话路由|p/gone,p1|tier1 Scout · 备选 1|p/gone2',
  )
  assert.equal(found[0].packName, '前端')
})

test('空路由不列为不可用', () => {
  const { missingRoutesOf } = loadClient(CLIENT).__internals.model
  const data = rosterOf({
    default: {
      name: '默认',
      session: { provider: '', model: '' },
      tiers: { tier1: { name: 'Scout', primary: { provider: '', model: '' } } },
    },
  })
  assert.equal(missingRoutesOf(data, ONE_MODEL).length, 0)
})

test('provider 目录没读到时不判 miss，其余 provider 照判', () => {
  const { providerUnsettled, missingRoutesOf } = loadClient(CLIENT).__internals.model
  // 宿主把读失败的 provider 从 groups 里摘掉、单独列进 failures。
  const catalog = {
    phase: 'ready',
    groups: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }],
    error: null,
    failures: [{ id: 'q', name: 'Q', message: 'boom' }],
  }
  assert.equal(providerUnsettled(catalog, 'q'), true)
  assert.equal(providerUnsettled(catalog, 'p'), false)
  const data = rosterOf({
    default: { name: '默认', session: { provider: 'q', model: 'anything' } },
    p1: { name: '前端', session: { provider: 'p', model: 'gone' } },
  })
  const found = missingRoutesOf(data, catalog)
  // q 下的路由是「未知」，p 下确实查不到的那条照常列出。
  assert.equal(found.map((item) => item.packId + '|' + item.route).join(','), 'p1|p/gone')
})
