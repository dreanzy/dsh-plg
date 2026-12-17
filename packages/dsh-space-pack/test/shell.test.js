import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadClient, walk } from '../../../scripts/test-helpers/panel.mjs'

/**
 * 外壳（`shell.js`）的装配面。
 *
 * 只测一件会被结构漂移破坏、又真能回归的事：`apply` 要在**四域共用的那个 ctx** 上挂
 * `__spacePack.refreshChip`。
 *
 * 三域设置页各有一个「在输入框右侧显示入口」开关（`ui.showChip`，model 没有），而
 * chip 合并成一个。各域是独立 IIFE，共享层传不过去，`ctx` 是唯一的通道。这条通道
 * 消失时用户看到的是「关了开关 chip 还在」或「开着也看不见」，两边都不会报错。
 */
const CLIENT = new URL('../client/client.js', import.meta.url)

/**
 * 假 ctx。
 *
 * `get` 返回 `undefined` 而不是抛错：四域面板都声明了 `inject`，拿不到服务时走各自的
 * 降级路径——这里要测的是外壳在降级之后仍然把通道挂上。
 */
function fakeCtx() {
  const warnings = []
  const registrations = []
  return {
    warnings,
    registrations,
    get: () => undefined,
    on: () => () => undefined,
    effect: () => undefined,
    inject: (_names, callback) => {
      callback()
      return () => undefined
    },
    slots: {
      inject: (_name, callback) => {
        callback()
        return () => undefined
      },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => undefined
      },
    },
  }
}

test('apply 在共用的 ctx 上挂 refreshChip', () => {
  const { apply } = loadClient(CLIENT)
  const ctx = fakeCtx()
  assert.doesNotThrow(() => apply(ctx))
  assert.equal(
    typeof ctx.__spacePack?.refreshChip,
    'function',
    '缺这个通道，三域的「显示入口」开关就只是写盘，chip 永远不跟着变',
  )
})

test('apply 兜住通道登记失败：ctx 拒绝写 __spacePack 时不外抛且其余注册照常', () => {
  const { apply } = loadClient(CLIENT)
  const ctx = fakeCtx()
  Object.defineProperty(ctx, '__spacePack', {
    configurable: true,
    set() {
      throw new Error('ctx is not extensible')
    },
  })
  const errors = []
  const original = console.error
  console.error = (...args) => errors.push(args.map((part) => String(part)).join(' '))
  try {
    assert.doesNotThrow(() => apply(ctx), 'apply 外抛会把 client entry 判 failed，整个 web boot 起不来')
  } finally {
    console.error = original
  }
  const channelErrors = errors.filter((line) => line.includes('[space-pack] 登记外壳刷新通道失败'))
  assert.equal(channelErrors.length, 1, '通道登记失败只记一条日志')
  assert.ok(
    ctx.registrations.some((entry) => entry.options.name === 'settings.section'),
    '通道登记失败后，设置页分区等其他注册仍应继续',
  )
})

