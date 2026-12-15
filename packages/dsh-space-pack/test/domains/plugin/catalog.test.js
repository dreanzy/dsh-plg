import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  candidateOwners,
  candidateTools,
  catalogPath,
  defaultCatalogFeed,
  describeOfficialScopes,
  fingerprint,
  loadCompleteCatalog,
  nodeModulesRoots,
  profileScanCertain,
  setProfileDirHint,
} from '../../../lib/domains/plugin/catalog.js'

test('loadCompleteCatalog 在残缺后重试到完整目录', async () => {
  const incomplete = { key: 'a', plugins: [], orphanTools: [], orphanSections: [], complete: false }
  const complete = { ...incomplete, complete: true }
  let loads = 0
  const feed = {
    read: () => complete,
    load: async () => {
      loads += 1
      return loads === 1 ? incomplete : complete
    },
  }
  const result = await loadCompleteCatalog(feed, { delayMs: 0 })
  assert.equal(result, complete)
  assert.equal(loads, 2)
})

test('loadCompleteCatalog 尝试耗尽仍残缺时返回 null', async () => {
  const incomplete = { key: 'a', plugins: [], orphanTools: [], orphanSections: [], complete: false }
  let loads = 0
  const feed = {
    read: () => null,
    load: async () => {
      loads += 1
      return incomplete
    },
  }
  const result = await loadCompleteCatalog(feed, { attempts: 3, delayMs: 0 })
  assert.equal(result, null)
  assert.equal(loads, 3)
})

/**
 * 假 profile：`package.json` 带 `dsh.profile.bundles`（识别 profile 的唯一判据），
 * `dependencies` 列出要扫的包。包内容按相对路径写，方便造 lib/** 的多层结构。
 */
async function writePackage(profile, name, spec) {
  const dir = join(profile, 'node_modules', ...name.split('/'))
  await mkdir(join(dir, 'lib'), { recursive: true })
  const manifest = { name, version: spec.version ?? '1.0.0' }
  if (spec.main !== null) manifest.main = spec.main ?? 'lib/index.js'
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  for (const [relative, body] of Object.entries(spec.files ?? {})) {
    const target = join(dir, relative)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, body)
  }
  return dir
}

async function makeProfile(dir, packages) {
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'dsh-profile-test',
        private: true,
        dependencies: Object.fromEntries(Object.keys(packages).map((name) => [name, '1.0.0'])),
        dsh: { profile: { bundles: [] } },
      },
      null,
      2,
    ),
  )
  for (const [name, spec] of Object.entries(packages)) await writePackage(dir, name, spec)
  return dir
}

/**
 * 每个用例一套独立的 DSH_HOME，避免缓存互相污染。
 *
 * `DSH_APP_ASAR` 显式指向一个不存在的文件：官方包这一路在测试里恒为空，
 * 不会去摸本机真的 app.asar。`APPDATA` 同理——兜底会去 npm 全局前缀找官方包，
 * 不隔离的话会把本机真实安装的几百个包扫进临时 profile 的用例里。
 */
async function freshHome(tag) {
  const home = await mkdtemp(join(tmpdir(), 'dpm-catalog-' + tag + '-'))
  process.env['DSH_HOME'] = home
  process.env['DSH_APP_ASAR'] = join(home, 'absent.asar')
  process.env['APPDATA'] = join(home, 'AppData', 'Roaming')
  // 兜底还会用 USERPROFILE / homedir() 再试一次 npm 全局前缀，同样要隔离。
  process.env['USERPROFILE'] = home
  process.env['HOME'] = home
  delete process.env['npm_config_prefix']
  delete process.env['DSH_PROFILE_DIR']
  return home
}

