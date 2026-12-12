import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  EMPTY_OWNED,
  parseOwned,
  parseServerDef,
  readOwned,
  removeServer,
  retryTransientWrite,
  serializeOwned,
  updateOwned,
  upsertServer,
} from '../../../lib/domains/mcp/servers.js'

test('stdio 与 http 定义都能解析', () => {
  const stdio = parseServerDef({ transport: 'stdio', command: 'npx', args: ['-y', 'x'], env: { A: '1' } })
  assert.equal(stdio.command, 'npx')
  assert.deepEqual(stdio.args, ['-y', 'x'])
  assert.deepEqual(stdio.env, { A: '1' })
  const http = parseServerDef({ transport: 'streamable-http', url: 'http://127.0.0.1:8080/mcp' })
  assert.equal(http.transport, 'streamable-http')
})

test('定义不完整时返回 null', () => {
  assert.equal(parseServerDef({ transport: 'stdio' }), null)
  assert.equal(parseServerDef({ transport: 'streamable-http', url: 'not a url' }), null)
  assert.equal(parseServerDef({ transport: 'grpc' }), null)
  assert.equal(parseServerDef(null), null)
})

test('名字不合规的条目被跳过并给 warning', () => {
  const parsed = parseOwned(JSON.stringify({ version: 1, servers: { 'bad name!': { transport: 'stdio', command: 'x' } } }))
  assert.deepEqual(Object.keys(parsed.value.servers), [])
  assert.equal(parsed.warnings.length, 1)
})

test('坏 JSON 与未知版本都降级为空', () => {
  assert.deepEqual(parseOwned('{oops').value.servers, {})
  assert.deepEqual(parseOwned(JSON.stringify({ version: 9, servers: {} })).value.servers, {})
})

test('序列化后能再解析回来，且名字有序', () => {
  const owned = { version: 1, servers: {
    b: { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' },
    a: { transport: 'streamable-http', url: 'http://x/y', headers: {} },
  } }
  const text = serializeOwned(owned)
  assert.deepEqual(Object.keys(parseOwned(text).value.servers), ['a', 'b'])
  assert.equal(serializeOwned(parseOwned(text).value), text)
})

test('upsert 与 remove 幂等', () => {
  const def = { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' }
  const one = upsertServer(EMPTY_OWNED, 'x', def)
  assert.deepEqual(Object.keys(one.servers), ['x'])
  assert.deepEqual(removeServer(one, 'x').servers, {})
  assert.deepEqual(removeServer(EMPTY_OWNED, 'nope').servers, {})
  assert.throws(() => upsertServer(EMPTY_OWNED, 'bad name', def), /不合法/u)
})

test('updateOwned 写盘后可读回', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-servers-'))
  try {
    const def = { transport: 'streamable-http', url: 'http://127.0.0.1:8080/mcp', headers: {} }
    const written = await updateOwned(dir, (current) => upsertServer(current, 'unity', def))
    assert.deepEqual(Object.keys(written.servers), ['unity'])
    const reread = await readOwned(dir)
    assert.equal(reread.value.servers['unity'].transport, 'streamable-http')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('坏 servers.json 拒绝覆盖，原文件保持', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-servers-'))
  try {
    const path = join(dir, 'servers.json')
    const broken = '{ not json'
    await writeFile(path, broken)
    const def = { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' }
    await assert.rejects(
      updateOwned(dir, (current) => upsertServer(current, 'x', def)),
      /拒绝覆盖/u,
    )
    assert.equal(await readFile(path, 'utf8'), broken)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('servers 是数组时拒绝覆盖，原文件保持', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-servers-'))
  try {
    const path = join(dir, 'servers.json')
    const broken = '{"version":1,"servers":[]}'
    await writeFile(path, broken)
    const def = { transport: 'stdio', command: 'node', args: [], env: {}, cwd: '' }
    await assert.rejects(
      () => updateOwned(dir, (current) => upsertServer(current, 'unity', def)),
      /servers 不是对象/u,
    )
    assert.equal(await readFile(path, 'utf8'), broken, '原文件必须逐字节不变')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('瞬时占用重试：EPERM 退避后成功，非瞬时错误直接抛', async () => {
  let calls = 0
  const value = await retryTransientWrite(async () => {
    calls += 1
    if (calls === 1) {
      const error = new Error('EPERM: operation not permitted, rename')
      error.code = 'EPERM'
      throw error
    }
    return 'ok'
  })
  assert.equal(value, 'ok')
  assert.equal(calls, 2)

  // 非瞬时错误不重试：坏文件、名字不合法都属于这一类，重试只会拖慢失败。
  let attempts = 0
  await assert.rejects(
    retryTransientWrite(async () => {
      attempts += 1
      throw new Error('名字不合法')
    }),
    /名字不合法/u,
  )
  assert.equal(attempts, 1)
})
