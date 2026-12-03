import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const home = process.env.DSH_TUI_HOME

test('宿主存储接收一段字段并保持 key', { skip: home === undefined || home === '' ? '未设置 DSH_TUI_HOME' : false }, async () => {
  const module = await import(pathToFileURL(home + '/lib/types/dsh-adapter/status.js').href)
  const store = new module.TuiStatusStore()
  const owner = {}
  store.setField({ key: 'opencode-usage', text: 'on|42%|13%|3%', slot: 'left-tail', tone: 'error', maxCells: 32, minColumns: 0, detail: '5h 42%' }, 1, owner)
  const snapshot = store.getFieldSnapshot()
  assert.deepEqual(snapshot.map((field) => [field.key, field.text, field.tone]), [['opencode-usage', 'on|42%|13%|3%', 'error']])
  assert.equal(store.fieldsOwnedBy(owner), 1)
})
