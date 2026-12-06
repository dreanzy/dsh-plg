import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState, workspacesPath } from '../../../lib/domains/skill/store.js'
import { bindDomain } from '../../../lib/domains/skill/command.js'

/**
 * 技能域交给 `/sp` 的接线面。
 *
 * 骨架与解析在 core（那边有自己的用例），这里只测本域的两件事：`view` 给的候选
 * 是不是本工作区的真实名册，`apply` 是否真的落盘并重新落地。
 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsk-cmd-'))
  process.env['DSH_HOME'] = home
  return home
}

const CONTEXT = { get() { throw new Error('no services') }, logger: { warn() {} } }

test('view：候选来自本工作区名册，default 的摘要为空', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  const domain = bindDomain(CONTEXT, async () => {})
  assert.equal(domain.id, 'skill')

  const view = await domain.view('C:/work')
  assert.deepEqual(view.choices.map((choice) => choice.name), ['默认', '美术'])
  assert.equal(view.choices[0].builtin, true)
  assert.equal(view.choices[0].summary, '')
  // 新 pack 相对 default 没有覆盖项，摘要为空。
  assert.equal(view.choices[1].summary, '')
  assert.equal(view.binding, null)
})

test('view：摘要列出关闭与开启的项名', async () => {
  await freshHome()
  await applyCommands(null, [
    { op: 'createPack', name: '美术' },
    { op: 'packItem', packId: 'p1', name: 'alpha', value: false },
    { op: 'packItem', packId: 'p1', name: 'beta', value: true },
    { op: 'bind', cwd: 'C:/work', packId: 'p1' },
  ])
  const domain = bindDomain(CONTEXT, async () => {})
  const view = await domain.view('C:/work')
  const art = view.choices.find((choice) => choice.name === '美术')
  assert.match(art.summary, /关闭 alpha/)
  assert.match(art.summary, /开启 beta/)
  assert.equal(view.binding, 'p1')
})

test('apply：带参绑定落盘并触发重新落地', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  let reapplied = 0
  const domain = bindDomain(CONTEXT, async () => {
    reapplied += 1
  })
  const outcome = await domain.apply('C:/work', 'p1')
  assert.deepEqual(outcome.warnings, [])
  assert.equal(reapplied, 1)

  const onDisk = JSON.parse(await readFile(workspacesPath(), 'utf8'))
  assert.equal(onDisk.bindings['c:/work'], 'p1')
})

test('apply：default 解绑，落盘删键', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  await applyCommands('C:/work', [{ op: 'bind', cwd: 'C:/work', packId: 'p1' }])
  const domain = bindDomain(CONTEXT, async () => {})
  await domain.apply('C:/work', null)
  const state = await loadState('C:/work')
  assert.equal(state.binding, null)
  assert.equal(state.packId, 'default')
})

test('重新落地失败不影响「已写入」的结论', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '美术' }])
  const domain = bindDomain(CONTEXT, async () => {
    throw new Error('reapply 炸了')
  })
  const outcome = await domain.apply('C:/work', 'p1')
  assert.deepEqual(outcome.warnings, [])
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})
