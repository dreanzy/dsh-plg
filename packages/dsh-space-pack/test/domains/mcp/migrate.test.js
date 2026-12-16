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
const script = path.join(repoRoot, 'scripts', 'migrate-mcp-to-official.mjs')
const tmpBase = path.join(repoRoot, '.tmp', 'mcp-migrate-test')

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
}

function childEnv() {
  const env = { ...process.env }
  for (const key of ['DSH_HOME', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL', 'DSH_SHELL']) delete env[key]
  return env
}

function runCli(home, args = []) {
  return spawnSync(process.execPath, [script, ...args, '--home', home, '--profile', 'web'], {
    encoding: 'utf8',
    env: childEnv(),
    cwd: repoRoot,
    timeout: 30000,
  })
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
  assert.ok(match, '清单应包含「备份目录：」行')
  return match[1].trim()
}

function seedMain(home) {
  const multilineValue = [
    'line one "quoted" \'single\' : # hash ${not-full-template}',
    'line two\tTab\\Backslash',
    '  trailing spaces  ',
  ].join('\n')
  const alphaEnv = {
    PLAIN: 'PLAIN_ENV_SECRET_SENTINEL_a1',
    MULTI: multilineValue,
    SAME: 'dedup-existing-value',
    PATH: 'NEW_PATH_SECRET_SENTINEL_a2',
    EMPTY: '',
    TOKEN: '${credential:EXISTING}',
    TOKEN2: 'prefix-${credential:EXISTING}',
  }
  const betaHeaders = {
    Authorization: 'Bearer HEADER_AUTH_SECRET_SENTINEL_b1',
    'X-Api-Key': 'HEADER_X_API_KEY_SECRET_SENTINEL_b2',
    EMPTY_HEADER: '',
    EXISTING_HEADER: '${credential:EXISTING_HEADER}',
  }
  const argSecret = 'ARG_SECRET_SENTINEL_a3'
  const urlSecret = 'URL_SECRET_SENTINEL_b3'
  const urlValue = `https://example.invalid/mcp?key=${urlSecret}`
  const servers = {
    version: 1,
    servers: {
      alpha: {
        transport: 'stdio',
        command: 'alpha-command',
        args: ['--token', argSecret],
        env: alphaEnv,
        cwd: 'D:/fake/workspace/alpha',
      },
      beta: {
        transport: 'streamable-http',
        url: urlValue,
        headers: betaHeaders,
      },
      gamma: {
        transport: 'http',
        url: 'https://example.invalid/gamma',
      },
      delta: {
        transport: 'stdio',
        command: 'delta-command',
        args: [],
      },
    },
  }
  const packs = {
    version: 1,
    ui: { showChip: false, defaultTab: 'servers', customKeep: 'UI_KEEP_VALUE' },
    packs: {
      default: {
        name: '默认',
        rows: {
          'own:alpha': { enabled: true, mode: 'eager', tools: ['OLD_TOOL_RULE_SENTINEL'], description: 'OLD_DESCRIPTION_SENTINEL' },
          'own:beta': { enabled: false, mode: 'dynamic', tools: ['OLD_TOOL_RULE_BETA'], description: 'OLD_DESC_BETA' },
          'own:gamma': { enabled: true, mode: 'lazy', description: 'OLD_DESC_GAMMA' },
          'global:delta': { enabled: false, mode: 'eager', tools: [], description: 'OLD_DESC_DELTA' },
        },
        groups: { g1: true, g2: false },
      },
      p1: {
        name: 'Pack One',
        rows: {
          'own:alpha': { enabled: false, mode: 'lazy', tools: ['P1_TOOL_RULE_SENTINEL'], description: 'P1_DESC_SENTINEL' },
          'global:beta': { enabled: true, mode: 'eager', description: 'P1_DESC_BETA' },
        },
        groups: { g1: false, g2: true },
      },
      p2: {
        name: 'Pack Two',
        rows: {
          'server:gamma': { enabled: true, mode: 'eager', description: 'P2_DESC_SENTINEL' },
        },
        groups: { g2: false },
      },
      p3: {
        name: 'Pack Three',
        groups: { g1: true },
      },
      p4: {
        name: 'Pack Four',
        rows: {
          'own:alpha': { mode: 'lazy', description: 'P4_DESC_SENTINEL' },
        },
      },
    },
  }
  const groups = {
    version: 1,
    groups: [{ id: 'g1', name: 'Group One' }, { id: 'g2', name: 'Group Two' }],
    assignments: { 'own:gamma': 'g1', 'global:delta': 'g2', 'server:beta': 'g1' },
  }
  const workspaces = {
    version: 1,
    bindings: { 'd:/workspace/one': 'p1', 'd:/workspace/two': 'p2' },
  }
  const credentialsText = [
    '# 凭据存储测试夹具：顶部注释须保留',
    'version: 1',
    'refs:',
    '  # 保留其他引用',
    '  DEEPSEEK_API_KEY: KEEP_CREDENTIAL_SENTINEL',
    '  MCP_ALPHA_ENV_PATH: existing-different-path-1',
    '  MCP_ALPHA_ENV_PATH_2: existing-different-path-2',
    '  MCP_ALPHA_ENV_SAME: dedup-existing-value',
    '  EXISTING: EXISTING_TEMPLATE_SECRET_SENTINEL',
    'records:',
    '  # 保留记录',
    '  demo/owner:',
    '    kind: grant',
    '    payload:',
    '      type: oauth',
    '      access: KEEP_RECORD_SECRET_SENTINEL',
    '      expires: 1234567890',
    'customTopLevel:',
    '  note: KEEP_CUSTOM_TOP_LEVEL_SENTINEL',
    '',
  ].join('\n')
  const patchText = [
    '# 顶部注释：保留我',
    '- id: keep-before',
    "  name: '@example/keep-before'",
    '  config:',
    '    note: keep-before-comment-fixture',
    '# 官方 mcp-manager 已有注释（测试夹具）',
    '- id: mcp-manager',
    "  name: '@deepseek-ai/dsh-mcp-manager'",
    '  inject: [credentials]',
    '  config:',
    '    # 保留已有 servers 注释',
    '    servers:',
    '      keep-existing: # 已有服务器行内注释',
    '        transport: stdio',
    '        command: keep-command',
    '        args: [--keep]',
    '        env:',
    '          KEEP_ENV: keep-literal-value',
    '        toolLoading: eager',
    '        enabled: false',
    '        startupTimeoutMs: 4321',
    '      second-existing:',
    '        transport: streamable-http',
    '        url: https://example.invalid/keep-mcp',
    '        headers:',
    '          X-Keep: keep-header-value',
    '        enabled: true',
    '- id: keep-after',
    '  config:',
    '    value: 42',
    '# 底部注释：保留我',
    '',
  ].join('\n')

  writeRel(home, 'config/space-pack/mcp/servers.json', `${JSON.stringify(servers, null, 2)}\n`)
  writeRel(home, 'config/space-pack/mcp/packs.json', `${JSON.stringify(packs, null, 2)}\n`)
  writeRel(home, 'config/space-pack/mcp/groups.json', `${JSON.stringify(groups, null, 2)}\n`)
  writeRel(home, 'config/space-pack/mcp/workspaces.json', `${JSON.stringify(workspaces, null, 2)}\n`)
  writeRel(home, '.credentials.yaml', credentialsText)
  writeRel(home, 'profiles/web/cordis.patch.yml', patchText)

  const secrets = [
    alphaEnv.PLAIN,
    multilineValue,
    'line one "quoted"',
    'line two\tTab\\Backslash',
    alphaEnv.PATH,
    betaHeaders.Authorization,
    betaHeaders['X-Api-Key'],
    argSecret,
    urlSecret,
    'dedup-existing-value',
    'existing-different-path-1',
    'existing-different-path-2',
    'KEEP_CREDENTIAL_SENTINEL',
    'EXISTING_TEMPLATE_SECRET_SENTINEL',
    'KEEP_RECORD_SECRET_SENTINEL',
    'KEEP_CUSTOM_TOP_LEVEL_SENTINEL',
    'OLD_TOOL_RULE_SENTINEL',
    'OLD_DESCRIPTION_SENTINEL',
    'OLD_TOOL_RULE_BETA',
    'OLD_DESC_BETA',
    'OLD_DESC_GAMMA',
    'OLD_DESC_DELTA',
    'P1_TOOL_RULE_SENTINEL',
    'P1_DESC_SENTINEL',
    'P1_DESC_BETA',
    'P2_DESC_SENTINEL',
    'P4_DESC_SENTINEL',
    'UI_KEEP_VALUE',
    'keep-before-comment-fixture',
    'keep-command',
    'keep-literal-value',
    'keep-header-value',
  ]
  const envHeaderValues = [
    alphaEnv.PLAIN,
    multilineValue,
    alphaEnv.PATH,
    'prefix-${credential:EXISTING}',
    'existing-different-path-1',
    'existing-different-path-2',
    'dedup-existing-value',
    betaHeaders.Authorization,
    betaHeaders['X-Api-Key'],
  ]
  return {
    multilineValue,
    alphaEnv,
    betaHeaders,
    argSecret,
    urlSecret,
    urlValue,
    secrets,
    envHeaderValues,
    serversText: fs.readFileSync(path.join(home, 'config/space-pack/mcp/servers.json'), 'utf8'),
    packsText: fs.readFileSync(path.join(home, 'config/space-pack/mcp/packs.json'), 'utf8'),
    groupsText: fs.readFileSync(path.join(home, 'config/space-pack/mcp/groups.json'), 'utf8'),
    workspacesText: fs.readFileSync(path.join(home, 'config/space-pack/mcp/workspaces.json'), 'utf8'),
    credentialsText,
    patchText,
    originalPacks: packs,
    originalGroups: groups,
    originalCredentials: yaml.parseDocument(credentialsText).toJS(),
    originalPatch: yaml.parseDocument(patchText).toJS(),
  }
}

test('主夹具：默认 dry-run 不写盘且清单脱敏；--apply 完整迁移；重复 apply 幂等', (t) => {
  const home = makeHome(t)
  const base = seedMain(home)
  const mcpDir = path.join(home, 'config', 'space-pack', 'mcp')
  const before = snap(home)

  // 不带模式参数：默认就是 dry-run，只读。
  const dry = runCli(home)
  assert.equal(dry.status, 0, dry.stderr)
  assert.equal(dry.stderr, '')
  assert.match(dry.stdout, /dry-run/)
  assert.deepEqual(snap(home), before, '默认 dry-run 不得改写任何文件，也不得创建备份目录')
  assert.equal(fs.existsSync(path.join(home, 'state')), false, 'dry-run 不应创建 state/备份目录')
  for (const secret of base.secrets) {
    assert.equal(dry.stdout.includes(secret), false, 'dry-run 清单泄露了明文值')
    assert.equal(dry.stderr.includes(secret), false)
  }
  for (const ref of [
    'MCP_ALPHA_ENV_PLAIN',
    'MCP_ALPHA_ENV_MULTI',
    'MCP_ALPHA_ENV_SAME',
    'MCP_ALPHA_ENV_PATH_3',
    'MCP_ALPHA_ENV_TOKEN2',
    'MCP_BETA_HEADER_AUTHORIZATION',
    'MCP_BETA_HEADER_X_API_KEY',
    'EXISTING',
    'EXISTING_HEADER',
  ]) {
    assert.ok(dry.stdout.includes(ref), `dry-run 清单应包含引用名 ${ref}`)
  }
  assert.match(dry.stdout, /alpha[\s\S]*toolLoading 推导：[^\n]*eager → eager/)
  assert.match(dry.stdout, /beta[\s\S]*toolLoading 推导：[^\n]*dynamic → on-demand/)
  assert.match(dry.stdout, /gamma[\s\S]*toolLoading 推导：[^\n]*lazy → on-demand/)
  assert.match(dry.stdout, /delta[\s\S]*toolLoading 推导：[^\n]*缺省）→ on-demand/)
  assert.match(dry.stdout, /server:alpha enabled=true/)
  assert.match(dry.stdout, /server:beta enabled=false/)
  assert.match(dry.stdout, /空字符串：无法存入凭据存储/)
  assert.match(dry.stdout, /重名冲突：无/)
  assert.match(dry.stdout, /校验与生成完成，未写入任何文件/)
  assert.ok(dry.stdout.includes('config/space-pack/mcp/'))
  assert.ok(dry.stdout.includes('.credentials.yaml'))
  assert.ok(dry.stdout.includes('profiles/web/cordis.patch.yml'))
  const plannedBackup = backupDirFrom(dry.stdout)
  assert.equal(fs.existsSync(plannedBackup), false, 'dry-run 清单里的备份目录不应被创建')

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assert.match(applied.stdout, /已先备份并写盘完成/)
  for (const secret of base.secrets) {
    assert.equal(applied.stdout.includes(secret), false, 'apply 清单泄露了明文值')
    assert.equal(applied.stderr.includes(secret), false)
  }
  const backupDir = backupDirFrom(applied.stdout)
  assert.ok(backupDir.startsWith(path.join(home, 'state', 'space-pack', 'mcp', 'backup-')))

  // 凭据存储：新增全部普通值、冲突加序号、同值复用、模板保留、空值保留且不创建引用、多行/特殊字符逐字保存。
  const credFile = path.join(home, '.credentials.yaml')
  const credRead = readYamlFile(credFile)
  const cred = credRead.js
  assert.deepEqual(Object.keys(cred), ['version', 'refs', 'records', 'customTopLevel'])
  assert.equal(cred.version, 1)
  assert.equal(cred.refs.DEEPSEEK_API_KEY, base.originalCredentials.refs.DEEPSEEK_API_KEY)
  assert.equal(cred.refs.MCP_ALPHA_ENV_PATH, 'existing-different-path-1')
  assert.equal(cred.refs.MCP_ALPHA_ENV_PATH_2, 'existing-different-path-2')
  assert.equal(cred.refs.MCP_ALPHA_ENV_SAME, 'dedup-existing-value')
  assert.equal(cred.refs.EXISTING, 'EXISTING_TEMPLATE_SECRET_SENTINEL')
  assert.equal(cred.refs.MCP_ALPHA_ENV_PLAIN, base.alphaEnv.PLAIN)
  assert.equal(cred.refs.MCP_ALPHA_ENV_MULTI, base.multilineValue)
  assert.equal(cred.refs.MCP_ALPHA_ENV_PATH_3, base.alphaEnv.PATH)
  assert.equal(cred.refs.MCP_ALPHA_ENV_TOKEN2, base.alphaEnv.TOKEN2)
  assert.equal(cred.refs.MCP_BETA_HEADER_AUTHORIZATION, base.betaHeaders.Authorization)
  assert.equal(cred.refs.MCP_BETA_HEADER_X_API_KEY, base.betaHeaders['X-Api-Key'])
  for (const absent of [
    'MCP_ALPHA_ENV_EMPTY',
    'MCP_ALPHA_ENV_TOKEN',
    'MCP_ALPHA_ENV_PATH_4',
    'MCP_BETA_HEADER_EMPTY_HEADER',
    'MCP_BETA_HEADER_EXISTING_HEADER',
  ]) {
    assert.equal(Object.hasOwn(cred.refs, absent), false, `${absent} 不应写入 refs`)
  }
  assert.deepEqual(cred.records, base.originalCredentials.records)
  assert.deepEqual(cred.customTopLevel, base.originalCredentials.customTopLevel)
  for (const comment of ['# 凭据存储测试夹具：顶部注释须保留', '# 保留其他引用', '# 保留记录']) {
    assert.ok(credRead.text.includes(comment), `凭据文件应保留注释：${comment}`)
  }

  // profile 用户层 patch：保留其它条目、已有 servers/字段与注释，仅追加迁移 servers。
  const patchRead = readYamlFile(path.join(home, 'profiles', 'web', 'cordis.patch.yml'))
  const rows = patchRead.js
  assert.ok(Array.isArray(rows))
  assert.equal(rows.length, base.originalPatch.length)
  assert.deepEqual(rows[0], base.originalPatch[0])
  assert.deepEqual(rows[2], base.originalPatch[2])
  const row = rows[1]
  assert.deepEqual(Object.keys(row), ['id', 'name', 'inject', 'config'])
  assert.equal(row.id, 'mcp-manager')
  assert.equal(row.name, '@deepseek-ai/dsh-mcp-manager')
  assert.deepEqual(row.inject, ['credentials'])
  assert.deepEqual(Object.keys(row.config.servers), ['keep-existing', 'second-existing', 'alpha', 'beta', 'delta', 'gamma'])
  assert.deepEqual(row.config.servers['keep-existing'], base.originalPatch[1].config.servers['keep-existing'])
  assert.deepEqual(row.config.servers['second-existing'], base.originalPatch[1].config.servers['second-existing'])
  for (const comment of [
    '# 顶部注释：保留我',
    '# 官方 mcp-manager 已有注释（测试夹具）',
    '# 保留已有 servers 注释',
    '# 已有服务器行内注释',
    '# 底部注释：保留我',
  ]) {
    assert.ok(patchRead.text.includes(comment), `profile patch 应保留注释：${comment}`)
  }

  const alpha = row.config.servers.alpha
  assert.deepEqual(Object.keys(alpha), ['transport', 'command', 'args', 'env', 'cwd', 'toolLoading', 'enabled'])
  assert.equal(alpha.transport, 'stdio')
  assert.equal(alpha.command, 'alpha-command')
  assert.deepEqual(alpha.args, ['--token', base.argSecret])
  assert.equal(alpha.cwd, 'D:/fake/workspace/alpha')
  assert.equal(alpha.toolLoading, 'eager')
  assert.equal(alpha.enabled, true)
  assert.deepEqual(alpha.env, {
    EMPTY: '',
    MULTI: '${credential:MCP_ALPHA_ENV_MULTI}',
    PATH: '${credential:MCP_ALPHA_ENV_PATH_3}',
    PLAIN: '${credential:MCP_ALPHA_ENV_PLAIN}',
    SAME: '${credential:MCP_ALPHA_ENV_SAME}',
    TOKEN: '${credential:EXISTING}',
    TOKEN2: '${credential:MCP_ALPHA_ENV_TOKEN2}',
  })

  const beta = row.config.servers.beta
  assert.deepEqual(Object.keys(beta), ['transport', 'url', 'headers', 'toolLoading', 'enabled'])
  assert.equal(beta.transport, 'streamable-http')
  assert.equal(beta.url, base.urlValue)
  assert.equal(beta.toolLoading, 'on-demand')
  assert.equal(beta.enabled, true)
  assert.deepEqual(beta.headers, {
    Authorization: '${credential:MCP_BETA_HEADER_AUTHORIZATION}',
    EMPTY_HEADER: '',
    EXISTING_HEADER: '${credential:EXISTING_HEADER}',
    'X-Api-Key': '${credential:MCP_BETA_HEADER_X_API_KEY}',
  })

  const gamma = row.config.servers.gamma
  assert.deepEqual(Object.keys(gamma), ['transport', 'url', 'toolLoading', 'enabled'])
  assert.equal(gamma.transport, 'streamable-http')
  assert.equal(gamma.url, 'https://example.invalid/gamma')
  assert.equal(gamma.toolLoading, 'on-demand')
  assert.equal(gamma.enabled, true)

  const delta = row.config.servers.delta
  assert.deepEqual(Object.keys(delta), ['transport', 'command', 'args', 'toolLoading', 'enabled'])
  assert.equal(delta.command, 'delta-command')
  assert.deepEqual(delta.args, [])
  assert.equal(delta.toolLoading, 'on-demand', '只从 own:<name>.mode 推导；global 行的 mode 不生效')
  assert.equal(delta.enabled, true)
  for (const value of base.envHeaderValues) {
    assert.equal(patchRead.text.includes(value), false, '新官方条目不得残留 env/headers 明文值')
  }

  // packs.json：行键改写、仅保留 enabled、删除 mode/tools/description，ui/groups 值原样保留。
  const packsFile = path.join(mcpDir, 'packs.json')
  const packsText = fs.readFileSync(packsFile, 'utf8')
  const packs = JSON.parse(packsText)
  assert.equal(packsText, `${JSON.stringify(packs, null, 2)}\n`, 'packs.json 应为 2 空格 + 换行')
  assert.deepEqual(Object.keys(packs), ['version', 'ui', 'packs'])
  assert.deepEqual(Object.keys(packs.packs), ['default', 'p1', 'p2', 'p3', 'p4'])
  assert.deepEqual(packs.ui, base.originalPacks.ui)
  assert.equal(packs.packs.default.name, base.originalPacks.packs.default.name)
  assert.deepEqual(packs.packs.default.groups, base.originalPacks.packs.default.groups)
  assert.deepEqual(packs.packs.default.rows, {
    'server:alpha': { enabled: true },
    'server:beta': { enabled: false },
    'server:delta': { enabled: false },
    'server:gamma': { enabled: true },
  })
  assert.deepEqual(packs.packs.p1.rows, {
    'server:alpha': { enabled: false },
    'server:beta': { enabled: true },
  })
  assert.deepEqual(packs.packs.p1.groups, { g1: false, g2: true })
  assert.equal(packs.packs.p1.name, 'Pack One')
  assert.deepEqual(packs.packs.p2.rows, { 'server:gamma': { enabled: true } })
  assert.deepEqual(packs.packs.p3.groups, { g1: true })
  assert.equal(Object.hasOwn(packs.packs.p3, 'rows'), false)
  assert.deepEqual(packs.packs.p4.rows, { 'server:alpha': {} })
  for (const stale of ['own:', 'global:', 'mode', 'tools', 'description']) {
    assert.equal(packsText.includes(`"${stale}`), false, `packs.json 不应残留旧字段/行键：${stale}`)
  }
  for (const secret of ['OLD_TOOL_RULE_SENTINEL', 'OLD_DESCRIPTION_SENTINEL', 'P1_DESC_SENTINEL', 'P4_DESC_SENTINEL']) {
    assert.equal(packsText.includes(secret), false)
  }

  // groups.json：assignments 行键改写，groups 值原样保留。
  const groupsText = fs.readFileSync(path.join(mcpDir, 'groups.json'), 'utf8')
  const groups = JSON.parse(groupsText)
  assert.equal(groupsText, `${JSON.stringify(groups, null, 2)}\n`)
  assert.deepEqual(groups.groups, base.originalGroups.groups)
  assert.deepEqual(Object.keys(groups.assignments), ['server:beta', 'server:delta', 'server:gamma'])
  assert.deepEqual(groups.assignments, { 'server:beta': 'g1', 'server:delta': 'g2', 'server:gamma': 'g1' })

  // workspaces.json 字节不变；旧 servers.json 归档并从原位置移除。
  assert.equal(fs.readFileSync(path.join(mcpDir, 'workspaces.json'), 'utf8'), base.workspacesText)
  assert.equal(fs.existsSync(path.join(mcpDir, 'servers.json')), false)
  assert.equal(fs.existsSync(path.join(mcpDir, 'servers.json.migrated')), false)

  // 备份目录含所有原始文件（旧配置目录、凭据、profile patch）。
  for (const [rel, original] of [
    ['config/space-pack/mcp/servers.json', base.serversText],
    ['config/space-pack/mcp/packs.json', base.packsText],
    ['config/space-pack/mcp/groups.json', base.groupsText],
    ['config/space-pack/mcp/workspaces.json', base.workspacesText],
    ['.credentials.yaml', base.credentialsText],
    ['profiles/web/cordis.patch.yml', base.patchText],
  ]) {
    assert.equal(fs.readFileSync(path.join(backupDir, ...rel.split('/')), 'utf8'), original, `备份应逐字保存 ${rel}`)
  }

  // 重复 --apply：清单为空/无操作，文件与备份目录都不再变化。
  const afterApply = snap(home)
  const second = runCli(home, ['--apply'])
  assert.equal(second.status, 0, second.stderr)
  assert.equal(second.stderr, '')
  assert.match(second.stdout, /无操作/)
  assert.match(second.stdout, /未发现需要迁移的内容/)
  for (const secret of base.secrets) assert.equal(second.stdout.includes(secret), false)
  assert.deepEqual(snap(home), afterApply, '重复 apply 不得改写文件或新建备份')
})

test('重名冲突：目标已有同名 server 时拒绝覆盖且不落盘', (t) => {
  const home = makeHome(t)
  const secret = 'CONFLICT_ENV_SECRET_SENTINEL'
  writeRel(home, 'config/space-pack/mcp/servers.json', `${JSON.stringify({
    version: 1,
    servers: { alpha: { transport: 'stdio', command: 'new-command', env: { TOKEN: secret } } },
  }, null, 2)}\n`)
  writeRel(home, 'profiles/web/cordis.patch.yml', [
    '# 已有用户层 patch',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      alpha:',
    '        transport: stdio',
    '        command: existing-command',
    '        toolLoading: on-demand',
    '        enabled: true',
    '',
  ].join('\n'))
  const before = snap(home)
  const res = runCli(home, ['--apply'])
  assert.notEqual(res.status, 0)
  assert.match(res.stderr, /重名冲突/)
  assert.match(res.stderr, /alpha/)
  assert.equal(res.stderr.includes(secret), false, '错误输出不得泄露明文值')
  assert.equal(res.stdout.includes(secret), false, '错误路径 stdout 不得泄露明文值')
  assert.deepEqual(snap(home), before, '重名冲突必须发生在备份和写盘之前')
  assert.equal(fs.existsSync(path.join(home, 'state')), false)
  assert.equal(fs.existsSync(path.join(home, '.credentials.yaml')), false)
})

test('profile 用户层无 mcp-manager 行时追加到 profile patch，并新建 .credentials.yaml（无已有文件）', (t) => {
  const home = makeHome(t)
  const secret = 'NEW_CREDENTIAL_SECRET_SENTINEL'
  const patchText = [
    '# 用户层顶部注释',
    '- id: keep-me',
    "  name: '@example/keep-me'",
    '  config:',
    '    flag: true',
    '# 末尾注释',
    '',
  ].join('\n')
  writeRel(home, 'config/space-pack/mcp/servers.json', `${JSON.stringify({
    version: 1,
    servers: {
      solo: {
        transport: 'stdio',
        command: 'solo-command',
        env: { KEY: secret },
      },
    },
  }, null, 2)}\n`)
  writeRel(home, 'profiles/web/cordis.patch.yml', patchText)
  const originalPatch = yaml.parseDocument(patchText).toJS()

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assert.equal(applied.stdout.includes(secret), false, 'apply 清单不得泄露明文值')
  assert.ok(applied.stdout.includes('MCP_SOLO_ENV_KEY'))
  assert.match(applied.stdout, /追加 mcp-manager 条目/)
  assert.match(applied.stdout, /由官方 web bundle base 提供/)

  const credRead = readYamlFile(path.join(home, '.credentials.yaml'))
  assert.deepEqual(credRead.js, { version: 1, refs: { MCP_SOLO_ENV_KEY: secret } })

  const patchRead = readYamlFile(path.join(home, 'profiles', 'web', 'cordis.patch.yml'))
  assert.equal(patchRead.js.length, 2)
  assert.deepEqual(patchRead.js[0], originalPatch[0])
  assert.deepEqual(patchRead.js[1], {
    id: 'mcp-manager',
    config: {
      servers: {
        solo: {
          transport: 'stdio',
          command: 'solo-command',
          env: { KEY: '${credential:MCP_SOLO_ENV_KEY}' },
          toolLoading: 'on-demand',
          enabled: true,
        },
      },
    },
  })
  assert.ok(patchRead.text.includes('# 用户层顶部注释'))
  assert.ok(patchRead.text.includes('# 末尾注释'))
  assert.equal(fs.existsSync(path.join(home, 'config/space-pack/mcp/servers.json')), false)

  const backupDir = backupDirFrom(applied.stdout)
  assert.equal(fs.readFileSync(path.join(backupDir, 'profiles/web/cordis.patch.yml'), 'utf8'), patchText)
  assert.ok(fs.existsSync(path.join(backupDir, '.credentials.yaml')) === false, '新建且原不存在的凭据文件无需备份')
  assert.ok(fs.existsSync(path.join(backupDir, 'config/space-pack/mcp/servers.json')))

  const afterApply = snap(home)
  const second = runCli(home, ['--apply'])
  assert.equal(second.status, 0, second.stderr)
  assert.match(second.stdout, /无操作/)
  assert.deepEqual(snap(home), afterApply)
})

test('home 用户层拥有 mcp-manager 行时合并到 home patch，profile patch 原样不动', (t) => {
  const home = makeHome(t)
  const secret = 'HOME_SELECTION_SECRET_SENTINEL'
  const profileText = [
    '# profile 不拥有 mcp-manager，应保持不变',
    '- id: keep-profile',
    '  config:',
    '    y: 2',
    '',
  ].join('\n')
  const homePatchText = [
    '# home patch 注释',
    '- id: keep-home',
    '  config:',
    '    x: 1',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      existing-home:',
    '        transport: stdio',
    '        command: home-keep-command',
    '        toolLoading: eager',
    '        enabled: false',
    '# home 尾部注释',
    '',
  ].join('\n')
  writeRel(home, 'profiles/web/cordis.patch.yml', profileText)
  writeRel(home, 'cordis.patch.yml', homePatchText)
  writeRel(home, 'config/space-pack/mcp/servers.json', `${JSON.stringify({
    version: 1,
    servers: {
      solo: {
        transport: 'streamable-http',
        url: 'https://example.invalid/solo',
        headers: { 'X-Test': secret },
      },
    },
  }, null, 2)}\n`)

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assert.equal(applied.stdout.includes(secret), false)
  assert.ok(applied.stdout.includes('MCP_SOLO_HEADER_X_TEST'))
  assert.ok(applied.stdout.includes(path.join(home, 'cordis.patch.yml')))
  assert.match(applied.stdout, /全局 home 用户层（[^\n]*：含 id=mcp-manager 条目）/)
  assert.equal(fs.readFileSync(path.join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'), profileText, '未选中的 profile patch 必须保持原样')

  const homeRead = readYamlFile(path.join(home, 'cordis.patch.yml'))
  const originalHome = yaml.parseDocument(homePatchText).toJS()
  assert.equal(homeRead.js.length, 2)
  assert.deepEqual(homeRead.js[0], originalHome[0])
  assert.deepEqual(Object.keys(homeRead.js[1].config.servers), ['existing-home', 'solo'])
  assert.deepEqual(homeRead.js[1].config.servers['existing-home'], originalHome[1].config.servers['existing-home'])
  assert.deepEqual(homeRead.js[1].config.servers.solo, {
    transport: 'streamable-http',
    url: 'https://example.invalid/solo',
    headers: { 'X-Test': '${credential:MCP_SOLO_HEADER_X_TEST}' },
    toolLoading: 'on-demand',
    enabled: true,
  })
  assert.ok(homeRead.text.includes('# home patch 注释'))
  assert.ok(homeRead.text.includes('# home 尾部注释'))
  assert.equal(homeRead.text.includes(secret), false)

  const creds = readYamlFile(path.join(home, '.credentials.yaml')).js
  assert.deepEqual(creds, { version: 1, refs: { MCP_SOLO_HEADER_X_TEST: secret } })

  const backupDir = backupDirFrom(applied.stdout)
  assert.equal(fs.readFileSync(path.join(backupDir, 'cordis.patch.yml'), 'utf8'), homePatchText)
  assert.equal(fs.existsSync(path.join(backupDir, 'profiles/web/cordis.patch.yml')), false)
  assert.ok(fs.existsSync(path.join(backupDir, 'config/space-pack/mcp/servers.json')))
})

test('行键冲突：packs.json 或 groups.json 中 own:x 与 global:x 映射到同一 server:x 时拒绝且不写盘', (t) => {
  for (const kind of ['packs', 'groups']) {
    const home = makeHome(t)
    if (kind === 'packs') {
      writeRel(home, 'config/space-pack/mcp/packs.json', `${JSON.stringify({
        version: 1,
        ui: { showChip: true, defaultTab: 'groups' },
        packs: {
          default: {
            name: '默认',
            rows: {
              'own:x': { enabled: true, mode: 'eager' },
              'global:x': { enabled: false, mode: 'lazy' },
            },
          },
        },
      }, null, 2)}\n`)
    } else {
      writeRel(home, 'config/space-pack/mcp/groups.json', `${JSON.stringify({
        version: 1,
        groups: [{ id: 'g1', name: 'Group One' }],
        assignments: { 'own:x': 'g1', 'global:x': 'g1' },
      }, null, 2)}\n`)
    }
    const before = snap(home)
    const res = runCli(home, ['--apply'])
    assert.notEqual(res.status, 0, `${kind} 冲突应失败`)
    assert.match(res.stderr, /行键冲突/)
    assert.match(res.stderr, /own:x/)
    assert.match(res.stderr, /global:x/)
    assert.match(res.stderr, /server:x/)
    assert.deepEqual(snap(home), before, `${kind} 冲突不得写盘或创建备份`)
  }
})

test('参数互斥：同时给出 --dry-run 与 --apply 时报错且不写盘', (t) => {
  const home = makeHome(t)
  const before = snap(home)
  const res = runCli(home, ['--dry-run', '--apply'])
  assert.notEqual(res.status, 0)
  assert.match(res.stderr, /互斥/)
  assert.equal(res.stdout, '')
  assert.deepEqual(snap(home), before)
})
