import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readDstIndex, sessionsFromHost, summariesOf } from '../lib/session/host-sessions.js'

test('readDstIndex：两种顶层形状都认，坏文件给空表', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sc-index-'))
  try {
    await writeFile(join(dir, 'session-index.json'), JSON.stringify({
      version: 4,
      sessions: {
        aaa: { derived: { hasPrompt: false, bytes: 100, modifiedAt: 1000 } },
        bbb: { hasPrompt: true },
      },
    }), 'utf8')
    const index = readDstIndex(dir)
    assert.equal(index.size, 2)
    assert.equal(index.get('aaa')?.hasPrompt, false)
    assert.equal(readDstIndex(join(dir, 'nope')).size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('summariesOf：命中索引才敢判空，未命中一律按有 prompt', () => {
  const index = new Map([['aaa', { hasPrompt: false, bytes: 100, modifiedAt: 5000 }]])
  const rows = [
    { header: { id: 'aaa', cwd: 'D:/w', createdAt: 1000, origin: 'user' }, sizeBytes: 50 },
    { header: { id: 'bbb', cwd: 'D:/w', createdAt: 2000, origin: 'subagent' }, sizeBytes: 70 },
  ]
  const summaries = summariesOf(rows, index)
  assert.equal(summaries.length, 2)
  const first = summaries[0]
  assert.equal(first.hasPrompt, false)
  assert.equal(first.updatedAt, 5000)
  assert.equal(first.bytes, 100)
  assert.deepEqual(first.kind, { kind: 'root' })
  const second = summaries[1]
  assert.equal(second.hasPrompt, true)
  assert.deepEqual(second.kind, { kind: 'subagent' })
})

test('sessionsFromHost：没有 sessionPersistence 服务时给空列表，不抛', async () => {
  const throwing = { get: () => { throw new Error('no such service') } }
  assert.deepEqual(await sessionsFromHost(throwing), { summaries: [] })
  const missing = { get: () => undefined }
  assert.deepEqual(await sessionsFromHost(missing), { summaries: [] })
  const broken = { get: () => ({ list: () => { throw new Error('boom') } }) }
  assert.deepEqual(await sessionsFromHost(broken), { summaries: [] })
})