test('refreshChip 可调用且不抛（读不到三域视图时按「显示」处理）', async () => {
  const { apply } = loadClient(CLIENT)
  const ctx = fakeCtx()
  apply(ctx)
  // 假 fetch 固定返回 `{ ok: true, value: {} }` → `ui` 缺失 → 一律按「显示」。
  await assert.doesNotReject(async () => {
    ctx.__spacePack.refreshChip()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})

/** 三域都开着、各绑一张非 default 的 pack。 */
function threeDomains() {
  return [
    { id: 'skill', enabled: true, packId: 'p1', packName: '前端' },
    { id: 'mcp', enabled: true, packId: 'p2', packName: '运维' },
    { id: 'plugin', enabled: true, packId: 'p3', packName: '构建' },
  ]
}

function allDefaultDomains() {
  return ['model', 'skill', 'mcp', 'plugin'].map((id) => ({ id, enabled: true, packId: 'default', packName: '默认' }))
}

const shellOf = (options) => loadClient(CLIENT, options).__internals.shell

test('chip 文案逐域裁剪：关掉一个不牵连另外两个', () => {
  const { spaceChipOf } = shellOf()
  const domains = threeDomains()

  const all = spaceChipOf(domains, new Set())
  assert.equal(all.tone, 'configured')
  for (const name of ['前端', '运维', '构建']) {
    assert.ok(all.text.includes(name), '三个开关都开着时文案应含「' + name + '」')
  }

  const muted = spaceChipOf(domains, new Set(['mcp']))
  assert.equal(muted.tone, 'configured')
  assert.equal(muted.text.includes('运维'), false, '关掉的那个域不该再出现在文案里')
  assert.ok(muted.text.includes('前端') && muted.text.includes('构建'), '另外两个域不受影响')
})

test('全默认：启用的域全在 default 上显示「默认」，部分入口开关关掉不影响', () => {
  const { spaceChipOf } = shellOf()
  const chip = spaceChipOf(allDefaultDomains(), new Set())
  assert.equal(chip.tone, 'default')
  assert.equal(chip.text, '默认')
  const partlyMuted = spaceChipOf(allDefaultDomains(), new Set(['skill']))
  assert.equal(partlyMuted.tone, 'default')
  assert.equal(partlyMuted.text, '默认')
})

test('关闭的域不参与全默认判定：它绑的非默认 pack 不生效也不算覆盖', () => {
  const { spaceChipOf } = shellOf()
  const domains = [
    { id: 'model', enabled: true, packId: 'default', packName: '默认' },
    { id: 'skill', enabled: false, packId: 'p1', packName: '前端' },
    { id: 'mcp', enabled: true, packId: 'default', packName: '默认' },
    { id: 'plugin', enabled: false, packId: 'p2', packName: '构建' },
  ]
  const chip = spaceChipOf(domains, new Set())
  assert.equal(chip.tone, 'default')
  assert.equal(chip.text, '默认')
})

test('四域全关不渲染入口；三域入口开关全关也隐藏', () => {
  const { spaceChipOf } = shellOf()
  const off = allDefaultDomains().map((domain) => ({ ...domain, enabled: false, packId: 'p9', packName: '前端' }))
  assert.equal(spaceChipOf(off, new Set()).tone, 'hidden')
  assert.equal(spaceChipOf(off, new Set(['skill', 'mcp', 'plugin'])).tone, 'hidden')
  assert.equal(spaceChipOf(threeDomains(), new Set(['skill', 'mcp', 'plugin'])).tone, 'hidden')
  // 有开关的域只有三个：model 不在 `CHIP_SWITCH_DOMAINS` 里，它只受域开关控制。
  // 比字符串而不是 deepEqual：数组来自 vm 沙箱，原型与测试进程的不是同一个，
  // `deepStrictEqual` 会以「structure same but not reference-equal」失败。
  assert.equal(shellOf().CHIP_SWITCH_DOMAINS.join(','), 'skill,mcp,plugin')
})

test('回退 SP：加载中、读失败或非默认覆盖全被入口开关隐藏时不谎报默认', () => {
  const { spaceChipOf } = shellOf()
  for (const unknown of [null, undefined, []]) {
    const chip = spaceChipOf(unknown, new Set())
    assert.equal(chip.tone, 'fallback', String(unknown) + ' 不是已读到的四域状态')
    assert.equal(chip.text, 'SP')
  }
  const hiddenOverride = [
    { id: 'model', enabled: true, packId: 'default', packName: '默认' },
    { id: 'skill', enabled: true, packId: 'p1', packName: '前端' },
    { id: 'mcp', enabled: true, packId: 'default', packName: '默认' },
    { id: 'plugin', enabled: true, packId: 'default', packName: '默认' },
  ]
  const masked = spaceChipOf(hiddenOverride, new Set(['skill']))
  assert.equal(masked.tone, 'fallback', '启用的 skill 绑着非默认 pack，只是被 showChip 藏了')
  assert.equal(masked.text, 'SP')
})

/** 假 React 不会自己重渲染；等一轮宏任务让 store 的请求落到快照上，再调一次组件读最新值。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 按 `read()` 当下的四域摘要回 `/api/space-pack/state`；`null` 表示读取失败。 */
function stateFetch(read) {
  return (url) => {
    if (String(url) === '/api/space-pack/state') {
      const snapshot = typeof read === 'function' ? read() : read
      const body =
        snapshot === null
          ? { ok: false, error: { code: 'internal', message: '读不到' } }
          : { ok: true, value: { domains: snapshot } }
      return Promise.resolve({ status: 200, json: () => Promise.resolve(body) })
    }
    return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, value: {} }) })
  }
}

