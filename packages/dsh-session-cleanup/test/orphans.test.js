import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  listProjectionRows,
  orphanRows,
  projectionDir,
  summarizeRows,
} from '../lib/session/orphans.js'

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'projcache-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('projectionDir 跟着 DSH_HOME，不写死 ~/.dsh', () => {
  assert.equal(
    projectionDir({ DSH_HOME: 'D:\\custom\\home' }),
    join('D:\\custom\\home', 'storages', 'session_projcache', 'sessions'),
  )
  assert.match(projectionDir({}), /storages[\\/]session_projcache[\\/]sessions$/u)
})

test('目录不存在时给空列表，不是错误', () => {
  assert.deepEqual(listProjectionRows(join(tmpdir(), 'definitely-missing-projcache-dir')), [])
})

test('列目录只认 .json，键是文件名去掉扩展名', () => withDir((dir) => {
  writeFileSync(join(dir, 'aaaa.json'), 'x'.repeat(10))
  writeFileSync(join(dir, 'session-bbbb.json'), 'x'.repeat(4))
  writeFileSync(join(dir, 'notes.txt'), 'ignored')
  mkdirSync(join(dir, 'sub.json'))
  const rows = listProjectionRows(dir)
  assert.deepEqual(rows.map((row) => row.key).sort(), ['aaaa', 'session-bbbb'])
  assert.equal(rows.find((row) => row.key === 'aaaa').bytes, 10)
  // 目录不参与：名字以 .json 结尾的目录不能被当成一条记录
  assert.equal(rows.some((row) => row.key === 'sub'), false)
}))

test('orphanRows 把有会话的行排除，两种键形态都算活', () => {
  const rows = [
    { key: 'live-1', bytes: 1 },
    { key: 'session-live-2', bytes: 2 },
    { key: 'gone-1', bytes: 3 },
    { key: 'session-gone-2', bytes: 4 },
  ]
  const live = new Set(['live-1', 'live-2'])
  assert.deepEqual(orphanRows(rows, live).map((row) => row.key), ['gone-1', 'session-gone-2'])
})

test('orphanRows 在会话 id 就是 session- 开头时也不误判', () => {
  const rows = [{ key: 'session-x', bytes: 1 }]
  assert.deepEqual(orphanRows(rows, new Set(['session-x'])), [])
})

test('summarizeRows 给出条数与体积', () => {
  assert.deepEqual(summarizeRows([{ key: 'a', bytes: 100 }, { key: 'b', bytes: 24 }]), { count: 2, bytes: 124 })
  assert.deepEqual(summarizeRows([]), { count: 0, bytes: 0 })
})
