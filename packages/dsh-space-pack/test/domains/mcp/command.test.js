import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/mcp/store.js'
import { installBindCommand } from '../../../lib/domains/mcp/command.js'

/** `/pack-mcp` 的接线面：本包的 pack 是逐行字段 + 组级布尔，副标题按行/组计数。 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-mcp-cmd-'))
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


test('注册 pack-mcp，带参绑定并触发写后重算', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '浏览器' }])
  const { context, definitions } = fakeContext()
  let afterWrites = 0
  installBindCommand(context, async () => {
    afterWrites += 1
  })
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'pack-mcp')

  const result = await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '浏览器' })
  assert.equal(result.kind, 'success')
  assert.equal(afterWrites, 1)
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})

test('候选副标题按行计数', async () => {
  await freshHome()
  // 两批：mcp 的跨文件前置校验不允许同一批里 createPack + packRow（新 id 在写入前未知）。
  await applyCommands(null, [{ op: 'createPack', name: '浏览器' }])
  await applyCommands(null, [{ op: 'packRow', packId: 'p1', rowKey: 'global:web', patch: { enabled: false } }])
  const { context, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['浏览器'] }] }),
  })
  installBindCommand(context, async () => {})
  await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '' })
  const options = asks[0].questions[0].options
  assert.equal(options[1].label, '浏览器')
  assert.match(options[1].description, /覆盖 web/)
})
