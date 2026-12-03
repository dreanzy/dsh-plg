import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { summarize } from '../lib/summary.js'

test('四个域按 模型 > 技能 > MCP > 插件 的顺序返回摘要', async () => {
  const home = await mkdtemp(join(tmpdir(), 'space-summary-'))
  process.env['DSH_HOME'] = home
  const cwd = join(home, 'no-such-workspace')
  const rows = await summarize(cwd, (id) => id !== 'mcp')

  assert.deepEqual(
    rows.map((row) => row.id),
    ['model', 'skill', 'mcp', 'plugin'],
  )
  // 启用状态原样透传，摘要不重新排序。
  assert.deepEqual(
    rows.map((row) => row.enabled),
    [true, true, false, true],
  )
  for (const row of rows) {
    assert.equal(row.binding, null)
    assert.equal(row.packId, 'default')
    assert.equal(row.packName, '默认')
  }
})

test('一个域读盘失败只让那一行降级', async () => {
  const home = await mkdtemp(join(tmpdir(), 'space-summary-bad-'))
  process.env['DSH_HOME'] = home
  const rows = await summarize(join(home, 'ws'), () => true)
  assert.equal(rows.length, 4)
  assert.deepEqual(
    rows.map((row) => row.id),
    ['model', 'skill', 'mcp', 'plugin'],
  )
})
