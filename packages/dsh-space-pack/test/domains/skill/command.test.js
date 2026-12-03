import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState, workspacesPath } from '../../../lib/domains/skill/store.js'
import { installBindCommand } from '../../../lib/domains/skill/command.js'

/**
 * `/pack-skill` 的接线面。
 *
 * 骨架在 core（那边有自己的用例），这里只测本包提供的两件事：`view` 给出的候选
 * 是不是本工作区的真实名册，以及 `apply` 是否真的落盘并重新落地。
 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsk-cmd-'))
  process.env['DSH_HOME'] = home
  return home
}

/**
 * 假 ctx。
 *
 * `inject` 立即执行回调——宿主在有服务时就是同步回调；`effect` 只记录，不参与断言。
 */
function fakeContext({ ask } = {}) {
  const definitions = []
  const effects = []
  const asks = []
  const context = {
    get(name) {
      if (name === 'commands') {
        return {
          register(definition) {
            definitions.push(definition)
            return () => {}
          },
        }
      }
      if (name === 'userQuestions') {
        if (ask === undefined) return undefined
        return {
          async ask(request) {
            asks.push(request)
            return ask(request)
          },
        }
      }
      throw new Error(`未声明的服务：${name}`)
    },
    inject(_names, callback) {
      callback()
    },
    effect(callback) {
      effects.push(callback)
    },
    logger: { warn() {} },
  }
  return { context, definitions, asks, effects }
}

test('无参：候选来自本工作区名册，default 固定第二', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  const { context, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['美术'] }] }),
  })
  let reapplied = 0
  installBindCommand(context, async () => {
    reapplied += 1
  })
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'pack-skill')

  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '' })
  assert.equal(asks.length, 1)
  const labels = asks[0].questions[0].options.map((option) => option.label)
  assert.deepEqual(labels, ['default', '美术'])
  // 新 pack 相对 default 没有覆盖项，所以没有「关闭/开启」副标题（字段直接省略）。
  assert.equal(asks[0].questions[0].options[1].description, undefined)
  assert.equal(result.kind, 'success')
  assert.equal(reapplied, 1)

  const onDisk = JSON.parse(await readFile(workspacesPath(), 'utf8'))
  assert.equal(onDisk.bindings['c:/work'], 'p1')
})

test('带参直接绑定，不弹面板，并触发重新落地', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  const { context, definitions, asks } = fakeContext()
  let reapplied = 0
  installBindCommand(context, async () => {
    reapplied += 1
  })
  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '美术' })
  assert.equal(asks.length, 0)
  assert.equal(result.kind, 'success')
  assert.equal(reapplied, 1)
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})

test('default 解绑：落盘删键', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  await applyCommands('C:/work', [{ op: 'bind', cwd: 'C:/work', packId: 'p1' }])
  const { context, definitions } = fakeContext()
  installBindCommand(context, async () => {})
  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: 'default' })
  assert.equal(result.kind, 'success')
  const state = await loadState('C:/work')
  assert.equal(state.binding, null)
  assert.equal(state.packId, 'default')
})

test('候选的副标题显示当前标记与覆盖条数', async () => {
  await freshHome()
  await applyCommands(null, [
    { op: 'createPack', name: '美术' },
    { op: 'packItem', packId: 'p1', name: 'alpha', value: false },
    { op: 'packItem', packId: 'p1', name: 'beta', value: true },
    { op: 'bind', cwd: 'C:/work', packId: 'p1' },
  ])
  const { context, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['default'] }] }),
  })
  installBindCommand(context, async () => {})
  await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '' })
  const options = asks[0].questions[0].options
  // 当前绑定的排第一。
  assert.equal(options[0].label, '美术')
  assert.match(options[0].description, /当前/)
  assert.match(options[0].description, /关闭 alpha/)
  assert.match(options[0].description, /开启 beta/)
  assert.match(options[1].description, /默认/)
})

test('重新落地失败不影响「已写入」的结论', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  const { context, definitions } = fakeContext()
  installBindCommand(context, async () => {
    throw new Error('reapply 炸了')
  })
  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '美术' })
  assert.equal(result.kind, 'success')
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})
