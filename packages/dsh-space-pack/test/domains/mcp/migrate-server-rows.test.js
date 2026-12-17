import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../../../..')
const script = path.join(repoRoot, 'scripts', 'migrate-mcp-to-server-rows.mjs')
const tmpBase = path.join(repoRoot, '.tmp', 'mcp-server-rows-test')

const SERVER_PLUGIN = '@deepseek-ai/dsh-mcp-manager/server'

async function loadYaml() {
  const candidates = []
  try { candidates.push(createRequire(import.meta.url).resolve('yaml')) } catch { /* 仓库没有，尝试 DSH 安装目录 */ }
  if (process.env.DSH_INSTALL_DIR) {
    try { candidates.push(createRequire(path.join(process.env.DSH_INSTALL_DIR, 'package.json')).resolve('yaml')) } catch { /* 下一条 */ }
  }
  if (process.env.APPDATA) {
    try { candidates.push(createRequire(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')).resolve('yaml')) } catch { /* 下一条 */ }
  }
  for (const candidate of [...new Set(candidates)]) {
    const mod = await import(pathToFileURL(candidate).href)
    if (mod && typeof mod.parseDocument === 'function') return mod
  }
  throw new Error('测试无法加载 yaml 库：请确认 DSH_INSTALL_DIR 指向带 node_modules/yaml 的安装目录')
}

const yaml = await loadYaml()

/** 从 DSH 安装目录加载官方 profile patch 解析与组合函数；找不到时返回 null（测试退化为 yaml 结构断言）。 */
async function loadDshPatchTools() {
  const dirs = []
  if (process.env.DSH_INSTALL_DIR) dirs.push(process.env.DSH_INSTALL_DIR)
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'))
  for (const dir of dirs) {
    try {
      const mod = await import(pathToFileURL(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js')).href)
      if (typeof mod.loadOverlayPatches === 'function' && typeof mod.composeEntries === 'function') return mod
    } catch { /* 尝试下一个来源 */ }
  }
  return null
}

const dshTools = await loadDshPatchTools()

function makeHome(t) {
  fs.mkdirSync(tmpBase, { recursive: true })
  const home = fs.mkdtempSync(path.join(tmpBase, 'case-'))
  t.after(() => { fs.rmSync(home, { recursive: true, force: true }) })
  return home
}

function writeRel(home, rel, content) {
  const abs = path.join(home, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return abs
}

function childEnv() {
  const env = { ...process.env }
  for (const key of ['DSH_HOME', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL', 'DSH_SHELL']) delete env[key]
  return env
}

function runRaw(args, extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...childEnv(), ...extraEnv },
    cwd: repoRoot,
    timeout: 30000,
  })
}

function runCli(home, args = []) {
  return runRaw(['--profile', 'web', '--home', home, ...args])
}

function snap(root) {
  const out = {}
  if (!fs.existsSync(root)) return out
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name)
      const rel = path.relative(root, abs).split(path.sep).join('/')
      if (entry.isDirectory()) {
        out[`${rel}/`] = 'dir'
        walk(abs)
      } else if (entry.isFile()) {
        out[rel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')
      }
    }
  }
  walk(root)
  return out
}

function readYamlFile(file) {
  const text = fs.readFileSync(file, 'utf8')
  const doc = yaml.parseDocument(text)
  assert.equal(doc.errors.length, 0, `YAML 解析失败：${file}`)
  return { doc, js: doc.toJS(), text }
}

function backupDirFrom(stdout) {
  const match = /^备份目录：(.+)$/m.exec(stdout)
  assert.ok(match, 'apply 输出应包含「备份目录：」行')
  return match[1].trim()
}

// 哨兵：任何原值都不允许出现在清单/错误输出中（包括 URL、命令、参数、env、headers、cwd 与凭据值/引用名）。
const SENTINELS = [
  'alpha-command-SENTINEL',
  'ARG_SENTINEL',
  'ENV_SENTINEL_ALPHA',
  'cwd-SENTINEL-alpha',
  'URL_SENTINEL_BETA',
  'HEADER_SENTINEL_BETA',
  'URL_SENTINEL_GAMMA',
  'BETA_OAUTH',
  'ALPHA_TOKEN',
  'BETA_AUTH',
  'ALPHA_CREDENTIAL_SENTINEL',
  'BETA_CREDENTIAL_SENTINEL',
  '${credential:',
  'https://example.invalid',
  'Bearer ',
]

const CREDENTIALS_TEXT = [
  '# 凭据夹具：迁移不得读取或改写',
  'version: 1',
  'refs:',
  '  ALPHA_TOKEN: ALPHA_CREDENTIAL_SENTINEL',
  '  BETA_AUTH: BETA_CREDENTIAL_SENTINEL',
  '',
].join('\n')

const FIXTURE_PATCH = [
  '# 文件头注释：迁移后保留',
  '- id: ui-theme',
  '  config:',
  '    theme: dark',
  '',
  '# MCP',
  '- id: mcp-manager',
  '  name: "@deepseek-ai/dsh-mcp-manager"',
  '  inject: [credentials]',
  '  config:',
  '    # 其它 config 字段注释',
  '    keepOption: keep-mcp-option',
  '    servers:',
  '      alpha:',
  '        transport: stdio',
  '        command: alpha-command-SENTINEL',
  "        args: ['--token', 'ARG_SENTINEL', '${credential:ALPHA_TOKEN}']",
  '        env:',
  "          TOKEN: '${credential:ALPHA_TOKEN}'",
  '          PLAIN: ENV_SENTINEL_ALPHA',
  '        cwd: /fake/cwd-SENTINEL-alpha',
  '        toolLoading: on-demand',
  '        enabled: true',
  '        startupTimeoutMs: 12345',
  '        reconnect:',
  '          maxAttempts: 3',
  '      beta:',
  '        transport: streamable-http',
  "        url: 'https://example.invalid/mcp?key=URL_SENTINEL_BETA'",
  '        headers:',
  "          Authorization: 'Bearer ${credential:BETA_AUTH}'",
  '          X-Api-Key: HEADER_SENTINEL_BETA',
  '        toolLoading: eager',
  '        enabled: false',
  '        oauth:',
  "          credentialKey: '${credential:BETA_OAUTH}'",
  '      gamma:',
  '        transport: streamable-http',
  "        url: 'https://example.invalid/gamma?key=URL_SENTINEL_GAMMA'",
  '        enabled: false',
  '',
  '# 其它条目注释：迁移后保留',
  '- id: llm-deepseek',
  "  name: '@deepseek-ai/dsh-llm-deepseek'",
  '  config:',
  '    model: deepseek-chat',
  '    # 条目内注释',
  '    temperature: 0.5',
  '',
].join('\n')

function assertNoSentinels(text, label) {
  for (const sentinel of SENTINELS) {
    assert.ok(!text.includes(sentinel), `${label}不得包含哨兵值 ${sentinel}`)
  }
}

test('dry-run：输出脱敏清单与摘要，文件字节不变，不创建备份目录或临时文件', (t) => {
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', FIXTURE_PATCH)
  writeRel(home, '.credentials.yaml', CREDENTIALS_TEXT)
  const original = fs.readFileSync(file)
  const beforeSnap = snap(home)

  const res = runCli(home)
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stderr, '')
  const out = res.stdout
  const lineOf = (name) => {
    const line = out.split('\n').find((l) => l.startsWith(`- ${name}：`))
    assert.ok(line, `清单应包含条目 ${name}`)
    return line
  }

  const alpha = lineOf('alpha')
  assert.match(alpha, /action=migrate/)
  assert.match(alpha, /transport=stdio/)
  assert.match(alpha, /toolLoading=on-demand/)
  assert.match(alpha, /将停用=否/)
  assert.match(alpha, /将删除字典键=servers\.alpha/)
  assert.match(alpha, /新行 id=mcp-server-alpha/)

  const beta = lineOf('beta')
  assert.match(beta, /action=migrate/)
  assert.match(beta, /transport=streamable-http/)
  assert.match(beta, /toolLoading=eager/)
  assert.match(beta, /将停用=是/)
  assert.match(beta, /将删除字典键=servers\.beta/)
  assert.match(beta, /新行 id=mcp-server-beta/)

  const gamma = lineOf('gamma')
  assert.match(gamma, /action=migrate/)
  assert.match(gamma, /transport=streamable-http/)
  assert.match(gamma, /toolLoading=（未设置或非字符串，不补默认）/)
  assert.match(gamma, /将停用=是/)
  assert.match(gamma, /将删除字典键=servers\.gamma/)

  assert.match(out, /dry-run/)
  assert.match(out, /将删除字典条目 3 个（alpha、beta、gamma）/)
  assert.match(out, /将新增 3 行/)
  assert.match(out, /追加新的顶层 insert 块/)
  assert.ok(!/^备份目录：/m.test(out), 'dry-run 不应输出实际备份目录')
  assertNoSentinels(out, 'dry-run 输出')
  assertNoSentinels(res.stderr, 'dry-run 错误输出')

  assert.ok(fs.readFileSync(file).equals(original), 'dry-run 不得改动目标文件')
  assert.deepEqual(snap(home), beforeSnap, 'dry-run 不得创建任何文件或目录')
  assert.equal(fs.existsSync(path.join(home, 'state')), false)
})

test('--apply：迁移为 insert 服务器行并同次删除字典，保留其它内容与注释，备份逐字节一致', (t) => {
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', FIXTURE_PATCH)
  const credFile = writeRel(home, '.credentials.yaml', CREDENTIALS_TEXT)
  const original = fs.readFileSync(file)
  const originalCred = fs.readFileSync(credFile)
  const beforeSnap = snap(home)
  const beforeJs = yaml.parseDocument(FIXTURE_PATCH).toJS()

  const res = runCli(home, ['--apply'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stderr, '')
  const out = res.stdout
  assert.match(out, /MCP 服务器行迁移（apply：已备份并写盘）/)
  assert.match(out, /已迁移条目数：3/)
  assert.match(out, /迁后 mcp-server 行数：3/)
  assertNoSentinels(out, 'apply 输出')

  const newBytes = fs.readFileSync(file)
  assert.ok(!(newBytes.length >= 3 && newBytes[0] === 0xef && newBytes[1] === 0xbb && newBytes[2] === 0xbf), '输出应为无 BOM 的 UTF-8')
  const newText = newBytes.toString('utf8')
  assert.ok(!newText.includes('\r'), '输出应只含 LF 行尾')
  assert.ok(newText.endsWith('\n'), '输出应以换行结尾')

  const { js } = readYamlFile(file)
  assert.ok(Array.isArray(js))

  // 其它顶层条目与 config 字段保留。
  assert.deepEqual(js.find((row) => row.id === 'ui-theme'), beforeJs.find((row) => row.id === 'ui-theme'))
  assert.deepEqual(js.find((row) => row.id === 'llm-deepseek'), beforeJs.find((row) => row.id === 'llm-deepseek'))
  const manager = js.find((row) => row.id === 'mcp-manager')
  assert.ok(manager, 'mcp-manager 条目本身应保留')
  assert.equal(manager.name, '@deepseek-ai/dsh-mcp-manager')
  assert.deepEqual(manager.inject, ['credentials'])
  assert.equal(manager.config.keepOption, 'keep-mcp-option')
  assert.equal(Object.hasOwn(manager.config, 'servers'), false, 'servers 字典清空后应删除该键')
  assert.deepEqual(manager.config, { keepOption: 'keep-mcp-option' })

  // 只有一个顶层 insert 块，位于 patch 末尾，包含 3 行。
  const insertItems = js.filter((row) => row && typeof row === 'object' && Array.isArray(row.insert))
  assert.equal(insertItems.length, 1, '应只有一个顶层 insert 块')
  assert.deepEqual(js[js.length - 1], insertItems[0], 'insert 块应位于顶层末尾')
  assert.equal(js.length, beforeJs.length + 1)
  const rows = insertItems[0].insert
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.map((row) => row.id), ['mcp-server-alpha', 'mcp-server-beta', 'mcp-server-gamma'])
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const row of rows) {
    assert.equal(row.name, SERVER_PLUGIN)
    assert.equal(Object.hasOwn(row, 'enabled'), false, '行的顶层不得带 enabled')
    assert.equal(Object.hasOwn(row.config, 'enabled'), false, '行的 config 不得带 enabled')
    assert.equal(row.config.serverName, row.id.slice('mcp-server-'.length), 'serverName 应在 config 内且等于原名')
  }

  // alpha：默认启用 → 不写 disabled；toolLoading 与其它字段、模板逐字保留。
  const alpha = byId.get('mcp-server-alpha')
  assert.equal(Object.hasOwn(alpha, 'disabled'), false)
  assert.deepEqual(alpha, {
    id: 'mcp-server-alpha',
    name: SERVER_PLUGIN,
    config: {
      serverName: 'alpha',
      transport: 'stdio',
      command: 'alpha-command-SENTINEL',
      args: ['--token', 'ARG_SENTINEL', '${credential:ALPHA_TOKEN}'],
      env: { TOKEN: '${credential:ALPHA_TOKEN}', PLAIN: 'ENV_SENTINEL_ALPHA' },
      cwd: '/fake/cwd-SENTINEL-alpha',
      toolLoading: 'on-demand',
      startupTimeoutMs: 12345,
      reconnect: { maxAttempts: 3 },
    },
  })

  // beta：enabled:false → 顶层 disabled:true；oauth、headers 模板、toolLoading 保留。
  const beta = byId.get('mcp-server-beta')
  assert.equal(beta.disabled, true)
  assert.equal(Object.hasOwn(beta, 'disabled'), true)
  assert.deepEqual(beta.config, {
    serverName: 'beta',
    transport: 'streamable-http',
    url: 'https://example.invalid/mcp?key=URL_SENTINEL_BETA',
    headers: { Authorization: 'Bearer ${credential:BETA_AUTH}', 'X-Api-Key': 'HEADER_SENTINEL_BETA' },
    toolLoading: 'eager',
    oauth: { credentialKey: '${credential:BETA_OAUTH}' },
  })

  // gamma：enabled:false → disabled:true；原条目没有 toolLoading，迁移也不补。
  const gamma = byId.get('mcp-server-gamma')
  assert.equal(gamma.disabled, true)
  assert.deepEqual(gamma.config, {
    serverName: 'gamma',
    transport: 'streamable-http',
    url: 'https://example.invalid/gamma?key=URL_SENTINEL_GAMMA',
  })
  assert.equal(Object.hasOwn(gamma.config, 'toolLoading'), false)

  // 注释保留。
  for (const comment of [
    '# 文件头注释：迁移后保留',
    '# MCP',
    '# 其它 config 字段注释',
    '# 其它条目注释：迁移后保留',
    '# 条目内注释',
  ]) {
    assert.ok(newText.includes(comment), `注释应保留：${comment}`)
  }

  // 备份：标准位置、原文件逐字节一致。
  const backupDir = backupDirFrom(out)
  assert.ok(path.isAbsolute(backupDir))
  const expectedBackupRoot = path.join(home, 'state', 'space-pack', 'mcp')
  assert.equal(path.dirname(backupDir), expectedBackupRoot)
  assert.match(path.basename(backupDir), /^backup-\d{8}-\d{6}(-\d+)?$/)
  const backupFile = path.join(backupDir, 'profiles', 'web', 'cordis.patch.yml')
  assert.ok(fs.existsSync(backupFile), '备份目录应保留 profiles/web/cordis.patch.yml 相对路径')
  assert.ok(fs.readFileSync(backupFile).equals(original), '备份文件应与原文件逐字节一致')
  assert.ok(out.includes(backupFile), 'apply 输出应打印备份文件路径')

  // .credentials.yaml 未变。
  assert.ok(fs.readFileSync(credFile).equals(originalCred), '不得改写 .credentials.yaml')

  // 除目标文件与备份外无其它写入，无临时文件残留。
  const afterSnap = snap(home)
  for (const [key, hash] of Object.entries(beforeSnap)) {
    if (key === 'profiles/web/cordis.patch.yml') continue
    assert.equal(afterSnap[key], hash, `不应改动其它文件：${key}`)
  }
  const backupParentDirs = new Set(['state/', 'state/space-pack/', 'state/space-pack/mcp/'])
  for (const key of Object.keys(afterSnap)) {
    if (Object.hasOwn(beforeSnap, key)) continue
    const allowed = backupParentDirs.has(key) || key.startsWith('state/space-pack/mcp/backup-')
    assert.ok(allowed, `出现意外写入：${key}`)
    assert.ok(!key.includes('.migrate-') && !key.endsWith('.tmp'), `不得残留临时文件：${key}`)
  }
})

test('冲突：已有同 id 行、insert 块内同 id、已有同 serverName 的 server 行（顶层或 insert 块内）均中止且不写盘', (t) => {
  const cases = [
    ['顶层已有同 id 行', '- id: mcp-server-alpha\n  disabled: true\n', /id=mcp-server-alpha/],
    ['insert 块内已有同 id 行', [
      '- insert:',
      '    - id: mcp-server-beta',
      '      name: "@deepseek-ai/dsh-mcp-manager/server"',
      '      config:',
      '        serverName: other-name',
      '        transport: streamable-http',
      '        url: https://example.invalid/other',
      '',
    ].join('\n'), /id=mcp-server-beta/],
    ['顶层已有同 serverName 的 server 行', [
      '- id: my-custom-gamma',
      '  name: "@deepseek-ai/dsh-mcp-manager/server"',
      '  config:',
      '    serverName: gamma',
      '    transport: streamable-http',
      '    url: https://example.invalid/other',
      '',
    ].join('\n'), /serverName=gamma/],
    ['insert 块内已有同 serverName 的 server 行', [
      '- insert:',
      '    - id: different-id',
      '      name: "@deepseek-ai/dsh-mcp-manager/server"',
      '      config:',
      '        serverName: alpha',
      '        transport: stdio',
      '        command: other-command',
      '',
    ].join('\n'), /serverName=alpha/],
  ]

  for (const [label, extra, pattern] of cases) {
    const home = makeHome(t)
    const file = writeRel(home, 'profiles/web/cordis.patch.yml', `${FIXTURE_PATCH}${extra}`)
    const original = fs.readFileSync(file)
    const beforeSnap = snap(home)

    const res = runCli(home, ['--apply'])
    assert.notEqual(res.status, 0, `${label}：应非 0 退出`)
    assert.match(res.stderr, /冲突/, label)
    assert.match(res.stderr, pattern, label)
    assert.equal(res.stdout, '', `${label}：失败路径不应打印清单`)
    assert.deepEqual(snap(home), beforeSnap, `${label}：不得写盘或创建备份`)
    assert.ok(fs.readFileSync(file).equals(original), `${label}：目标文件字节不变`)
    assert.equal(fs.existsSync(path.join(home, 'state')), false)

    const dry = runCli(home)
    assert.notEqual(dry.status, 0, `${label}：dry-run 也应非 0`)
    assert.match(dry.stderr, /冲突/, label)
    assert.deepEqual(snap(home), beforeSnap, `${label}：dry-run 不得写盘`)
  }
})

test('没有可迁移的条目：无 mcp-manager、无字典、空字典都退出 0 且不写盘（含 --apply）', (t) => {
  const cases = [
    ['无 mcp-manager 条目', '# 只有注释\n- id: other\n  config:\n    keep: 1\n'],
    ['mcp-manager 无 config', '- id: mcp-manager\n'],
    ['mcp-manager 无 servers 键', '- id: mcp-manager\n  config:\n    keepOption: 1\n'],
    ['mcp-manager 的 config 为 null', '- id: mcp-manager\n  config:\n'],
    ['servers 为空对象', '- id: mcp-manager\n  config:\n    keepOption: 1\n    servers: {}\n'],
    ['按官方插件名匹配且 servers 为空', '- id: some-id\n  name: "@deepseek-ai/dsh-mcp-manager"\n  config:\n    servers: {}\n'],
  ]

  for (const [label, text] of cases) {
    const home = makeHome(t)
    writeRel(home, 'profiles/web/cordis.patch.yml', text)
    const beforeSnap = snap(home)
    for (const args of [[], ['--apply']]) {
      const res = runCli(home, args)
      assert.equal(res.status, 0, `${label}（${args.join(' ') || 'dry-run'}）：${res.stderr}`)
      assert.equal(res.stderr, '', label)
      assert.match(res.stdout, /没有可迁移的条目/, label)
      assert.deepEqual(snap(home), beforeSnap, `${label}：不得写盘或创建备份`)
    }
  }
})

test('参数与 profile 非法：可读用法、非 0 退出且无副作用；--help 退出 0', (t) => {
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', FIXTURE_PATCH)
  fs.mkdirSync(path.join(home, 'profiles', 'empty'), { recursive: true })
  const beforeSnap = snap(home)

  const badName = runRaw(['--profile', '../evil', '--home', home])
  assert.notEqual(badName.status, 0)
  assert.match(badName.stderr, /profile 名称不合法/)
  assert.equal(badName.stdout, '')

  const missingProfile = runRaw(['--profile', 'nope', '--home', home])
  assert.notEqual(missingProfile.status, 0)
  assert.match(missingProfile.stderr, /profile "nope" 不存在/)
  assert.equal(missingProfile.stdout, '')

  const noFile = runRaw(['--profile', 'web', '--home', path.join(home, 'no-such-home')])
  assert.notEqual(noFile.status, 0)
  assert.match(noFile.stderr, /profile "web" 不存在/)

  const emptyProfile = runRaw(['--profile', 'empty', '--home', home])
  assert.notEqual(emptyProfile.status, 0)
  assert.match(emptyProfile.stderr, /目标文件不存在/)

  const missingFlag = runRaw(['--home', home])
  assert.notEqual(missingFlag.status, 0)
  assert.match(missingFlag.stderr, /缺少 --profile/)
  assert.match(missingFlag.stderr, /用法：node scripts\/migrate-mcp-to-server-rows\.mjs/)

  const missingValue = runRaw(['--profile', 'web', '--home'])
  assert.notEqual(missingValue.status, 0)
  assert.match(missingValue.stderr, /缺少参数值/)

  const unknown = runRaw(['--profile', 'web', '--home', home, '--bogus-ARG_SECRET_SENTINEL'])
  assert.notEqual(unknown.status, 0)
  assert.match(unknown.stderr, /不支持的参数/)
  assert.ok(!unknown.stderr.includes('ARG_SECRET_SENTINEL'), '未知参数不应被回显')

  const both = runRaw(['--profile', 'web', '--home', home, '--dry-run', '--apply'])
  assert.notEqual(both.status, 0)
  assert.match(both.stderr, /互斥/)

  const help = runRaw(['--help'])
  assert.equal(help.status, 0, help.stderr)
  assert.equal(help.stderr, '')
  assert.match(help.stdout, /用法：node scripts\/migrate-mcp-to-server-rows\.mjs --profile <name> \[--home <dir>\]/)
  assert.match(help.stdout, /--apply/)

  const helpWins = runRaw(['--help', '--profile', '../evil'])
  assert.equal(helpWins.status, 0, helpWins.stderr)
  assert.match(helpWins.stdout, /用法：node scripts\/migrate-mcp-to-server-rows\.mjs/)

  assert.ok(fs.readFileSync(file).equals(Buffer.from(FIXTURE_PATCH, 'utf8')))
  assert.deepEqual(snap(home), beforeSnap, '非法调用不得写入任何文件')

  // --home 缺省取 DSH_HOME。
  const envHome = makeHome(t)
  writeRel(envHome, 'profiles/web/cordis.patch.yml', '# 空配置\n- id: ui-theme\n  config:\n    theme: dark\n')
  const envBefore = snap(envHome)
  const viaEnv = runRaw(['--profile', 'web'], { DSH_HOME: envHome })
  assert.equal(viaEnv.status, 0, viaEnv.stderr)
  assert.match(viaEnv.stdout, /没有可迁移的条目/)
  assert.match(viaEnv.stdout, new RegExp(envHome.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')))
  assert.deepEqual(snap(envHome), envBefore)
})

test('非法字典/条目/名称：整体中止、非 0 退出、不写盘且不回显非法值', (t) => {
  const cases = [
    ['servers 是数组', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      - alpha',
      '',
    ].join('\n'), /servers 不是合法的对象/],
    ['servers 是标量', [
      '- id: mcp-manager',
      '  config:',
      '    servers: SECRET_SERVERS_SCALAR',
      '',
    ].join('\n'), /servers 不是合法的对象/],
    ['servers 是 null', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '',
    ].join('\n'), /servers 不是合法的对象/],
    ['条目不是对象', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      alpha: SECRET_ENTRY_VALUE',
      '',
    ].join('\n'), /条目不是对象/],
    ['名称不合法（合法条目也不得部分迁移）', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      "      'bad name!':",
      '        transport: stdio',
      '      good:',
      '        transport: stdio',
      '',
    ].join('\n'), /不符合官方规则/],
    ['enabled 非布尔', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      alpha:',
      '        transport: stdio',
      '        enabled: SECRET_ENABLED_VALUE',
      '',
    ].join('\n'), /enabled 不是布尔值/],
    ['多个 mcp-manager 条目', [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      alpha:',
      '        transport: stdio',
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      beta:',
      '        transport: stdio',
      '',
    ].join('\n'), /多个 mcp-manager 条目/],
  ]

  for (const [label, text, pattern] of cases) {
    const home = makeHome(t)
    writeRel(home, 'profiles/web/cordis.patch.yml', text)
    const beforeSnap = snap(home)
    for (const args of [['--apply'], []]) {
      const res = runCli(home, args)
      assert.notEqual(res.status, 0, `${label}：应非 0 退出`)
      assert.match(res.stderr, pattern, label)
      assert.equal(res.stdout, '', `${label}：失败路径不应输出清单`)
      for (const secret of ['SECRET_SERVERS_SCALAR', 'SECRET_ENTRY_VALUE', 'SECRET_ENABLED_VALUE', 'bad name!']) {
        assert.ok(!(res.stdout + res.stderr).includes(secret), `${label}：不得回显原值 ${secret}`)
      }
      assert.deepEqual(snap(home), beforeSnap, `${label}：不得写盘或创建备份`)
    }
  }
})

