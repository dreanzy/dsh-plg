import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/model/policy.js'
import { bindDomain } from '../../../lib/domains/model/command.js'

/**
 * 模型域交给 `/sp` 的接线面。
 *
 * 与前三个域的差别：绑定不改变当前会话的模型，`note` 必须写明「新会话生效」。
 *
 * 一律用注入根（`{ home }`），不改 `DSH_HOME`：本包的 `policy.test.js` 在模块顶层把
 * 环境变量钉在自己的沙箱上，并在同进程（`--test-isolation=none`）里断言那个值。
 */

async function freshHome() {
  return await mkdtemp(join(tmpdir(), 'model-pack-cmd-'))
}

const CONTEXT = { get() { throw new Error('no services') }, logger: { warn() {} } }

const STANDARD = {
  name: '标准',
  session: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
  tiers: { tier1: { name: '侦察', primary: { provider: 'deepseek', model: 'deepseek-chat' }, fallbacks: [] } },
}

test('apply：带参绑定并触发写后链，note 说明新会话生效', async () => {
  const home = await freshHome()
  await applyCommands(null, [{ op: 'putPack', packId: 'standard', pack: STANDARD }], { home })
  let afterWrites = 0
  const domain = bindDomain(
    CONTEXT,
    async () => {
      afterWrites += 1
    },
    { home },
  )
  assert.equal(domain.id, 'model')
  assert.match(domain.note, /新会话生效/)

  const outcome = await domain.apply('C:/work', 'standard')
  assert.deepEqual(outcome.warnings, [])
  assert.equal(afterWrites, 1)
  const state = await loadState('C:/work', { home })
  assert.equal(state.binding, 'standard')
})

test('view：摘要标出会话路由与档位', async () => {
  const home = await freshHome()
  await applyCommands(
    null,
    [
      { op: 'putPack', packId: 'standard', pack: STANDARD },
      { op: 'bind', cwd: 'C:/work', packId: 'standard' },
    ],
    { home },
  )
  const domain = bindDomain(CONTEXT, async () => {}, { home })
  const view = await domain.view('C:/work')
  const pack = view.choices.find((choice) => choice.name === '标准')
  assert.match(pack.summary, /会话路由/)
  assert.match(pack.summary, /档位 侦察/)
  assert.equal(view.choices.find((choice) => choice.builtin).summary, '')
  assert.equal(view.binding, 'standard')
})