/** 在给定的已加载模块上渲染一次 SpaceChip（effect 打开，会触发 state 拉取）。 */
async function renderWith(mod) {
  const chip = mod.__internals.shell.SpaceChip
  chip({ sessionId: 's-1' })
  await settle()
  const tree = chip({ sessionId: 's-1' })
  if (tree === null) return { tree: null, nodes: [] }
  const nodes = []
  walk(tree, (node) => nodes.push(node))
  return { tree, nodes }
}

async function renderChip(domains) {
  return renderWith(loadClient(CLIENT, { fetch: stateFetch(domains), runEffects: true }))
}

const nodesOf = (nodes, type) => nodes.filter((node) => node.type === type)
const cssOf = (nodes) => String(nodesOf(nodes, 'style')[0]?.props?.children ?? '')

test('渲染：全默认是四宫格图标 + 「默认」，中性、未绑定', async () => {
  const { tree, nodes } = await renderChip(allDefaultDomains())
  assert.equal(tree.type, 'button')
  assert.equal(tree.props['data-tone'], 'default')
  assert.equal(tree.props['data-bound'], 'false')
  const texts = nodes.filter((node) => node.props && node.props.className === 'space-pack-chip-text')
  assert.equal(texts.length, 1)
  assert.equal(texts[0].props.children, '默认')
  const svgs = nodesOf(nodes, 'svg')
  assert.equal(svgs.length, 1)
  assert.equal(svgs[0].props['aria-hidden'], 'true')
  assert.equal(svgs[0].props.stroke, 'currentColor')
  assert.equal(nodesOf(nodes, 'rect').length, 4, '四宫格来自包图标 icon.svg')
})

test('渲染：有可见非默认 pack 时是强调态，文本是 emoji 分段', async () => {
  const domains = [{ id: 'model', enabled: true, packId: 'default', packName: '默认' }, ...threeDomains()]
  const { tree, nodes } = await renderChip(domains)
  assert.equal(tree.props['data-tone'], 'configured')
  assert.equal(tree.props['data-bound'], 'true')
  const text = nodes.find((node) => node.props && node.props.className === 'space-pack-chip-text')
  assert.equal(text.props.children, '🅢 前端 | 🅲 运维 | 🅿 构建')
  // 图标节点只在窄容器显示；宽屏由 CSS 隐藏。
  assert.equal(nodesOf(nodes, 'svg').length, 1)
  assert.ok(cssOf(nodes).includes('.space-pack-chip[data-bound="true"] .space-pack-chip-icon { display:none }'))
})

test('渲染：回退态 SP 不带图标、无强调', async () => {
  const { tree, nodes } = await renderChip(null)
  assert.equal(tree.props['data-tone'], 'fallback')
  assert.equal(tree.props['data-bound'], 'false')
  assert.equal(nodesOf(nodes, 'svg').length, 0)
  const text = nodes.find((node) => node.props && node.props.className === 'space-pack-chip-text')
  assert.equal(text.props.children, 'SP')
})

test('渲染：四域全关时不渲染入口', async () => {
  const off = allDefaultDomains().map((domain) => ({ ...domain, enabled: false }))
  const { tree } = await renderChip(off)
  assert.equal(tree, null)
})

