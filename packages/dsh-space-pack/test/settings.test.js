import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  DEFAULT_DOMAINS,
  SETTINGS_VERSION,
  parseSettings,
  readSettings,
  serializeSettings,
  settingsPath,
  writeDomains,
} from '../lib/settings.js'

/** 隔离根：每个用例一套，绝不碰真实 $DSH_HOME。 */
async function tempRoot() {
  return await mkdtemp(join(tmpdir(), 'space-settings-'))
}

test('路径落在 $DSH_HOME/config/space-pack/space/settings.json', async () => {
  const home = await tempRoot()
  assert.equal(settingsPath({ home }), join(home, 'config', 'space-pack', 'space', 'settings.json'))
})

test('文件缺席时全开，且不产生 warning', async () => {
  const home = await tempRoot()
  const { settings, warnings } = await readSettings({ home })
  assert.deepEqual(warnings, [])
  assert.deepEqual(settings.domains, DEFAULT_DOMAINS)
  assert.equal(settings.version, SETTINGS_VERSION)
})

test('坏 JSON 退回全开并给 warning，且不被覆盖写', async () => {
  const home = await tempRoot()
  const file = settingsPath({ home })
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '{ 坏掉的 JSON')

  const read = await readSettings({ home })
  assert.deepEqual(read.settings.domains, DEFAULT_DOMAINS)
  assert.equal(read.warnings.length, 1)

  // 拒写：文件原样保留，用户手写的内容不会被一次面板点击抹掉。
  const written = await writeDomains({ skill: false }, { home })
  assert.equal(written.warnings.length, 1)
  assert.equal(await readFile(file, 'utf8'), '{ 坏掉的 JSON')
})

test('写指定的域，其余保持原值；写后读回一致', async () => {
  const home = await tempRoot()
  await writeDomains({ skill: false, mcp: false }, { home })
  const back = await readSettings({ home })
  assert.equal(back.settings.domains.skill, false)
  assert.equal(back.settings.domains.mcp, false)
  assert.equal(back.settings.domains.model, true)
  assert.equal(back.settings.domains.plugin, true)
  assert.deepEqual(back.warnings, [])
})

test('未知域键被忽略，写盘只留四个已知域', async () => {
  const home = await tempRoot()
  await writeDomains({ skill: false, 'future-domain': false }, { home })
  const text = await readFile(settingsPath({ home }), 'utf8')
  const parsed = JSON.parse(text)
  assert.deepEqual(Object.keys(parsed.domains).sort(), ['mcp', 'model', 'plugin', 'skill'])
})

test('parseSettings 只认布尔值，字符串与数字不生效', () => {
  const { settings } = parseSettings(
    JSON.stringify({ version: 2, domains: { model: 'yes', skill: 0, mcp: false, plugin: true } }),
  )
  assert.equal(settings.version, 2)
  assert.equal(settings.domains.model, true)
  assert.equal(settings.domains.skill, true)
  assert.equal(settings.domains.mcp, false)
  assert.equal(settings.domains.plugin, true)
})

test('序列化带 version、键序固定、以换行结尾', () => {
  const text = serializeSettings({ version: SETTINGS_VERSION, domains: { model: true, skill: false, mcp: true, plugin: false } })
  assert.equal(
    text,
    JSON.stringify({ version: SETTINGS_VERSION, domains: { model: true, skill: false, mcp: true, plugin: false } }, null, 2) + '\n',
  )
})

test('没有变化时不重写文件（避免无意义的时间戳漂移）', async () => {
  const home = await tempRoot()
  await writeDomains({ plugin: false }, { home })
  const first = await readFile(settingsPath({ home }), 'utf8')
  await writeDomains({ plugin: false }, { home })
  const second = await readFile(settingsPath({ home }), 'utf8')
  assert.equal(first, second)
})
