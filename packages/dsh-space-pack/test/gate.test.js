import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGate } from '../lib/gate.js'
import { writeDomains } from '../lib/settings.js'

test('gate 读磁盘回答启用状态；refresh 之后才跟随新值', async () => {
  const home = await mkdtemp(join(tmpdir(), 'space-gate-'))
  const gate = createGate({ home })
  assert.equal(gate.enabled('skill'), true)
  assert.equal(gate.enabled('mcp'), true)

  await writeDomains({ skill: false }, { home })
  // 内存值是快照：没 refresh 之前不跟着磁盘漂，避免一次点击让四个域看到两个时刻。
  assert.equal(gate.enabled('skill'), true)

  gate.refresh()
  assert.equal(gate.enabled('skill'), false)
  assert.equal(gate.enabled('plugin'), true)
})

test('gate.set 写盘后立即更新内存视图', async () => {
  const home = await mkdtemp(join(tmpdir(), 'space-gate-set-'))
  const gate = createGate({ home })
  const result = await gate.set({ model: false })
  assert.deepEqual(result.warnings, [])
  assert.equal(gate.enabled('model'), false)
  assert.equal(gate.settings().domains.model, false)
})