test('样式：去掉描边；默认态无彩色；窄容器折叠四宫格且不回退态隐藏 SP', async () => {
  const { nodes } = await renderChip(allDefaultDomains())
  const css = cssOf(nodes)
  assert.equal(css.includes('border:1px'), false, '边框已去掉，不能残留 1px 描边')
  assert.match(css, /\.space-pack-chip \{ [^}]*border:none;[^}]*color:var\(--dsw-alias-label-secondary, GrayText\)/)
  assert.equal(css.includes('[data-tone="default"] { '), false, '默认态不加彩色或强调底色')
  assert.ok(css.includes('.space-pack-chip[data-bound="true"] { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); font-weight:500 }'))
  assert.ok(css.includes('.space-pack-chip[data-bound="true"]:hover { background:color-mix(in srgb, var(--dsw-alias-state-business-tertiary), var(--dsw-alias-state-business-primary) 6%) }'), '强调态 hover 维持浅蓝底（红线 6）')
  assert.ok(css.includes('.space-pack-chip:focus-visible { outline:'), 'focus-visible 有焦点环')
  const at = css.indexOf('@container')
  assert.ok(at > 0, '需要窄容器折叠规则')
  const narrow = css.slice(at)
  const wide = css.slice(0, at)
  // 折叠规则逐字锁定：默认态藏文本留四宫格；强调态显示四宫格、藏分段文本（底色由强调态保留）；
  // 回退态 SP 没有规则命中，照常显示文本。不能出现把所有文本都藏掉的通用规则。
  assert.equal(
    narrow,
    '@container (max-width: 640px) { ' +
      '.space-pack-chip[data-tone="default"] .space-pack-chip-text { display:none } ' +
      '.space-pack-chip[data-bound="true"] .space-pack-chip-icon { display:inline-flex } ' +
      '.space-pack-chip[data-bound="true"] .space-pack-chip-text { display:none } }',
  )
  assert.ok(wide.includes('.space-pack-chip[data-bound="true"] .space-pack-chip-icon { display:none }'), '宽屏强调态不带四宫格')
})

test('apply 注册设置页标签的四宫格图标：slot id 与分区 id 同名，颜色随宿主', () => {
  const mod = loadClient(CLIENT)
  const ctx = fakeCtx()
  mod.apply(ctx)
  const section = ctx.registrations.find((entry) => entry.options?.name === 'settings.section')
  const icon = ctx.registrations.find((entry) => entry.options?.name === 'settings.section.icon')
  assert.ok(section, '仍需注册设置页分区')
  assert.ok(icon, '侧栏标签需要 settings.section.icon，否则宿主回落到默认齿轮')
  assert.equal(icon.options.id, section.options.id, '图标按同名 id 匹配分区')
  assert.equal(icon.options.id, 'space-pack')
  assert.equal(typeof icon.component, 'function', '组件必须是稳定标识符，不能是内联箭头')
  const glyph = icon.component({ size: 16, active: true })
  assert.equal(glyph.type, 'svg')
  assert.equal(glyph.props.width, 16)
  assert.equal(glyph.props.height, 16)
  assert.equal(glyph.props.stroke, 'currentColor', '颜色随宿主导航文字，不写死彩色')
  assert.equal(glyph.props.children.length, 4, '与 chip 同一副四宫格路径')
  assert.equal(icon.component({ size: 20 }).props.width, 20, '尺寸跟随 slot 传入的 size')
})

