import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/plugin/store.js'
import { bindDomain } from '../../../lib/domains/plugin/command.js'

/** 插件域交给 `/sp` 的接线面：`view` 给名册，`apply` 写盘并重新落地。 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-plugin-cmd-'))
  process.env['DSH_HOME'] = home
  return home
}

const CONTEXT = { get() { throw new Error('no services') }, logger: { warn() {} } }

test('apply：带参绑定并重新落地', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '开发' }])
  let reapplied = 0
  const domain = bindDomain(CONTEXT, async () => {
    reapplied += 1
  })
  assert.equal(domain.id, 'plugin')

  const outcome = await domain.apply('C:/work', 'p1')
  assert.deepEqual(outcome.warnings, [])
  assert.equal(reapplied, 1)
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})

test('view：摘要列出关闭的项名', async () => {
  await freshHome()
  await applyCommands(null, [
    { op: 'createPack', name: '开发' },
    { op: 'packItem', packId: 'p1', name: 'plug-a', value: false },
  ])
  const domain = bindDomain(CONTEXT, async () => {})
  const view = await domain.view('C:/work')
  const pack = view.choices.find((choice) => choice.name === '开发')
  assert.match(pack.summary, /关闭 plug-a/)
  assert.equal(view.choices[0].summary, '')
})
