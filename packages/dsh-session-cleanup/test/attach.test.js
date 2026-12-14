import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deleteAttachments, planAttachments, SAFETY_PAD_MS, sumObjects } from '../lib/attach/collect.js'

const NOW = new Date('2026-12-14T12:00:00Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

function hashOf(seed) {
  return seed.repeat(64).slice(0, 64)
}

async function makeObject(root, id, { ageMs = 40 * DAY, bytes = 100 } = {}) {
  const shard = join(root, 'attachments', 'v1', 'objects', id.slice(0, 2))
  await mkdir(shard, { recursive: true })
  const path = join(shard, id)
  await writeFile(path, Buffer.alloc(bytes, 1))
  const stamp = new Date(NOW.getTime() - ageMs)
  await utimes(path, stamp, stamp)
  return path
}

async function makeLog(root, name, text) {
  const dir = join(root, 'sessions', 'w1')
  await mkdir(dir, { recursive: true })
  const path = join(dir, name)
  await writeFile(path, text, 'utf8')
  return path
}

async function withHome(fn) {
  const root = await mkdtemp(join(tmpdir(), 'sc-attach-'))
  try {
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('planAttachments：无引用且过阈值的进候选，最旧优先', async () => {
  await withHome(async (root) => {
    const oldId = hashOf('a')
    const newId = hashOf('b')
    await makeObject(root, oldId, { ageMs: 60 * DAY })
    await makeObject(root, newId, { ageMs: 40 * DAY })
    await makeLog(root, 'log.jsonl', '{"type":"user/message"}')

    const plan = await planAttachments(30, { dshHome: root, now: NOW })
    assert.equal(plan.objects.count, 2)
    assert.equal(plan.candidates.length, 2)
    assert.equal(plan.candidates[0].id, oldId)
    assert.equal(plan.candidates[0].ageDays, 60)
    assert.equal(plan.candidatesBytes, 200)
  })
})

test('planAttachments：有引用进 held，仅提及进 mentioned，两者都不进候选', async () => {
  await withHome(async (root) => {
    const held = hashOf('c')
    const mentioned = hashOf('d')
    const orphan = hashOf('e')
    await makeObject(root, held)
    await makeObject(root, mentioned)
    await makeObject(root, orphan)
    await makeLog(root, 'log.jsonl', `{"attachmentId":"sha256:${held}"}\npath: sha256:${mentioned}\n`)

    const plan = await planAttachments(30, { dshHome: root, now: NOW })
    assert.equal(plan.held.count, 1)
    assert.equal(plan.mentioned.count, 1)
    assert.equal(plan.candidates.length, 1)
    assert.equal(plan.candidates[0].id, orphan)
  })
})

test('planAttachments：未到阈值与 1 小时安全垫都进 tooYoung', async () => {
  await withHome(async (root) => {
    await makeObject(root, hashOf('f'), { ageMs: 10 * DAY })
    await makeObject(root, hashOf('1'), { ageMs: 40 * DAY })
    // 落在安全垫里：天数够，但 mtime 比 1 小时新。
    await makeObject(root, hashOf('2'), { ageMs: 0 })
    await makeLog(root, 'log.jsonl', 'nothing')

    const plan = await planAttachments(30, { dshHome: root, now: NOW })
    assert.equal(plan.tooYoung.count, 2)
    assert.equal(plan.candidates.length, 1)
    assert.equal(plan.candidates[0].id, hashOf('1'))
    assert.ok(SAFETY_PAD_MS === HOUR)
  })
})

test('planAttachments：阈值 0 表示今天以前都算候选', async () => {
  await withHome(async (root) => {
    await makeObject(root, hashOf('3'), { ageMs: 2 * DAY })
    const plan = await planAttachments(0, { dshHome: root, now: NOW })
    assert.equal(plan.candidates.length, 1)
  })
})

test('planAttachments：读不出的引用源计 filesFail，判定交给调用方中止', async () => {
  await withHome(async (root) => {
    await makeObject(root, hashOf('4'))
    const dir = join(root, 'sessions', 'w1')
    await mkdir(dir, { recursive: true })
    // 以 .zstd 结尾却不是 zstd：一个 frame 都解不出来。
    await writeFile(join(dir, 'broken.zstd'), Buffer.from([1, 2, 3, 4, 5]))

    const plan = await planAttachments(30, { dshHome: root, now: NOW })
    assert.equal(plan.scan.filesFail, 1)
    assert.equal(plan.scan.filesOk, 0)
  })
})

test('deleteAttachments：只删选中的，逐个 unlink，不在候选里的返回失败', async () => {
  await withHome(async (root) => {
    const keep = hashOf('5')
    const drop = hashOf('6')
    await makeObject(root, keep)
    const dropPath = await makeObject(root, drop)
    await makeLog(root, 'log.jsonl', 'nothing')

    const plan = await planAttachments(30, { dshHome: root, now: NOW })
    const result = await deleteAttachments([drop, hashOf('9')], plan)
    assert.deepEqual(result.deleted, [drop])
    assert.equal(result.failed.length, 1)
    assert.equal(result.failed[0].reason, '不在本次候选清单里')
    await assert.rejects(access(dropPath))
    assert.ok((await stat(join(root, 'attachments', 'v1', 'objects', keep.slice(0, 2), keep))).isFile())
  })
})

test('sumObjects：递归数文件与字节，目录不存在给零', async () => {
  await withHome(async (root) => {
    await makeObject(root, hashOf('7'), { bytes: 10 })
    await makeObject(root, hashOf('8'), { bytes: 20 })
    const sum = await sumObjects(join(root, 'attachments', 'v1', 'objects'))
    assert.equal(sum.count, 2)
    assert.equal(sum.bytes, 30)
    assert.deepEqual(await sumObjects(join(root, 'nope')), { count: 0, bytes: 0 })
  })
})