test('联动：refreshChip 重拉四域摘要，同一会话内默认 → 强调 → 四域全关隐藏', async () => {
  let domains = allDefaultDomains()
  const mod = loadClient(CLIENT, { fetch: stateFetch(() => domains), runEffects: true })
  const ctx = fakeCtx()
  assert.doesNotThrow(() => mod.apply(ctx))

  assert.equal((await renderWith(mod)).tree.props['data-tone'], 'default')

  domains = [{ id: 'model', enabled: true, packId: 'default', packName: '默认' }, ...threeDomains()]
  ctx.__spacePack.refreshChip()
  await settle()
  const configured = await renderWith(mod)
  assert.equal(configured.tree.props['data-tone'], 'configured', '绑了 pack 后同一个会话的 chip 应变成强调态')
  assert.equal(configured.tree.props['data-bound'], 'true')

  domains = allDefaultDomains().map((domain) => ({ ...domain, enabled: false }))
  ctx.__spacePack.refreshChip()
  await settle()
  assert.equal((await renderWith(mod)).tree, null, '四域全关后入口当场隐藏，不用等重新挂载')
})

test('联动：旧的 state 响应晚到不覆盖新快照', async () => {
  let domains = allDefaultDomains()
  let resolveFirst = null
  let stateCalls = 0
  const fetch = (url) => {
    if (String(url) === '/api/space-pack/state') {
      stateCalls += 1
      if (stateCalls === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      const snapshot = domains
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, value: { domains: snapshot } }) })
    }
    return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, value: {} }) })
  }
  const mod = loadClient(CLIENT, { fetch, runEffects: true })
  const ctx = fakeCtx()
  mod.apply(ctx)
  const chip = mod.__internals.shell.SpaceChip
  assert.equal(chip({ sessionId: 's-1' }).props['data-tone'], 'fallback', '首帧还没读到摘要：回退 SP')
  assert.equal(typeof resolveFirst, 'function')

  domains = [{ id: 'model', enabled: true, packId: 'default', packName: '默认' }, ...threeDomains()]
  ctx.__spacePack.refreshChip()
  await settle()
  assert.equal(chip({ sessionId: 's-1' }).props['data-tone'], 'configured')

  resolveFirst({ status: 200, json: () => Promise.resolve({ ok: true, value: { domains: allDefaultDomains() } }) })
  await settle()
  assert.equal(chip({ sessionId: 's-1' }).props['data-tone'], 'configured', '旧请求晚到不能把强调态覆盖回默认')
})

/** 一个按 URL 给不同信封的 fetch 桩。 */
function envelopeFetch(byDomain) {
  return (url) => {
    const id = String(url).split('/api/')[1]?.split('-pack/')[0] ?? ''
    const body = byDomain[id] ?? { ok: true, value: {} }
    return Promise.resolve({ status: 200, json: () => Promise.resolve(body) })
  }
}

test('readChipMuted：showChip=false 的域进集合，其余不进', async () => {
  const { readChipMuted } = loadClient(CLIENT, {
    fetch: envelopeFetch({
      skill: { ok: true, value: { ui: { showChip: false } } },
      mcp: { ok: true, value: { ui: { showChip: true } } },
      plugin: { ok: true, value: { ui: {} } },
    }),
  }).__internals.shell

  // plugin 的 `ui` 里没有 showChip 字段（缺省为开），不能算成关闭。
  assert.equal([...await readChipMuted()].join(','), 'skill')
})

test('readChipMuted：读失败（ok:false）时按「开着」处理', async () => {
  // 三个域都返回失败信封：`spacePost` 该抛，这里被逐域 catch 住。
  // 一次读失败就把入口藏掉，比多显示一段文案糟得多。
  const { readChipMuted } = loadClient(CLIENT, {
    fetch: envelopeFetch({
      skill: { ok: false, error: { code: 'internal', message: '炸了' } },
      mcp: { ok: false, error: { code: 'internal', message: '炸了' } },
      plugin: { ok: false, error: { code: 'internal', message: '炸了' } },
    }),
  }).__internals.shell

  assert.equal((await readChipMuted()).size, 0)
})

test('readChipMuted：网络异常同样按「开着」处理', async () => {
  const { readChipMuted } = loadClient(CLIENT, {
    fetch: () => Promise.reject(new Error('network down')),
  }).__internals.shell

  assert.equal((await readChipMuted()).size, 0)
})
