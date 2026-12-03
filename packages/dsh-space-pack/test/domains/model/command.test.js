import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/model/policy.js'
import { installBindCommand } from '../../../lib/domains/model/command.js'

/**
 * `/pack-model` 的接线面。
 *
 * 与前三个领域的差别：绑定不改变当前会话的模型，结果文本必须写明「新会话生效」。
 *
 * 一律用注入根（`{ home }`），不改 `DSH_HOME`：本包的 `policy.test.js` 在模块顶层把
 * 环境变量钉在自己的沙箱上，并在同进程（`--test-isolation=none`）里断言那个值。
 */

async function freshHome() {
  return await mkdtemp(join(tmpdir(), 'model-pack-cmd-'))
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

const STANDARD = {
  name: '标准',
  session: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
  tiers: { tier1: { name: '侦察', primary: { provider: 'deepseek', model: 'deepseek-chat' }, fallbacks: [] } },
}

test('注册 pack-model，带参绑定并说明新会话生效', async () => {
  const home = await freshHome()
  await applyCommands(null, [{ op: 'putPack', packId: 'standard', pack: STANDARD }], { home })
  const { context, definitions } = fakeContext()
  let afterWrites = 0
  installBindCommand(
    context,
    async () => {
      afterWrites += 1
    },
    { home },
  )
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, 'pack-model')

  const result = await definitions[0].handler({
    agent: { session: { header: { cwd: 'C:/work' } } },
    rawInput: '标准',
  })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /新会话生效/)
  assert.equal(afterWrites, 1)
  const state = await loadState('C:/work', { home })
  assert.equal(state.binding, 'standard')
})

test('候选副标题标出会话路由与档位数', async () => {
  const home = await freshHome()
  await applyCommands(
    null,
    [
      { op: 'putPack', packId: 'standard', pack: STANDARD },
      { op: 'bind', cwd: 'C:/work', packId: 'standard' },
    ],
    { home },
  )
  const { context, definitions, asks } = fakeContext({
    ask: async () => ({ answers: [{ id: 'pack', selected: ['default'] }] }),
  })
  installBindCommand(context, async () => {}, { home })
  await definitions[0].handler({ agent: { session: { header: { cwd: 'C:/work' } } }, rawInput: '' })
  const options = asks[0].questions[0].options
  assert.equal(options[0].label, '标准')
  assert.match(options[0].description, /当前/)
  assert.match(options[0].description, /会话路由/)
  assert.match(options[0].description, /档位 侦察/)
})