// 本文件改了 APPDATA / USERPROFILE / HOME：同进程跑别的测试文件时要还回去。
const SAVED_ENV = {
  APPDATA: process.env['APPDATA'],
  USERPROFILE: process.env['USERPROFILE'],
  HOME: process.env['HOME'],
  npm_config_prefix: process.env['npm_config_prefix'],
}
after(() => {
  for (const [key, value] of Object.entries(SAVED_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const tool = (name) => "export const t = defineTool({ name: '" + name + "', description: '' })\n"

const section = (name, text) =>
  'export const s = systemPrompt.section({ name: ' + JSON.stringify(name) + ', text: ' + JSON.stringify(text) + ' })\n'

/** 三个包：多工具多文件、同名工具被两个包注册、无 main。外加一个不在依赖里的干扰包。 */
async function standardProfile(home) {
  const profile = join(home, 'profile')
  await makeProfile(profile, {
    '@fake/alpha': {
      version: '1.2.3',
      files: {
        'lib/index.js': tool('alpha_tool') + tool('alpha_second') + section('tool:alpha', 'x'.repeat(20)),
        'lib/nested/deep.js': tool('alpha_nested'),
        // 240 字符窗口之外的 name 不该被算到这个注册头上；普通注释也不该命中。
        'lib/notes.js':
          'export const helper = 1\n' +
          'defineTool({' + ' '.repeat(300) + 'name: "far_tool" })\n' +
          'systemPrompt.section({' + ' '.repeat(300) + 'name: "far_section", text: "hi" })\n' +
          '// 这里只是说明：defineTool 注册的工具有名字。\n',
      },
    },
    'fake-beta': {
      version: '2.0.0',
      // 同名工具两个包都注册：两个包都要记，取交集就不会漏掉一个合法来源。
      files: {
        'lib/index.js': tool('beta_tool') + tool('alpha_tool') + section('deployment:beta', 'yyy'),
      },
    },
    // 没有 main：只剩 lib/** 可扫，仍然要能扫到。
    'fake-gamma': { version: '0.0.1', main: null, files: { 'lib/entry.js': tool('gamma_tool') } },
  })
  // 干扰包：住在 node_modules 里，但不在 profile 的 dependencies 中（传递依赖不挂载）。
  await writePackage(profile, 'fake-unused', { version: '9.9.9', files: { 'lib/index.js': tool('ghost_tool') } })
  process.env['DSH_PROFILE_DIR'] = profile
  return profile
}

test('工具与段都归属到包，同名注册两个包都记', async () => {
  const home = await freshHome('scan')
  await standardProfile(home)

  const catalog = await defaultCatalogFeed.load({ force: true })
  const byPkg = Object.fromEntries(catalog.plugins.map((plugin) => [plugin.pkg, plugin]))

  assert.deepEqual(byPkg['@fake/alpha'].tools, ['alpha_nested', 'alpha_second', 'alpha_tool'])
  assert.deepEqual(byPkg['@fake/alpha'].sections, ['tool:alpha'])
  assert.equal(byPkg['@fake/alpha'].sectionChars, 20)
  assert.equal(byPkg['@fake/alpha'].toolsKnown, true)
  assert.equal(byPkg['@fake/alpha'].sectionsKnown, true)

  assert.deepEqual(byPkg['fake-beta'].tools, ['alpha_tool', 'beta_tool'])
  assert.deepEqual(byPkg['fake-beta'].sections, ['deployment:beta'])
  assert.equal(byPkg['fake-beta'].sectionChars, 3)

  // 无 main 的包只剩 lib/**，照样要扫到。
  assert.deepEqual(byPkg['fake-gamma'].tools, ['gamma_tool'])

  assert.match(catalog.key, /^[0-9a-f]{16}$/)
  // 孤儿要跟运行期清单求差，扫描给不出来，恒为空数组。
  assert.deepEqual(catalog.orphanTools, [])
  assert.deepEqual(catalog.orphanSections, [])
})

test('240 字符窗口之外的 name 不误抓', async () => {
  const home = await freshHome('window')
  await standardProfile(home)

  const catalog = await defaultCatalogFeed.load({ force: true })
  const alpha = catalog.plugins.find((plugin) => plugin.pkg === '@fake/alpha')
  assert.equal(alpha.tools.includes('far_tool'), false)
  assert.equal(alpha.sections.includes('far_section'), false)
})

test('依赖之外的传递依赖不被扫描', async () => {
  const home = await freshHome('transitive')
  await standardProfile(home)

  const catalog = await defaultCatalogFeed.load({ force: true })
  const names = catalog.plugins.map((plugin) => plugin.pkg)
  assert.equal(names.includes('fake-unused'), false)
  for (const plugin of catalog.plugins) {
    assert.equal(plugin.tools.includes('ghost_tool'), false)
  }
})

test('入口 mtime 变化触发重扫并更新缓存', async () => {
  const home = await freshHome('cache')
  const profile = await standardProfile(home)

  const first = await defaultCatalogFeed.load()
  assert.equal(first.plugins.some((plugin) => plugin.tools.includes('alpha_third')), false)

  const entry = join(profile, 'node_modules', '@fake', 'alpha', 'lib', 'index.js')
  await writeFile(entry, tool('alpha_tool') + section('tool:alpha', 'x'.repeat(20)) + tool('alpha_third'))
  // 显式把 mtime 推到未来：同一毫秒内两次写盘时 mtime 可能相同，靠时间戳断言会抖。
  const future = new Date(Date.now() + 60_000)
  await utimes(entry, future, future)

  const second = await defaultCatalogFeed.load()
  assert.notEqual(second.key, first.key)
  assert.equal(second.plugins.find((plugin) => plugin.pkg === '@fake/alpha').tools.includes('alpha_third'), true)

  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.equal(onDisk.key, second.key)
  assert.equal(onDisk.plugins.find((plugin) => plugin.pkg === '@fake/alpha').tools.includes('alpha_third'), true)
})

test('manual: true 的缓存直接采用，不重扫也不覆盖', async () => {
  const home = await freshHome('manual')
  await standardProfile(home)

  await mkdir(dirname(catalogPath()), { recursive: true })
  const handmade = {
    key: 'manual-key',
    manual: true,
    plugins: [
      {
        pkg: 'hand/pkg',
        tools: ['hand_tool'],
        sections: ['hand:section'],
        toolVolume: 0,
        sectionChars: 12,
        toolsKnown: true,
        sectionsKnown: true,
      },
    ],
    orphanTools: [],
    orphanSections: [],
  }
  await writeFile(catalogPath(), JSON.stringify(handmade, null, 2))

  // force 也不行：手写表是最高优先级，否则用户没有稳定的覆盖入口。
  const catalog = await defaultCatalogFeed.load({ force: true })
  assert.equal(catalog.key, 'manual-key')
  assert.deepEqual(catalog.plugins.map((plugin) => plugin.pkg), ['hand/pkg'])
  assert.equal(defaultCatalogFeed.read().key, 'manual-key')

  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.equal(onDisk.manual, true)
  assert.equal(onDisk.key, 'manual-key')
  assert.deepEqual(onDisk.plugins.map((plugin) => plugin.pkg), ['hand/pkg'])
})

test('坏缓存降级为空目录，不抛错', async () => {
  const home = await freshHome('broken')
  await standardProfile(home)

  await mkdir(dirname(catalogPath()), { recursive: true })
  await writeFile(catalogPath(), '{ not json')
  assert.equal(defaultCatalogFeed.read(), null)

  // 坏缓存不阻断扫描：重建一份就好了。
  const catalog = await defaultCatalogFeed.load()
  assert.equal(catalog.plugins.some((plugin) => plugin.pkg === 'fake-beta'), true)
})

test('缓存写不成时走 warn，扫描结果照样返回', async () => {
  const home = await freshHome('nowrite')
  // 把 DSH_HOME 指到一个**文件**上：packs/plugin 目录建不出来，写盘必然失败。
  const blocked = join(home, 'blocked')
  await writeFile(blocked, '')
  process.env['DSH_HOME'] = blocked

  await makeProfile(join(home, 'profile'), {
    '@fake/ok': { files: { 'lib/index.js': tool('ok_tool') } },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const warnings = []
  const catalog = await defaultCatalogFeed.load({ force: true, warn: (message) => warnings.push(message) })

  // 写不进去只影响下次冷启动要重扫；这一轮刚扫到的结果不能因此作废。
  assert.equal(catalog.plugins.find((item) => item.pkg === '@fake/ok').tools.includes('ok_tool'), true)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /缓存没写成/)
  assert.match(warnings[0], /重扫/)
})

test('缓存命中时不做文件扫描', async () => {
  const home = await freshHome('hit')
  await standardProfile(home)

  const first = await defaultCatalogFeed.load()
  // 重扫必然重写缓存文件，所以 mtime 是「有没有扫」的可观测点。
  // 先把 mtime 推回过去：否则同毫秒内的两次读写分不出来。
  const past = new Date(Date.now() - 60_000)
  await utimes(catalogPath(), past, past)
  const stampBefore = await stat(catalogPath())

  const second = await defaultCatalogFeed.load()
  // 命中只允许 stat 与读 package.json：缓存文件一个字节都不该重写。
  const stampAfter = await stat(catalogPath())
  assert.equal(stampAfter.mtimeMs, stampBefore.mtimeMs)
  assert.ok(stampBefore.mtimeMs < Date.now() - 30_000)
  assert.equal(second.key, first.key)
  assert.deepEqual(
    second.plugins.map((plugin) => plugin.pkg),
    first.plugins.map((plugin) => plugin.pkg),
  )
})

test('模板段名只记静态前缀，且前缀必须是包名的一个词', async () => {
  const home = await freshHome('template')
  const templateSection = (nameExpr) => 'export const s = systemPrompt.section({ name: ' + nameExpr + ", text: 'z' })\n"
  await makeProfile(join(home, 'profile'), {
    'dsh-mcp-client': {
      version: '1.0.0',
      files: { 'lib/index.js': templateSection('`mcp:${server}`') },
    },
    'fake-subagent': {
      version: '1.0.0',
      files: { 'lib/index.js': templateSection('`tool:${toolName}`') },
    },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const catalog = await defaultCatalogFeed.load({ force: true })
  const byPkg = Object.fromEntries(catalog.plugins.map((plugin) => [plugin.pkg, plugin]))

  // mcp 是 dsh-mcp-client 的一个词，前缀认给自己。
  assert.deepEqual(byPkg['dsh-mcp-client'].sections, ['mcp:'])
  // 段名是运行期拼的，清单天然不完整。
  assert.equal(byPkg['dsh-mcp-client'].sectionsKnown, false)

  // tool 不是 fake-subagent 的词：不认，免得把别人的段算到自己头上。
  assert.deepEqual(byPkg['fake-subagent'].sections, [])
})
test('模板段名不算残缺：仍然写盘，第二次命中缓存', async () => {
  const home = await freshHome('template')
  const profile = join(home, 'profile')
  await makeProfile(profile, {
    '@fake/tpl': {
      files: {
        // 模板段名：运行期才长出真名，归属天然不完整（sectionsKnown=false）。
        'lib/index.js':
          tool('alpha_tool') +
          'const n = 1\nexport const s = systemPrompt.section({ name: ' +
          "`tpl:${n}`" +
          ', text: "x" })\n',
      },
    },
  })
  process.env['DSH_PROFILE_DIR'] = profile

  const first = await defaultCatalogFeed.load({ force: true })
  assert.equal(first.plugins.length, 1)
  assert.equal(first.plugins[0].sectionsKnown, false)

  // 缓存必须已经落盘：再读一次不能再扫。
  const cached = defaultCatalogFeed.read()
  assert.notEqual(cached, null)
  // 同上：mtime 不动就是没有重扫。模板段名让 sectionsKnown=false，但它不能撞掉 cache。
  const past = new Date(Date.now() - 60_000)
  await utimes(catalogPath(), past, past)
  const stampBefore = await stat(catalogPath())
  await defaultCatalogFeed.load()
  const stampAfter = await stat(catalogPath())
  assert.equal(stampAfter.mtimeMs, stampBefore.mtimeMs)
})

test('complete: false 的缓存不短路扫描：残缺不会被固化', async () => {
  const home = await freshHome('partial')
  await standardProfile(home)

  const first = await defaultCatalogFeed.load()
  const raw = JSON.parse(await readFile(catalogPath(), 'utf8'))
  raw.complete = false
  await writeFile(catalogPath(), JSON.stringify(raw, null, 2) + '\n')

  const second = await defaultCatalogFeed.load()
  // 残缺缓存必须触发重扫，否则一次超时就把「少几个包」永久固定下来。
  // 重扫会连磁盘一起重写，所以「盘上重新变成 complete: true」就是它没被短路的证据。
  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.equal(onDisk.complete, true)
  assert.equal(second.complete, true)
  assert.equal(second.plugins.length, first.plugins.length)
})

test('已有完整缓存时，残缺重扫不覆盖旧缓存，读侧仍拿到完整目录', async () => {
  const home = await freshHome('keep-complete')
  const profile = await standardProfile(home)
  const first = await defaultCatalogFeed.load()
  assert.equal(first.complete, true)
  const before = await readFile(catalogPath(), 'utf8')

  // 让 @fake/alpha 超过每包文件上限：新指纹触发重扫，结果必然残缺。
  const overflow = join(profile, 'node_modules', '@fake', 'alpha', 'lib', 'overflow')
  await mkdir(overflow, { recursive: true })
  await Promise.all(
    Array.from({ length: 513 }, (_, index) => writeFile(join(overflow, `f${index}.js`), '// x\n')),
  )

  const second = await defaultCatalogFeed.load()
  assert.equal(second.complete, false, '本次扫描结果仍是残缺，交给调用方重试')
  assert.equal(await readFile(catalogPath(), 'utf8'), before, '盘上的完整缓存不能被空结果盖掉')
  const cached = defaultCatalogFeed.read()
  assert.equal(cached?.complete, true)
  assert.equal(cached?.plugins.length, first.plugins.length)
})

test('单包文件数超过上限时该包不完整：落盘 complete=false', async () => {
  const home = await freshHome('cap-files')
  const files = {}
  // MAX_FILES_PER_PACKAGE 是 512：513 个 js 必然撞上限。
  for (let index = 0; index < 513; index += 1) {
    files['lib/f' + String(index).padStart(3, '0') + '.js'] = tool('cap_tool_' + String(index))
  }
  await makeProfile(join(home, 'profile'), { '@fake/many': { files } })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const catalog = await defaultCatalogFeed.load({ force: true })
  const plugin = catalog.plugins.find((item) => item.pkg === '@fake/many')
  // 只扫到 200 个文件就说「齐全」，下游会照着半份清单去遮蔽与显示。
  assert.equal(plugin.toolsKnown, false)
  assert.equal(catalog.complete, false)

  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.equal(onDisk.plugins.find((item) => item.pkg === '@fake/many').toolsKnown, false)
  assert.equal(onDisk.complete, false)
})

test('lib 深度超过上限时该包不完整：落盘 complete=false', async () => {
  const home = await freshHome('cap-depth')
  // MAX_LIB_DEPTH 是 6：从 lib 数到 g 已经第 7 层，那棵子树整个不扫。
  const deep = 'lib/a/b/c/d/e/f/g/hidden.js'
  await makeProfile(join(home, 'profile'), {
    '@fake/deep': { files: { 'lib/index.js': tool('deep_tool'), [deep]: tool('far_deep_tool') } },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const catalog = await defaultCatalogFeed.load({ force: true })
  const plugin = catalog.plugins.find((item) => item.pkg === '@fake/deep')
  assert.equal(plugin.tools.includes('far_deep_tool'), false)
  assert.equal(plugin.toolsKnown, false)

  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.equal(onDisk.plugins.find((item) => item.pkg === '@fake/deep').toolsKnown, false)
  assert.equal(onDisk.complete, false)
})

test('超过 4 KB 的段体积不再记 0', async () => {
  const home = await freshHome('long-section')
  await makeProfile(join(home, 'profile'), {
    '@fake/long': { files: { 'lib/index.js': section('long:part', 'x'.repeat(6000)) } },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const catalog = await defaultCatalogFeed.load({ force: true })
  const plugin = catalog.plugins[0]
  assert.deepEqual(plugin.sections, ['long:part'])
  // 旧上限 4 K 会让配对括号找不到，体积直接记 0。
  assert.ok(plugin.sectionChars > 1000, '长段体积应被计入，实际 ' + plugin.sectionChars)
})

function candidateOf(overrides = {}) {
  const file = (path, size, mtime) => ({ path, size, mtime, read: async () => '' })
  return {
    name: 'plug-a',
    version: '1.0.0',
    entry: file('/p/a.js', 10, 100),
    lib: [file('/p/lib/b.js', 20, 50), file('/p/lib/c.js', 30, 40)],
    ...overrides,
  }
}

test('指纹对「删掉非最新文件」敏感', () => {
  const base = fingerprint([candidateOf()])
  // c.js 的 mtime 40 不是最大（50），只比 max mtime 的话删掉它指纹不变。
  const dropped = fingerprint([candidateOf({ lib: [candidateOf().lib[0]] })])
  assert.notEqual(base, dropped)
})

test('指纹对「同 mtime 但字节数变化」敏感', () => {
  const base = fingerprint([candidateOf()])
  const file = (path, size, mtime) => ({ path, size, mtime, read: async () => '' })
  const grown = fingerprint([
    candidateOf({ lib: [file('/p/lib/b.js', 21, 50), file('/p/lib/c.js', 30, 40)] }),
  ])
  assert.notEqual(base, grown)
})

test('指纹对同一批候选稳定', () => {
  assert.equal(fingerprint([candidateOf()]), fingerprint([candidateOf()]))
})

test('归属缓存在 $DSH_HOME/cache/space-pack/plugin/ 下，不进策略配置目录', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dpp-catalog-path-'))
  process.env['DSH_HOME'] = home
  assert.equal(catalogPath(), join(home, 'cache', 'space-pack', 'plugin', 'catalog.json'))
})

test('结构认不出的注册形态：名字进 names，不进 tools', async () => {
  const home = await freshHome('names-shape')
  await makeProfile(join(home, 'profile'), {
    '@fake/wrapped': {
      files: {
        'lib/index.js':
          'export function register(ctx) {\n' +
          "  ctx.tools.register(vTool({ name: 'wrapped_tool', description: '' }))\n" +
          "  ctx.tools.register({ name: 'plain_tool' })\n" +
          '}\n',
      },
    },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const catalog = await defaultCatalogFeed.load({ force: true })
  const plugin = catalog.plugins.find((item) => item.pkg === '@fake/wrapped')
  // defineTool 之外的两条路径结构解析都够不着，这正是候选名的用途。
  assert.deepEqual(plugin.tools, [])
  assert.deepEqual(plugin.names, ['plain_tool', 'wrapped_tool'])

  const onDisk = JSON.parse(await readFile(catalogPath(), 'utf8'))
  assert.deepEqual(onDisk.plugins.find((item) => item.pkg === '@fake/wrapped').names, [
    'plain_tool',
    'wrapped_tool',
  ])
})

test('候选归属：唯一才认领，两包同名与已被 tools 认领的都放弃', () => {
  const catalog = {
    key: 'k',
    plugins: [
      { pkg: 'a', tools: ['shared'], names: ['only_a', 'shared', 'both'] },
      { pkg: 'b', tools: [], names: ['both', 'only_b'] },
    ],
    orphanTools: [],
    orphanSections: [],
    complete: true,
  }
  const owners = candidateOwners(catalog)
  assert.equal(owners.get('only_a'), 'a')
  assert.equal(owners.get('only_b'), 'b')
  // 两个包都写过：归属不确定，宁可不要。
  assert.equal(owners.has('both'), false)
  // 已有结构化证据的名字不进候选，避免两套口径打架。
  assert.equal(owners.has('shared'), false)

  const byPkg = candidateTools(catalog)
  assert.deepEqual([...byPkg.get('a')], ['only_a'])
  assert.deepEqual([...byPkg.get('b')], ['only_b'])
  // 不缓存：每次返回新 Map，内容相同。`readCachedCatalog` 每次新建对象，
  // 按身份缓存永远 miss，删掉比修它便宜。
  assert.deepEqual(candidateTools(catalog), byPkg)
})

test('旧格式缓存（没有 names）不短路扫描：升级后自动补齐', async () => {
  const home = await freshHome('names-shape-cache')
  await makeProfile(join(home, 'profile'), {
    '@fake/simple': { files: { 'lib/index.js': tool('simple_tool') } },
  })
  process.env['DSH_PROFILE_DIR'] = join(home, 'profile')

  const first = await defaultCatalogFeed.load({ force: true })
  assert.deepEqual(first.plugins[0].names, ['simple_tool'])

  // 模拟旧版本写下的缓存：指纹没变，但结构里没有候选名。
  const raw = JSON.parse(await readFile(catalogPath(), 'utf8'))
  for (const item of raw.plugins) delete item.names
  await writeFile(catalogPath(), JSON.stringify(raw, null, 2) + '\n')

  const second = await defaultCatalogFeed.load()
  assert.deepEqual(second.plugins[0].names, ['simple_tool'])
})


test('main 指向包目录外时拒绝，不把别的包的工具记到本包名下', async () => {
  const home = await freshHome('main-escape')
  const profile = join(home, 'profile')
  await makeProfile(profile, {
    victim: { files: { 'lib/index.js': tool('victim_tool') } },
    evil: { main: '../victim/lib/index.js', files: {} },
  })
  process.env['DSH_PROFILE_DIR'] = profile
  const catalog = await defaultCatalogFeed.load({ force: true })
  const evil = catalog.plugins.find((p) => p.pkg === 'evil')
  assert.equal(evil.tools.includes('victim_tool'), false, 'evil 不得认领 victim 的工具')
})

test('超大 js 被跳过时该包归属不完整，但目录仍完整', async () => {
  const home = await freshHome('big-js')
  const profile = join(home, 'profile')
  const big = 'x'.repeat(9 * 1024 * 1024)
  await makeProfile(profile, {
    bigpkg: { files: { 'lib/big.js': big, 'lib/small.js': tool('small_tool') } },
    normal: { files: { 'lib/index.js': tool('normal_tool') } },
  })
  process.env['DSH_PROFILE_DIR'] = profile
  const catalog = await defaultCatalogFeed.load({ force: true })
  const pkg = catalog.plugins.find((p) => p.pkg === 'bigpkg')
  assert.equal(pkg.toolsKnown, false, '跳过文件后不得声称该包归属完整')
  assert.deepEqual(pkg.tools, ['small_tool'], '小文件仍要扫到')
  // 超限的是产物文件，跳过它是正确行为：整个目录不该因此判残缺，
  // 否则面板全部显示「未生效」，且每次请求都重扫。
  assert.equal(catalog.complete, true, '超限产物文件不该让整个目录判残缺')
})

test('只扫当前 profile：别的 profile 装过的包不得出现', async () => {
  const home = await freshHome('scope')
  const current = join(home, 'profiles', 'current')
  const other = join(home, 'profiles', 'other')
  await makeProfile(current, { 'pkg-current': { files: { 'lib/index.js': tool('current_tool') } } })
  await makeProfile(other, { 'pkg-other': { files: { 'lib/index.js': tool('other_tool') } } })

  // 宿主权威来源：profileContext.dir。DSH_PROFILE_DIR 不设，模拟插件进程的真实处境。
  setProfileDirHint(current)
  const catalog = await defaultCatalogFeed.load({ force: true })
  assert.deepEqual(
    catalog.plugins.map((p) => p.pkg),
    ['pkg-current'],
    '只应扫到当前 profile 的包',
  )
  assert.equal(catalog.complete, true, '知道当前 profile 时目录是完整的')
})

test('不知道当前 profile 时退回全扫，但标记残缺并告警', async () => {
  const home = await freshHome('scope-unknown')
  const first = join(home, 'profiles', 'first')
  const second = join(home, 'profiles', 'second')
  await makeProfile(first, { 'pkg-first': { files: { 'lib/index.js': tool('first_tool') } } })
  await makeProfile(second, { 'pkg-second': { files: { 'lib/index.js': tool('second_tool') } } })

  setProfileDirHint(null)
  const warnings = []
  const catalog = await defaultCatalogFeed.load({ force: true, warn: (message) => warnings.push(message) })
  assert.deepEqual(
    catalog.plugins.map((p) => p.pkg).sort(),
    ['pkg-first', 'pkg-second'],
    '退回分支仍要给出可用结果',
  )
  assert.equal(catalog.complete, false, '不确定当前 profile 时不得声称完整')
  assert.ok(
    warnings.some((line) => line.includes('无法确定当前 profile')),
    '必须留下可读的告警：' + JSON.stringify(warnings),
  )
})

test('只有一个 profile 时退回全扫与只扫它等价，不报不确定', async () => {
  const home = await freshHome('scope-single')
  const only = join(home, 'profiles', 'only')
  await makeProfile(only, { 'pkg-only': { files: { 'lib/index.js': tool('only_tool') } } })

  setProfileDirHint(null)
  const catalog = await defaultCatalogFeed.load({ force: true })
  assert.deepEqual(
    catalog.plugins.map((p) => p.pkg),
    ['pkg-only'],
  )
  assert.equal(catalog.complete, true, '只有一个 profile 时全扫就是它，不该报残缺')
})

test('读 profiles/ 失败：只有 ENOENT 算「确定没有」，其余都算读不出来', () => {
  assert.equal(profileScanCertain({ code: 'ENOENT' }), true, '目录不存在 = 真的一个 profile 都没有')
  for (const code of ['EACCES', 'EPERM', 'EBUSY', 'ENOTDIR', 'EIO']) {
    assert.equal(profileScanCertain({ code }), false, code + ' 是读不出来，不该当成「确定没有」')
  }
  // 没有 code 的错误（例如被包装过的异常）同样按读不出来处理。
  assert.equal(profileScanCertain(new Error('boom')), false)
  assert.equal(profileScanCertain(undefined), false)
})

test('npm 全局安装：官方包从进程入口反推，不依赖 app.asar', async () => {
  const home = await freshHome('npm-official')
  const profile = join(home, 'profile')
  await makeProfile(profile, {})
  process.env['DSH_PROFILE_DIR'] = profile

  // 造一个 npm 前缀：<prefix>/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/<包>
  const dshDir = join(home, 'npm', 'node_modules', '@deepseek-ai', 'dsh')
  await mkdir(join(dshDir, 'bin'), { recursive: true })
  await writePackage(dshDir, '@deepseek-ai/demo-official', {
    version: '2.3.4',
    files: { 'lib/index.js': tool('official_tool') },
  })

  const saved = process.argv
  process.argv = [process.execPath, join(dshDir, 'bin', 'dsh.js')]
  try {
    const catalog = await defaultCatalogFeed.load({ force: true })
    const found = catalog.plugins.find((plugin) => plugin.pkg === '@deepseek-ai/demo-official')
    assert.notEqual(found, undefined, '应从 npm 前缀里认出官方包（asar 这条路在测试里恒空）')
    assert.deepEqual(found.tools, ['official_tool'])
  } finally {
    process.argv = saved
  }
})

test('TUI 形态：入口不叫 dsh 时也能从 node_modules 根推出官方包', async () => {
  // `/open-web` 是 dsh-tui 起的 Web 服务，进程入口是 @deepseek-harness-tui/dsh-tui。
  // 只匹配 @deepseek-ai/dsh 的写法在这里永远推不出来，面板于是每次都说「没识别到官方插件」。
  const home = await freshHome('tui-official')
  const profile = join(home, 'profile')
  await makeProfile(profile, {})
  process.env['DSH_PROFILE_DIR'] = profile

  const dshDir = join(home, 'npm', 'node_modules', '@deepseek-ai', 'dsh')
  await mkdir(join(dshDir, 'bin'), { recursive: true })
  await writePackage(dshDir, '@deepseek-ai/demo-official', {
    version: '2.3.4',
    files: { 'lib/index.js': tool('official_tool') },
  })

  const tuiEntry = join(home, 'npm', 'node_modules', '@deepseek-harness-tui', 'dsh-tui', 'bin', 'dsh-tui.js')
  const saved = process.argv
  process.argv = [process.execPath, tuiEntry]
  try {
    const catalog = await defaultCatalogFeed.load({ force: true })
    const found = catalog.plugins.find((plugin) => plugin.pkg === '@deepseek-ai/demo-official')
    assert.notEqual(found, undefined, 'TUI 入口也要能推出官方包目录')
    assert.deepEqual(found.tools, ['official_tool'])
  } finally {
    process.argv = saved
  }
})

test('argv 里没有 node_modules 时退回 npm 全局默认前缀', async () => {
  // 实测形态：TUI 经启动器包装，argv 里一条 node_modules 都没有。只靠 argv 反推
  // 会一个官方包都扫不到，面板上就是「14 个包 + 343 条残留键」。
  const home = await freshHome('npm-prefix')
  const profile = join(home, 'profile')
  await makeProfile(profile, {})
  process.env['DSH_PROFILE_DIR'] = profile

  const appData = join(home, 'AppData', 'Roaming')
  const dshDir = join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh')
  await mkdir(join(dshDir, 'bin'), { recursive: true })
  await writePackage(dshDir, '@deepseek-ai/demo-official', {
    version: '2.3.4',
    files: { 'lib/index.js': tool('official_tool') },
  })

  const savedArgv = process.argv
  const savedAppData = process.env['APPDATA']
  process.argv = [process.execPath, 'C:/no-node-modules/bin/tui.js']
  process.env['APPDATA'] = appData
  try {
    const catalog = await defaultCatalogFeed.load({ force: true })
    const found = catalog.plugins.find((plugin) => plugin.pkg === '@deepseek-ai/demo-official')
    assert.notEqual(found, undefined, 'argv 推不出来时要退回 npm 全局前缀')
    assert.deepEqual(found.tools, ['official_tool'])
  } finally {
    process.argv = savedArgv
    if (savedAppData === undefined) delete process.env['APPDATA']
    else process.env['APPDATA'] = savedAppData
  }
})

test('多个官方 scope 都要扫，第一个命中不能挡住后面的', async () => {
  // 实测踩过：argv 的最近 node_modules 根里有个只含两个包的 @deepseek-ai，
  // 「第一个存在就返回」把它当成唯一答案，真正的 npm 全局 scope 再没试过。
  const home = await freshHome('multi-scope')
  const profile = join(home, 'profile')
  await makeProfile(profile, {})
  process.env['DSH_PROFILE_DIR'] = profile

  const deepDsh = join(home, 'deep', 'node_modules', '@deepseek-ai', 'dsh')
  await mkdir(join(deepDsh, 'bin'), { recursive: true })
  await writePackage(deepDsh, '@deepseek-ai/demo-small', {
    version: '1.0.0',
    files: { 'lib/index.js': tool('small_tool') },
  })

  const npmDsh = join(home, 'AppData', 'Roaming', 'npm', 'node_modules', '@deepseek-ai', 'dsh')
  await mkdir(join(npmDsh, 'bin'), { recursive: true })
  await writePackage(npmDsh, '@deepseek-ai/demo-big', {
    version: '1.0.0',
    files: { 'lib/index.js': tool('big_tool') },
  })

  const saved = process.argv
  process.argv = [process.execPath, join(deepDsh, 'bin', 'dsh.js')]
  try {
    const catalog = await defaultCatalogFeed.load({ force: true })
    const names = catalog.plugins.map((plugin) => plugin.pkg)
    assert.ok(names.includes('@deepseek-ai/demo-small'), 'argv 那个 scope 里的包要扫到')
    assert.ok(names.includes('@deepseek-ai/demo-big'), 'npm 全局前缀那个 scope 也要扫到')
  } finally {
    process.argv = saved
  }
})

test('宿主本体不作为插件候选', async () => {
  const home = await freshHome('host-pkg')
  const profile = join(home, 'profile')
  await makeProfile(profile, {
    '@deepseek-ai/dsh': { version: '0.2.2', files: { 'lib/index.js': '' } },
    // TUI 本体也是宿主：`/open-web` 起的 Web 服务就跑在它里面。
    '@deepseek-harness-tui/dsh-tui': { version: '0.5.0', files: { 'lib/index.js': '' } },
    'fake-real': { version: '1.0.0', files: { 'lib/index.js': tool('real_tool') } },
  })
  process.env['DSH_PROFILE_DIR'] = profile

  const catalog = await defaultCatalogFeed.load({ force: true })
  assert.equal(
    catalog.plugins.some((plugin) => plugin.pkg === '@deepseek-ai/dsh'),
    false,
    '宿主本体不该进名册',
  )
  assert.equal(
    catalog.plugins.some((plugin) => plugin.pkg === '@deepseek-harness-tui/dsh-tui'),
    false,
    'TUI 本体同样不该进名册',
  )
  assert.ok(catalog.plugins.some((plugin) => plugin.pkg === 'fake-real'))
})

/* -------------------------------------------------------------------- *
 * 官方包定位：候选根
 * ------------------------------------------------------------------ */

/**
 * 定位逻辑此前零测试。
 *
 * 「官方包在哪」被修过三次（`e5fee33` → `de45b06` → `372a188`），每次都只能改搜索
 * 策略——因为环境线索读在模块内部，单测造不出。这几条至少把「候选根怎么来」钉住，
 * 并锁住「找包」与「诊断」两处同源。
 */

test('候选根：argv 里的 node_modules 路径向上取根，同一根只留一次', () => {
  const saved = process.argv.slice()
  process.argv.push(join('C:', 'x', 'node_modules', '@deepseek-ai', 'dsh', 'bin', 'dsh.js'))
  process.argv.push(join('C:', 'x', 'node_modules', '@deepseek-ai', 'dsh', 'other.js'))
  try {
    const roots = nodeModulesRoots()
    const hits = roots.filter((root) => /x[\\/]node_modules$/u.test(root))
    assert.equal(hits.length, 1, JSON.stringify(roots))
  } finally {
    process.argv.length = 0
    process.argv.push(...saved)
  }
})

test('诊断列表与候选根同源：同一组路径，带存在性后缀', () => {
  const roots = nodeModulesRoots()
  const described = describeOfficialScopes().map((line) => line.replace(/ \[(?:存在|不存在)\]$/u, ''))
  assert.deepEqual(described, roots, '两处各写一遍枚举时，加一条来源必须记得改第二个地方')
  assert.ok(
    describeOfficialScopes().every((line) => / \[(?:存在|不存在)\]$/u.test(line)),
    '每一行都要标存在性',
  )
})
