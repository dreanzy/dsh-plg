import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/plugin/store.js'
import { installBindCommand } from '../../../lib/domains/plugin/command.js'

/** `/pack-plugin` 的接线面：骨架在 core，这里只测本包的 view / apply。 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-plugin-cmd-'))
  process.env['DSH_HOME'] = home
  return home
}

function fakeContext({ ask } = {}) {
  const definitions = []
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
    effect() {},
    logger: { warn() {} },
  }
  return { context, definitions, asks }
}


test('注册 pack-plugin，带参绑定并重新落地', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '开发' }])
  const { context, definitions, asks } = fakeContext()
  let reapplied = 0
  installBindCommand(context, async () => {
    reapplied += 1
  })
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'pack-plugin')

  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '开发' })
  assert.equal(asks.length, 0)
  assert.equal(result.kind, 'success')
  assert.equal(reapplied, 1)
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})

test('没有回答方时退回文本列表，含覆盖条数', async () => {
  await freshHome()
  await applyCommands(null, [
    { op: 'createPack', name: '开发' },
    { op: 'packItem', packId: 'p1', name: 'plug-a', value: false },
  ])
  const { context, definitions } = fakeContext()
  installBindCommand(context, async () => {})
  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '' })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /2\. 开发（关闭 plug-a）/)
  assert.match(result.text, /\/pack-plugin <名字>/)
})