test('幂等：首次 apply 后再次运行（dry-run 与 --apply）均报告无条目，文件不变且不新建备份', (t) => {
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', FIXTURE_PATCH)
  writeRel(home, 'state/space-pack/mcp/keep-other.txt', 'keep-me')
  const first = runCli(home, ['--apply'])
  assert.equal(first.status, 0, first.stderr)
  const bytesAfterFirst = fs.readFileSync(file)
  const snapAfterFirst = snap(home)

  for (const args of [[], ['--apply']]) {
    const res = runCli(home, args)
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.stderr, '')
    assert.match(res.stdout, /没有可迁移的条目/)
    assert.ok(fs.readFileSync(file).equals(bytesAfterFirst), '再次运行不得改动文件')
    assert.deepEqual(snap(home), snapAfterFirst, '再次运行不得新建备份或其它文件')
  }
  const backups = fs.readdirSync(path.join(home, 'state', 'space-pack', 'mcp')).filter((name) => name.startsWith('backup-'))
  assert.equal(backups.length, 1, '幂等运行不应再创建备份目录')
})

test('末尾已有 insert 块：并入该块（不新建第二个），原有 insert 行与注释保留', (t) => {
  const text = [
    '# 头部注释',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      alpha:',
    '        transport: stdio',
    '        command: alpha-command',
    '        enabled: false',
    '      beta:',
    '        transport: streamable-http',
    '        url: https://example.invalid/beta-no-enabled',
    '',
    '# 已有 insert 块注释',
    '- insert:',
    '    - id: other-inserted',
    "      name: '@example/other'",
    '      config:',
    '        note: keep-me',
    '',
  ].join('\n')
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', text)

  const res = runCli(home, ['--apply'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stderr, '')
  assert.match(res.stdout, /并入末尾已有的 insert 块/)

  const { js } = readYamlFile(file)
  const insertBlocks = js.filter((row) => row && typeof row === 'object' && Array.isArray(row.insert))
  assert.equal(insertBlocks.length, 1, '不应新建第二个 insert 块')
  assert.deepEqual(js[js.length - 1], insertBlocks[0], 'insert 块仍在顶层末尾')
  assert.deepEqual(insertBlocks[0].insert.map((row) => row.id), ['other-inserted', 'mcp-server-alpha', 'mcp-server-beta'])
  assert.deepEqual(insertBlocks[0].insert[0], {
    id: 'other-inserted',
    name: '@example/other',
    config: { note: 'keep-me' },
  })
  const migrated = insertBlocks[0].insert[1]
  assert.deepEqual(migrated, {
    id: 'mcp-server-alpha',
    name: SERVER_PLUGIN,
    config: { serverName: 'alpha', transport: 'stdio', command: 'alpha-command' },
    disabled: true,
  })
  // beta 原条目没有 enabled / toolLoading：行不写 disabled，config 不补 enabled 或 toolLoading。
  const beta = insertBlocks[0].insert[2]
  assert.deepEqual(beta, {
    id: 'mcp-server-beta',
    name: SERVER_PLUGIN,
    config: { serverName: 'beta', transport: 'streamable-http', url: 'https://example.invalid/beta-no-enabled' },
  })
  assert.equal(Object.hasOwn(beta, 'disabled'), false)
  assert.equal(Object.hasOwn(beta.config, 'enabled'), false)
  assert.equal(Object.hasOwn(beta.config, 'toolLoading'), false)
  assert.equal(Object.hasOwn(js[0].config, 'servers'), false)
  const outText = fs.readFileSync(file, 'utf8')
  assert.ok(outText.includes('# 头部注释'))
  assert.ok(outText.includes('# 已有 insert 块注释'))
})

test('仅按 name 匹配 mcp-manager 条目也能迁移；enabled 缺省不写 disabled，其它 config 字段清空后保留空映射', (t) => {
  const text = [
    '# 自定义管理器行注释',
    '- id: custom-manager-row',
    '  name: "@deepseek-ai/dsh-mcp-manager"',
    '  config:',
    '    servers:',
    '      delta:',
    '        transport: streamable-http',
    '        url: https://example.invalid/delta',
    '        extraField:',
    '          nested: 1',
    '',
  ].join('\n')
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', text)

  const res = runCli(home, ['--apply'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stderr, '')
  assert.match(res.stdout, /已迁移条目数：1/)

  const { js } = readYamlFile(file)
  const manager = js.find((row) => row.id === 'custom-manager-row')
  assert.ok(manager, '按 name 匹配到的 mcp-manager 条目本身应保留')
  assert.equal(manager.name, '@deepseek-ai/dsh-mcp-manager')
  assert.deepEqual(manager.config, {})
  assert.equal(Object.hasOwn(manager.config, 'servers'), false)
  const rows = js.filter((row) => Array.isArray(row.insert)).flatMap((row) => row.insert)
  assert.deepEqual(rows, [{
    id: 'mcp-server-delta',
    name: SERVER_PLUGIN,
    config: {
      serverName: 'delta',
      transport: 'streamable-http',
      url: 'https://example.invalid/delta',
      extraField: { nested: 1 },
    },
  }])
  assert.equal(Object.hasOwn(rows[0], 'disabled'), false)
  assert.equal(Object.hasOwn(rows[0].config, 'enabled'), false)
  assert.equal(Object.hasOwn(rows[0].config, 'toolLoading'), false)
  assert.ok(fs.readFileSync(file, 'utf8').includes('# 自定义管理器行注释'))
})

test('servers 字典内部注释无法随删除保留时：自校验失败，中止且不写盘', (t) => {
  const text = [
    '# 文件头注释',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      # 服务器条目前的注释：删除字典键后无法保留',
    '      alpha:',
    '        transport: stdio',
    '        command: alpha-command-SECRET_CMD',
    '',
  ].join('\n')
  const home = makeHome(t)
  writeRel(home, 'profiles/web/cordis.patch.yml', text)
  const beforeSnap = snap(home)

  for (const args of [['--apply'], []]) {
    const res = runCli(home, args)
    assert.notEqual(res.status, 0, '注释无法保留时应中止')
    assert.match(res.stderr, /注释无法在新内容中保留/)
    assert.equal(res.stdout, '')
    assert.ok(!res.stderr.includes('alpha-command-SECRET_CMD'), '错误输出不得回显配置值或注释内容')
    assert.ok(!res.stderr.includes('服务器条目前的注释'), '错误输出不得回显注释内容')
    assert.deepEqual(snap(home), beforeSnap, '不得写盘或创建备份')
  }
})

test('生成的 patch 可被 DSH 官方 profile patch 解析/compose（不可用时退化为 yaml 结构断言）', (t) => {
  const home = makeHome(t)
  const file = writeRel(home, 'profiles/web/cordis.patch.yml', FIXTURE_PATCH)
  const res = runCli(home, ['--apply'])
  assert.equal(res.status, 0, res.stderr)

  // 基础结构断言：顶层为映射数组，新增 insert 块在末尾。
  const { js } = readYamlFile(file)
  assert.ok(Array.isArray(js))
  for (const item of js) assert.ok(item && typeof item === 'object' && !Array.isArray(item))
  const insertBlocks = js.filter((item) => Array.isArray(item.insert))
  assert.equal(insertBlocks.length, 1)
  assert.equal(insertBlocks[0].insert.length, 3)

  if (!dshTools) {
    t.diagnostic('未能从 DSH 安装目录加载官方 app-boot，仅做 YAML 结构断言')
    return
  }

  let patches
  assert.doesNotThrow(() => { patches = dshTools.loadOverlayPatches('dsh', file) }, '官方 loadOverlayPatches 应接受迁移后的 patch')
  assert.ok(Array.isArray(patches))
  assert.ok(patches.some((patch) => Array.isArray(patch.insert) && patch.insert.length === 3), '官方解析结果应含新增 insert 块')

  const composed = dshTools.composeEntries([patches])
  const rows = composed.filter((entry) => entry.name === SERVER_PLUGIN)
  assert.equal(rows.length, 3, '官方 composeEntries 应从 insert 块得到 3 个服务器行')
  const alpha = rows.find((entry) => entry.id === 'mcp-server-alpha')
  const beta = rows.find((entry) => entry.id === 'mcp-server-beta')
  const gamma = rows.find((entry) => entry.id === 'mcp-server-gamma')
  assert.ok(alpha && beta && gamma)
  assert.equal(alpha.config.serverName, 'alpha')
  assert.equal(alpha.config.transport, 'stdio')
  assert.equal(alpha.config.toolLoading, 'on-demand')
  assert.equal(Object.hasOwn(alpha.config, 'enabled'), false)
  assert.ok(!alpha.disabled, '未停用的行 disabled 应为假值')
  assert.equal(beta.disabled, true)
  assert.equal(beta.config.serverName, 'beta')
  assert.equal(beta.config.toolLoading, 'eager')
  assert.equal(Object.hasOwn(beta.config, 'enabled'), false)
  assert.equal(beta.config.oauth.credentialKey, '${credential:BETA_OAUTH}')
  assert.equal(gamma.disabled, true)
  assert.equal(gamma.config.serverName, 'gamma')
  assert.equal(Object.hasOwn(gamma.config, 'toolLoading'), false)
})
