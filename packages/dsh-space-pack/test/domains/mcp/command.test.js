import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { applyCommands, loadState } from '../../../lib/domains/mcp/store.js'
import { bindDomain } from '../../../lib/domains/mcp/command.js'

/** MCP 域交给 `/sp` 的接线面：pack 是逐行字段 + 组级布尔，摘要按行/组说。 */

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-mcp-cmd-'))
  process.env['DSH_HOME'] = home
  return home
}

const CONTEXT = { get() { throw new Error('no services') }, logger: { warn() {} } }

test('apply：带参绑定并触发写后重算', async () => {
  await freshHome()
  await applyCommands(null, [{ op: 'createPack', name: '浏览器' }])
  let afterWrites = 0
  const domain = bindDomain(CONTEXT, async () => {
    afterWrites += 1
  })
  assert.equal(domain.id, 'mcp')

  const outcome = await domain.apply('C:/work', 'p1')
  assert.deepEqual(outcome.warnings, [])
  assert.equal(afterWrites, 1)
  const state = await loadState('C:/work')
  assert.equal(state.binding, 'p1')
})

test('view：摘要按行说「覆盖」', async () => {
  await freshHome()
  // 两批：mcp 的跨文件前置校验不允许同一批里 createPack + packRow（新 id 在写入前未知）。
  await applyCommands(null, [{ op: 'createPack', name: '浏览器' }])
  await applyCommands(null, [{ op: 'packRow', packId: 'p1', rowKey: 'global:web', patch: { enabled: false } }])
  const domain = bindDomain(CONTEXT, async () => {})
  const view = await domain.view('C:/work')
  const pack = view.choices.find((choice) => choice.name === '浏览器')
  assert.match(pack.summary, /覆盖 web/)
  assert.equal(view.choices[0].summary, '')
})
