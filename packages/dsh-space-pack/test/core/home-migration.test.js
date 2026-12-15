import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { migrateLegacySpacePackHome } from '../../lib/core/home-migration.js'

/** 本包会迁移的全部旧文件：旧相对路径 → 新相对路径。 */
const MAP = [
  ['packs/skill/packs.json', 'config/space-pack/skill/packs.json'],
  ['packs/skill/groups.json', 'config/space-pack/skill/groups.json'],
  ['packs/skill/workspaces.json', 'config/space-pack/skill/workspaces.json'],
  ['packs/model/packs.json', 'config/space-pack/model/packs.json'],
  ['packs/model/prompts.json', 'config/space-pack/model/prompts.json'],
  ['packs/model/workspaces.json', 'config/space-pack/model/workspaces.json'],
  ['packs/mcp/packs.json', 'config/space-pack/mcp/packs.json'],
  ['packs/mcp/groups.json', 'config/space-pack/mcp/groups.json'],
  ['packs/mcp/workspaces.json', 'config/space-pack/mcp/workspaces.json'],
  ['packs/mcp/servers.json', 'config/space-pack/mcp/servers.json'],
  ['packs/mcp/diag.json', 'state/space-pack/mcp/diag.json'],
  ['packs/plugin/packs.json', 'config/space-pack/plugin/packs.json'],
  ['packs/plugin/groups.json', 'config/space-pack/plugin/groups.json'],
  ['packs/plugin/workspaces.json', 'config/space-pack/plugin/workspaces.json'],
  ['packs/plugin/catalog.json', 'cache/space-pack/plugin/catalog.json'],
  ['packs/space/settings.json', 'config/space-pack/space/settings.json'],
  ['logs/bind-command.log', 'state/space-pack/logs/bind-command.log'],
  ['logs/skill-pack-diagnose.log', 'state/space-pack/logs/skill-pack-diagnose.log'],
]

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'space-migrate-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

async function put(root, rel, body) {
  const file = join(root, ...rel.split('/'))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, body)
  return file
}

test('旧文件按分类复制到新路径，字节一致，旧文件与无关文件不动', async (t) => {
  const home = await makeHome(t)
  for (const [index, [oldRel, newRel]] of MAP.entries()) {
    const body = index % 2 === 0 ? `旧内容 ${oldRel}\n` : `raw-${oldRel}`
    await put(home, oldRel, body)
    assert.equal(await readFile(join(home, ...newRel.split('/')), 'utf8').catch(() => null), null)
  }
  const temp = await put(home, 'packs/plugin/catalog.json.3126fe67751b.tmp', '')
  const hostLog = await put(home, 'logs/startup-host.log', 'host 自己的日志\n')

  const result = migrateLegacySpacePackHome(home)
  assert.equal(result.status, 'migrated')
  assert.equal(result.copied.length, MAP.length)
  assert.deepEqual(result.conflicts, [])
  for (const [index, [oldRel, newRel]] of MAP.entries()) {
    const body = index % 2 === 0 ? `旧内容 ${oldRel}\n` : `raw-${oldRel}`
    assert.equal(await readFile(join(home, ...newRel.split('/')), 'utf8'), body, newRel)
    assert.equal(await readFile(join(home, ...oldRel.split('/')), 'utf8'), body, `${oldRel} 旧文件应保留`)
  }
  assert.equal((await readFile(temp, 'utf8')), '')
  assert.equal((await readFile(hostLog, 'utf8')), 'host 自己的日志\n')
  assert.equal(existsSync(join(home, 'state', 'space-pack', 'migrations', 'home-v1.json')), true)
  assert.equal(existsSync(join(home, 'config', 'space-pack', 'logs')), false)
  assert.equal(existsSync(join(home, 'cache', 'space-pack', 'logs')), false)
})

test('完成标记使后续启动不再读旧目录；删掉新文件不会被旧副本复活', async (t) => {
  const home = await makeHome(t)
  await put(home, 'packs/model/packs.json', 'old\n')
  await put(home, 'logs/bind-command.log', 'old log\n')
  assert.equal(migrateLegacySpacePackHome(home).copied.length, 2)

  const migrated = join(home, 'config', 'space-pack', 'model', 'packs.json')
  await unlink(migrated)
  const second = migrateLegacySpacePackHome(home)
  assert.equal(second.status, 'already-migrated')
  assert.deepEqual(second.copied, [])
  assert.equal(existsSync(migrated), false)
  assert.equal(await readFile(join(home, 'packs', 'model', 'packs.json'), 'utf8'), 'old\n')

  // 新进程在新路径上写过数据后，旧文件即便不同也只是遗留副本，不再导入。
  await put(home, 'packs/model/packs.json', 'new path deleted by user\n')
  await put(home, 'config/space-pack/model/packs.json', 'fresh new data\n')
  assert.equal(migrateLegacySpacePackHome(home).status, 'already-migrated')
  assert.equal(await readFile(migrated, 'utf8'), 'fresh new data\n')
})

test('新路径已有不同内容：不覆盖，记冲突；同字节记已有；其余照常迁移', async (t) => {
  const home = await makeHome(t)
  await put(home, 'packs/mcp/servers.json', 'old servers\n')
  await put(home, 'config/space-pack/mcp/servers.json', 'new servers\n')
  await put(home, 'packs/skill/packs.json', 'same\n')
  await put(home, 'config/space-pack/skill/packs.json', 'same\n')
  await put(home, 'packs/model/packs.json', 'model old\n')

  const result = migrateLegacySpacePackHome(home)
  assert.equal(result.status, 'migrated')
  assert.deepEqual(result.conflicts, ['config/space-pack/mcp/servers.json'])
  assert.deepEqual(result.skippedExisting, ['config/space-pack/skill/packs.json'])
  assert.deepEqual(result.copied, ['config/space-pack/model/packs.json'])
  assert.equal(await readFile(join(home, 'config', 'space-pack', 'mcp', 'servers.json'), 'utf8'), 'new servers\n')
  assert.equal(await readFile(join(home, 'packs', 'mcp', 'servers.json'), 'utf8'), 'old servers\n')
  assert.equal(await readFile(join(home, 'config', 'space-pack', 'model', 'packs.json'), 'utf8'), 'model old\n')
})

test('中断后重跑：无标记时补缺，已有新文件算已有，最终写标记', async (t) => {
  const home = await makeHome(t)
  await put(home, 'packs/model/packs.json', 'one\n')
  await put(home, 'packs/mcp/diag.json', 'two\n')
  await put(home, 'state/space-pack/mcp/diag.json', 'two\n')
  // 模拟上次复制到一半：一份已到新位，另一份还没开始；没有完成标记。
  const result = migrateLegacySpacePackHome(home)
  assert.equal(result.status, 'migrated')
  assert.deepEqual(result.skippedExisting, ['state/space-pack/mcp/diag.json'])
  assert.deepEqual(result.copied, ['config/space-pack/model/packs.json'])
  assert.equal(await readFile(join(home, 'config', 'space-pack', 'model', 'packs.json'), 'utf8'), 'one\n')
  assert.equal(migrateLegacySpacePackHome(home).status, 'already-migrated')
})

test('没有旧数据时也写标记，返回 migrated 且无复制', async (t) => {
  const home = await makeHome(t)
  const result = migrateLegacySpacePackHome(home)
  assert.deepEqual(result, { status: 'migrated', copied: [], skippedExisting: [], conflicts: [] })
  assert.equal(existsSync(join(home, 'state', 'space-pack', 'migrations', 'home-v1.json')), true)
  assert.equal(existsSync(join(home, 'config')), false)
})
