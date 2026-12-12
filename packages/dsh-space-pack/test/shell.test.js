import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from '../../../scripts/test-helpers/panel.mjs'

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
  return {
    warnings,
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
      register: () => () => undefined,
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

test('chip 文案逐域裁剪：关掉一个不牵连另外两个', () => {
  const { spaceLabelOf } = loadClient(CLIENT).__internals.shell
  const domains = threeDomains()

  const all = spaceLabelOf(domains, new Set())
  for (const name of ['前端', '运维', '构建']) {
    assert.ok(all.includes(name), '三个开关都开着时文案应含「' + name + '」')
  }

  const muted = spaceLabelOf(domains, new Set(['mcp']))
  assert.equal(muted.includes('运维'), false, '关掉的那个域不该再出现在文案里')
  assert.ok(muted.includes('前端') && muted.includes('构建'), '另外两个域不受影响')
})

test('chip 文案：域开关关掉、绑在 default 上同样不出现', () => {
  const { spaceLabelOf } = loadClient(CLIENT).__internals.shell
  const domains = [
    { id: 'skill', enabled: false, packId: 'p1', packName: '前端' },
    { id: 'mcp', enabled: true, packId: 'default', packName: '默认' },
  ]
  assert.equal(spaceLabelOf(domains, new Set()), 'Space Pack', '两种情形都该整段省略')
})

test('chip 文案：全部不出现时退化回产品名', () => {
  const { spaceLabelOf } = loadClient(CLIENT).__internals.shell
  const domains = threeDomains()
  assert.equal(spaceLabelOf(domains, new Set(['skill', 'mcp', 'plugin'])), 'Space Pack')
  // 有开关的域只有三个：model 不在 `CHIP_SWITCH_DOMAINS` 里，它只受域开关控制。
  // 比字符串而不是 deepEqual：数组来自 vm 沙箱，原型与测试进程的不是同一个，
  // `deepStrictEqual` 会以「structure same but not reference-equal」失败。
  assert.equal(loadClient(CLIENT).__internals.shell.CHIP_SWITCH_DOMAINS.join(','), 'skill,mcp,plugin')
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
