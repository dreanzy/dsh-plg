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
const script = path.join(repoRoot, 'scripts', 'migrate-mcp-url-secrets.mjs')
const tmpBase = path.join(repoRoot, '.tmp', 'mcp-url-secrets-test')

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

function writeRel(home, rel, content, mode) {
  const abs = path.join(home, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  if (mode !== undefined) {
    try { fs.chmodSync(abs, mode) } catch { /* Windows 上忽略 POSIX 权限 */ }
  }
  return abs
}

function childEnv(extra = {}) {
  const env = { ...process.env }
  for (const key of ['DSH_HOME', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL', 'DSH_SHELL']) delete env[key]
  return { ...env, ...extra }
}

function runCli(home, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args, '--home', home, '--profile', 'web'], {
    encoding: 'utf8',
    env: childEnv(extraEnv),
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
  assert.ok(match, 'apply 清单应包含「备份目录：」行')
  return match[1].trim()
}

function assertNoLeaks(text, secrets, label) {
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, `${label} 泄露了明文值（脱敏断言）`)
  }
}

function seedMain(home) {
  const rawToken = 'REAL_%2Btoken+value==JOPLIN_SENTINEL'
  const rawDoc = 'DOC%2Fkey+eq==WECOM_DOC_SENTINEL'
  const rawMsg = 'original-wecom-secret'
  const joplinNew = `https://joplin.example.invalid:8443/clipper?x=1&token=\${credential:MCP_JOPLIN_URL_TOKEN_3}&foo=bar&encoded=a%2Fb+c%3D&fragmentFlag=keep#frag-?token=kept`
  const docNew = `https://wecom.example.invalid/doc/mcp?lang=zh&apikey=\${credential:MCP_WECOM_DOC_URL_APIKEY}&x=1&foo=bar`
  const msgNew = `https://wecom.example.invalid/msg/mcp?x=1&apikey=\${credential:MCP_WECOM_MSG_URL_APIKEY}&foo=bar`
  const credentialsText = [
    '# 凭据存储顶部注释：保留',
    'version: 1',
    'records:',
    '  # 保留记录注释',
    '  demo/owner:',
    '    kind: grant',
    '    payload:',
    '      type: oauth',
    '      access: KEEP_RECORD_SENTINEL',
    '      expires: 1234567890',
    'refs:',
    '  # 保留其他引用注释',
    '  DEEPSEEK_API_KEY: KEEP_REF_SENTINEL',
    '  MCP_JOPLIN_URL_TOKEN: old-token-conflict-1',
    '  MCP_JOPLIN_URL_TOKEN_2: old-token-conflict-2',
    '  MCP_WECOM_MSG_URL_APIKEY: original-wecom-secret',
    'customTopLevel:',
    '  note: KEEP_CUSTOM_TOP_LEVEL_SENTINEL',
    '',
  ].join('\n')
  const patchText = [
    '# 顶部注释：保留我',
    '- id: keep-before',
    "  name: '@example/keep-before'",
    '  config:',
    '    note: keep-before-note',
    '# mcp-manager 注释保留',
    '- id: mcp-manager',
    "  name: '@deepseek-ai/dsh-mcp-manager'",
    '  inject: [credentials]',
    '  config:',
    '    # servers 注释保留',
    '    servers:',
    '      keep-existing: # 已有服务器行内注释保留',
    '        transport: stdio',
    '        command: keep-command',
    '        args: [--keep]',
    '        env:',
    '          KEEP_ENV: keep-literal-value',
    '        toolLoading: eager',
    '        enabled: false',
    '        startupTimeoutMs: 4321',
    '      joplin: # joplin 服务器注释保留',
    '        transport: streamable-http',
    `        url: 'https://joplin.example.invalid:8443/clipper?x=1&token=${rawToken}&foo=bar&encoded=a%2Fb+c%3D&fragmentFlag=keep#frag-?token=kept' # joplin url 行内注释保留`,
    '        headers:',
    '          X-Keep: keep-header-value',
    '        toolLoading: on-demand',
    '        enabled: true',
    '      wecom-doc:',
    '        transport: streamable-http',
    `        url: 'https://wecom.example.invalid/doc/mcp?lang=zh&apikey=${rawDoc}&x=1&foo=bar' # wecom-doc url 注释保留`,
    '        enabled: false',
    '      wecom-msg:',
    '        transport: streamable-http',
    '        # wecom-msg url 前注释保留',
    `        url: 'https://wecom.example.invalid/msg/mcp?x=1&apikey=${rawMsg}&foo=bar'`,
    '        toolLoading: on-demand',
    '        enabled: true',
    '- id: keep-after',
    '  config:',
    '    value: 42',
    '# 底部注释：保留我',
    '',
  ].join('\n')
  writeRel(home, '.credentials.yaml', credentialsText, 0o600)
  const patchFile = writeRel(home, 'profiles/web/cordis.patch.yml', patchText, 0o640)
  const originalCred = yaml.parseDocument(credentialsText).toJS()
  const originalPatch = yaml.parseDocument(patchText).toJS()
  const leaks = [
    rawToken, rawDoc, rawMsg, 'JOPLIN_SENTINEL', 'WECOM_DOC_SENTINEL',
    'old-token-conflict-1', 'old-token-conflict-2', 'KEEP_RECORD_SENTINEL',
    'KEEP_REF_SENTINEL', 'KEEP_CUSTOM_TOP_LEVEL_SENTINEL', '%2Btoken', 'DOC%2Fkey',
    'joplin.example.invalid', 'wecom.example.invalid',
  ]
  return {
    rawToken, rawDoc, rawMsg, joplinNew, docNew, msgNew, credentialsText, patchText,
    patchFile, originalCred, originalPatch, leaks,
  }
}

test('主夹具：默认 dry-run 零写入且脱敏；--apply 改写三台服务器并保留编码/顺序/其它内容；备份、自检、幂等', (t) => {
  const home = makeHome(t)
  const base = seedMain(home)
  const credFile = path.join(home, '.credentials.yaml')
  const before = snap(home)

  const dry = runCli(home)
  assert.equal(dry.status, 0, dry.stderr)
  assert.equal(dry.stderr, '')
  assert.match(dry.stdout, /dry-run/)
  assert.match(dry.stdout, /未写入任何文件/)
  assertNoLeaks(dry.stdout + dry.stderr, base.leaks, 'dry-run')
  assert.match(dry.stdout, /server=joplin 参数=token 引用=MCP_JOPLIN_URL_TOKEN_3 动作=新增 复用已有ref=否/)
  assert.match(dry.stdout, /server=wecom-doc 参数=apikey 引用=MCP_WECOM_DOC_URL_APIKEY 动作=新增 复用已有ref=否/)
  assert.match(dry.stdout, /server=wecom-msg 参数=apikey 引用=MCP_WECOM_MSG_URL_APIKEY 动作=复用已有同值引用 复用已有ref=是/)
  assert.deepEqual(snap(home), before, '默认 dry-run 不得改写任何文件或创建备份/临时文件')
  assert.equal(fs.existsSync(path.join(home, 'state')), false, 'dry-run 不得创建 state/备份目录')
  assert.equal(fs.existsSync(credFile), true)

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assertNoLeaks(applied.stdout + applied.stderr, base.leaks, 'apply')
  assert.match(applied.stdout, /写后自检：通过/)
  assert.match(applied.stdout, /server=joplin 参数=token 引用=MCP_JOPLIN_URL_TOKEN_3 动作=新增/)
  assert.match(applied.stdout, /server=wecom-msg 参数=apikey 引用=MCP_WECOM_MSG_URL_APIKEY 动作=复用已有同值引用/)
  assert.match(applied.stdout, /新增写入 refs（2 个）：MCP_JOPLIN_URL_TOKEN_3、MCP_WECOM_DOC_URL_APIKEY/)
  const backupDir = backupDirFrom(applied.stdout)
  assert.ok(backupDir.startsWith(path.join(home, 'state', 'space-pack', 'mcp', 'backup-url-secrets-')))

  // patch：仅三台 url 变化；非敏感参数、顺序、编码、fragment、其它条目/字段/注释全部保留。
  const patchRead = readYamlFile(base.patchFile)
  assert.equal(patchRead.js.length, base.originalPatch.length)
  assert.deepEqual(patchRead.js[0], base.originalPatch[0])
  assert.deepEqual(patchRead.js[2], base.originalPatch[2])
  const row = patchRead.js[1]
  const origRow = base.originalPatch[1]
  assert.deepEqual(Object.keys(row), Object.keys(origRow))
  assert.equal(row.name, origRow.name)
  assert.deepEqual(row.inject, origRow.inject)
  assert.deepEqual(Object.keys(row.config.servers), Object.keys(origRow.config.servers))
  assert.deepEqual(row.config.servers['keep-existing'], origRow.config.servers['keep-existing'])
  assert.deepEqual(row.config.servers.joplin, { ...origRow.config.servers.joplin, url: base.joplinNew })
  assert.equal(row.config.servers.joplin.url, base.joplinNew)
  assert.equal(row.config.servers['wecom-doc'].url, base.docNew)
  assert.equal(row.config.servers['wecom-msg'].url, base.msgNew)
  assert.deepEqual(row.config.servers['wecom-doc'], { ...origRow.config.servers['wecom-doc'], url: base.docNew })
  assert.deepEqual(row.config.servers['wecom-msg'], { ...origRow.config.servers['wecom-msg'], url: base.msgNew })
  for (const comment of [
    '# 顶部注释：保留我', '# mcp-manager 注释保留', '# servers 注释保留',
    '# 已有服务器行内注释保留', '# joplin 服务器注释保留', '# joplin url 行内注释保留',
    '# wecom-doc url 注释保留', '# wecom-msg url 前注释保留', '# 底部注释：保留我',
  ]) {
    assert.ok(patchRead.text.includes(comment), `patch 应保留注释：${comment}`)
  }
  for (const raw of [base.rawToken, base.rawDoc, base.rawMsg]) {
    assert.equal(patchRead.text.includes(raw), false, 'patch 不应残留被迁移的原值')
  }

  // 凭据存储：保留 version/records/其它 refs/注释；新增逐字原值，冲突 _3，复用 existing 不覆盖。
  const credRead = readYamlFile(credFile)
  const cred = credRead.js
  assert.deepEqual(Object.keys(cred), Object.keys(base.originalCred))
  assert.equal(cred.version, 1)
  assert.deepEqual(cred.records, base.originalCred.records)
  assert.deepEqual(cred.customTopLevel, base.originalCred.customTopLevel)
  assert.equal(cred.refs.DEEPSEEK_API_KEY, base.originalCred.refs.DEEPSEEK_API_KEY)
  assert.equal(cred.refs.MCP_JOPLIN_URL_TOKEN, 'old-token-conflict-1')
  assert.equal(cred.refs.MCP_JOPLIN_URL_TOKEN_2, 'old-token-conflict-2')
  assert.equal(cred.refs.MCP_JOPLIN_URL_TOKEN_3, base.rawToken)
  assert.equal(cred.refs.MCP_WECOM_DOC_URL_APIKEY, base.rawDoc)
  assert.equal(cred.refs.MCP_WECOM_MSG_URL_APIKEY, base.rawMsg)
  assert.equal(Object.hasOwn(cred.refs, 'MCP_JOPLIN_URL_TOKEN_4'), false)
  assert.equal(Object.hasOwn(cred.refs, 'MCP_WECOM_MSG_URL_APIKEY_2'), false)
  for (const comment of ['# 凭据存储顶部注释：保留', '# 保留记录注释', '# 保留其他引用注释']) {
    assert.ok(credRead.text.includes(comment), `凭据文件应保留注释：${comment}`)
  }

  // 备份：逐字节一致，路径保留相对 home；权限在 POSIX 上 owner-only / 保持原 mode。
  for (const [rel, original] of [
    ['.credentials.yaml', base.credentialsText],
    ['profiles/web/cordis.patch.yml', base.patchText],
  ]) {
    const backupFile = path.join(backupDir, ...rel.split('/'))
    assert.ok(fs.existsSync(backupFile), `备份应包含 ${rel}`)
    assert.deepEqual(fs.readFileSync(backupFile), Buffer.from(original, 'utf8'), `备份应逐字节保存 ${rel}`)
  }
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(backupDir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.join(backupDir, '.credentials.yaml')).mode & 0o777, 0o600)
    assert.equal(fs.statSync(path.join(backupDir, 'profiles/web/cordis.patch.yml')).mode & 0o777, 0o640)
    assert.equal(fs.statSync(credFile).mode & 0o777, 0o600)
    assert.equal(fs.statSync(base.patchFile).mode & 0o777, 0o640)
  }
  assert.equal(fs.readdirSync(path.dirname(base.patchFile)).some((n) => n.includes('.tmp')), false, '不应残留临时文件')

  // 重复 --apply：no-op、不新建备份、不改写文件。
  const afterApply = snap(home)
  const second = runCli(home, ['--apply'])
  assert.equal(second.status, 0, second.stderr)
  assert.equal(second.stderr, '')
  assert.match(second.stdout, /无操作/)
  assert.match(second.stdout, /未发现需要从 URL query 迁移的凭据/)
  assert.match(second.stdout, /动作=跳过 原因=已是整串凭据模板/)
  assertNoLeaks(second.stdout + second.stderr, base.leaks, '重复 apply')
  assert.deepEqual(snap(home), afterApply, '重复 apply 不得改写文件或新建备份')
})

test('新建 .credentials.yaml：同值多敏感参数各用各的引用，保留已模板化参数与非敏感参数', (t) => {
  const home = makeHome(t)
  const rawEdge = '%2BSAME+value%3D==EDGE_SENTINEL'
  const rawTpl = 'TPL%2Fapikey+value==TPL_SENTINEL'
  const edgeRawUrl = `https://edge.example.invalid:9443/mcp?foo=bar&token=${rawEdge}&api_key=${rawEdge}&x=1&keep=a%2Fb+c%3D#frag`
  const edgeNewUrl = `https://edge.example.invalid:9443/mcp?foo=bar&token=\${credential:MCP_EDGE_URL_TOKEN}&api_key=\${credential:MCP_EDGE_URL_API_KEY}&x=1&keep=a%2Fb+c%3D#frag`
  const tplRawUrl = `https://tpl.example.invalid/mcp?token=\${credential:MCP_TPL_URL_TOKEN}&x=1&apikey=${rawTpl}#keep`
  const tplNewUrl = `https://tpl.example.invalid/mcp?token=\${credential:MCP_TPL_URL_TOKEN}&x=1&apikey=\${credential:MCP_TPL_URL_APIKEY}#keep`
  const patchText = [
    '# 顶部注释保留',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      edge:',
    '        transport: streamable-http',
    `        url: '${edgeRawUrl}' # edge 行内注释保留`,
    '        enabled: true',
    '      tpl:',
    '        transport: streamable-http',
    `        url: '${tplRawUrl}'`,
    '        enabled: true',
    '# 底部注释保留',
    '',
  ].join('\n')
  const patchFile = writeRel(home, 'profiles/web/cordis.patch.yml', patchText, 0o640)
  const before = snap(home)

  const dry = runCli(home)
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /将新建/)
  assert.match(dry.stdout, /server=tpl 参数=token 动作=跳过 原因=已是整串凭据模板 引用=MCP_TPL_URL_TOKEN/)
  assert.deepEqual(snap(home), before, 'dry-run 不得创建凭据文件或备份')

  const leaks = [rawEdge, rawTpl, 'EDGE_SENTINEL', 'TPL_SENTINEL', '%2BSAME', 'TPL%2Fapikey']
  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assertNoLeaks(applied.stdout + applied.stderr, leaks, '新建凭据 apply')
  assert.match(applied.stdout, /写后自检：通过/)
  assert.match(applied.stdout, /已新建（version: 1, refs）/)
  const credFile = path.join(home, '.credentials.yaml')
  const credRead = readYamlFile(credFile)
  assert.deepEqual(Object.keys(credRead.js), ['version', 'refs'])
  assert.equal(credRead.js.version, 1)
  assert.deepEqual(credRead.js.refs, {
    MCP_EDGE_URL_API_KEY: rawEdge,
    MCP_EDGE_URL_TOKEN: rawEdge,
    MCP_TPL_URL_APIKEY: rawTpl,
  })
  assert.equal(Object.hasOwn(credRead.js.refs, 'MCP_TPL_URL_TOKEN'), false, '已模板化的参数不应重复写入凭据')

  const patchRead = readYamlFile(patchFile)
  assert.equal(patchRead.js.length, 1)
  const servers = patchRead.js[0].config.servers
  assert.equal(servers.edge.url, edgeNewUrl)
  assert.equal(servers.tpl.url, tplNewUrl)
  assert.match(servers.edge.url, /foo=bar&token=\$\{credential:MCP_EDGE_URL_TOKEN\}&api_key=\$\{credential:MCP_EDGE_URL_API_KEY\}&x=1&keep=a%2Fb\+c%3D#frag$/)
  for (const comment of ['# 顶部注释保留', '# edge 行内注释保留', '# 底部注释保留']) {
    assert.ok(patchRead.text.includes(comment), `应保留注释：${comment}`)
  }
  const backupDir = backupDirFrom(applied.stdout)
  assert.ok(fs.existsSync(path.join(backupDir, 'profiles/web/cordis.patch.yml')))
  assert.equal(fs.existsSync(path.join(backupDir, '.credentials.yaml')), false, '原本不存在的凭据文件无需备份')
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(credFile).mode & 0o777, 0o600)
    assert.equal(fs.statSync(path.join(backupDir, 'profiles/web/cordis.patch.yml')).mode & 0o777, 0o640)
    assert.equal(fs.statSync(patchFile).mode & 0o777, 0o640)
  }
})

test('空值、userinfo 与疑似敏感路径：仅 warning、不改不支持内容；全无迁移时 apply 为 no-op 不创建备份', (t) => {
  const home = makeHome(t)
  const userPass = 'USERINFO_WARN_ONLY_SENTINEL'
  const pathToken = 'PATH_WARN_ONLY_SENTINEL_abcdef1234567890'
  const rawUrl = `https://u:${userPass}@warn.example.invalid/token/${pathToken}?token=&apikey&x=1#frag`
  const patchText = [
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      warn-only:',
    '        transport: streamable-http',
    `        url: '${rawUrl}'`,
    '        enabled: true',
    '',
  ].join('\n')
  writeRel(home, 'profiles/web/cordis.patch.yml', patchText)
  const before = snap(home)

  const dry = runCli(home)
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /dry-run 预演：无操作/)
  assert.match(dry.stdout, /未写入任何文件/)
  assert.match(dry.stdout, /userinfo/)
  assert.match(dry.stdout, /路径含疑似敏感段/)
  assert.match(dry.stdout, /为空值/)
  assertNoLeaks(dry.stdout + dry.stderr, [userPass, pathToken, 'warn.example.invalid'], 'warning dry-run')

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assert.match(applied.stdout, /apply：无操作/)
  assert.match(applied.stdout, /未创建备份，未写入任何文件/)
  assert.match(applied.stdout, /userinfo/)
  assert.match(applied.stdout, /路径含疑似敏感段/)
  assert.match(applied.stdout, /为空值/)
  assertNoLeaks(applied.stdout + applied.stderr, [userPass, pathToken, 'warn.example.invalid'], 'warning apply')
  assert.deepEqual(snap(home), before, '仅 warning 时 apply 不得改写任何文件或创建备份/凭据文件')
  assert.equal(fs.existsSync(path.join(home, '.credentials.yaml')), false)
  assert.equal(fs.existsSync(path.join(home, 'state')), false)
})

test('混合 warning：可迁移 query 仍迁移、冲突生成 _2；不支持/空值保留原样且不泄露', (t) => {
  const home = makeHome(t)
  const userPass = 'USERINFO_MIXED_SENTINEL'
  const pathToken = 'PATH_MIXED_SENTINEL_1234567890abcdef'
  const mixedSecret = 'MIXED_SECRET_SENTINEL_%2F'
  const tplPrefix = 'prefix-${credential:X}'
  const badToken = 'MALFORMED_TOKEN_SENTINEL'
  const conflictToken = 'CONFLICT_TOKEN_SENTINEL_%2F'
  const existingOther = 'OTHER_DIFFERENT_TOKEN_SENTINEL'
  const warnRaw = `https://u:${userPass}@warn.example.invalid/token/${pathToken}?secret=${mixedSecret}&token=&apikey&x=1#keepToken=keep`
  const warnNew = `https://u:${userPass}@warn.example.invalid/token/${pathToken}?secret=\${credential:MCP_WARN_SRV_URL_SECRET}&token=&apikey&x=1#keepToken=keep`
  const tplRaw = `https://tpl.example.invalid/mcp?token=${tplPrefix}&x=1`
  const badRaw = `not-a-url?token=${badToken}`
  const conflictRaw = `https://conflict.example.invalid/mcp?x=1&token=${conflictToken}&foo=bar`
  const conflictNew = `https://conflict.example.invalid/mcp?x=1&token=\${credential:MCP_CONFLICT_SRV_URL_TOKEN_2}&foo=bar`
  const credentialsText = [
    '# 已有凭据注释保留',
    'version: 1',
    'refs:',
    `  MCP_CONFLICT_SRV_URL_TOKEN: ${existingOther}`,
    '',
  ].join('\n')
  writeRel(home, '.credentials.yaml', credentialsText, 0o600)
  const patchText = [
    '# patch 注释保留',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      warn-srv:',
    '        transport: streamable-http',
    `        url: '${warnRaw}'`,
    '        enabled: true',
    '      tpl-srv:',
    '        transport: streamable-http',
    `        url: '${tplRaw}'`,
    '        enabled: true',
    '      bad-srv:',
    '        transport: streamable-http',
    `        url: '${badRaw}'`,
    '        enabled: true',
    '      conflict-srv:',
    '        transport: streamable-http',
    `        url: '${conflictRaw}'`,
    '        enabled: true',
    '',
  ].join('\n')
  const patchFile = writeRel(home, 'profiles/web/cordis.patch.yml', patchText, 0o640)
  const before = snap(home)
  const leaks = [
    userPass, pathToken, mixedSecret, 'MIXED_SECRET_SENTINEL', tplPrefix, badToken,
    conflictToken, existingOther, 'conflict.example.invalid', 'warn.example.invalid',
  ]

  const dry = runCli(home)
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /dry-run/)
  assertNoLeaks(dry.stdout + dry.stderr, leaks, '混合 warning dry-run')
  assert.deepEqual(snap(home), before, 'dry-run 零写入')

  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assertNoLeaks(applied.stdout + applied.stderr, leaks, '混合 warning apply')
  assert.match(applied.stdout, /写后自检：通过/)
  for (const warning of [/userinfo/, /路径含疑似敏感段/, /为空值/, /无法解析为合法 URL/, /含部分或非整串模板/]) {
    assert.match(applied.stdout, warning)
  }
  assert.match(applied.stdout, /server=warn-srv 参数=secret 引用=MCP_WARN_SRV_URL_SECRET 动作=新增/)
  assert.match(applied.stdout, /server=conflict-srv 参数=token 引用=MCP_CONFLICT_SRV_URL_TOKEN_2 动作=新增/)
  assert.match(applied.stdout, /server=tpl-srv 参数=token 动作=跳过 原因=含部分或非整串模板（不支持）/)
  assert.equal(applied.stdout.includes('MCP_CONFLICT_SRV_URL_TOKEN_3'), false)

  const patchRead = readYamlFile(patchFile)
  const servers = patchRead.js[0].config.servers
  assert.equal(servers['warn-srv'].url, warnNew)
  assert.equal(servers['tpl-srv'].url, tplRaw, '部分模板不自动改写')
  assert.equal(servers['bad-srv'].url, badRaw, '无法解析的 URL 不自动改写')
  assert.equal(servers['conflict-srv'].url, conflictNew)
  assert.match(servers['warn-srv'].url, /\?secret=\$\{credential:MCP_WARN_SRV_URL_SECRET\}&token=&apikey&x=1#keepToken=keep$/)
  assert.ok(patchRead.text.includes('# patch 注释保留'))

  const credRead = readYamlFile(path.join(home, '.credentials.yaml'))
  assert.equal(credRead.js.refs.MCP_CONFLICT_SRV_URL_TOKEN, existingOther)
  assert.equal(credRead.js.refs.MCP_CONFLICT_SRV_URL_TOKEN_2, conflictToken)
  assert.equal(credRead.js.refs.MCP_WARN_SRV_URL_SECRET, mixedSecret)
  for (const absent of ['MCP_WARN_SRV_URL_TOKEN', 'MCP_WARN_SRV_URL_APIKEY', 'MCP_BAD_SRV_URL_TOKEN', 'MCP_TPL_SRV_URL_TOKEN']) {
    assert.equal(Object.hasOwn(credRead.js.refs, absent), false, `${absent} 不应写入 refs`)
  }
  assert.ok(credRead.text.includes('# 已有凭据注释保留'))
  const backupDir = backupDirFrom(applied.stdout)
  assert.deepEqual(fs.readFileSync(path.join(backupDir, '.credentials.yaml')), Buffer.from(credentialsText, 'utf8'))
  assert.deepEqual(fs.readFileSync(path.join(backupDir, 'profiles/web/cordis.patch.yml')), Buffer.from(patchText, 'utf8'))
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(backupDir, '.credentials.yaml')).mode & 0o777, 0o600)
    assert.equal(fs.statSync(patchFile).mode & 0o777, 0o640)
  }
})

test('并发修改：分析后目标文件被改动，apply 在备份/写盘前中止且不半写', (t) => {
  const home = makeHome(t)
  const secret = 'RACE_SECRET_SENTINEL_%2B'
  const patchText = [
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      race:',
    '        transport: streamable-http',
    `        url: 'https://race.example.invalid/mcp?token=${secret}&x=1'`,
    '        enabled: true',
    '',
  ].join('\n')
  const patchFile = writeRel(home, 'profiles/web/cordis.patch.yml', patchText)
  const hookDir = fs.mkdtempSync(path.join(tmpBase, 'hook-'))
  t.after(() => { fs.rmSync(hookDir, { recursive: true, force: true }) })
  const hookFile = path.join(hookDir, 'race-hook.cjs')
  fs.writeFileSync(hookFile, [
    "const fs = require('node:fs')",
    "const path = require('node:path')",
    "const target = path.resolve(process.env.MIGRATE_TEST_RACE_TARGET)",
    'const originalRead = fs.readFileSync',
    'const originalWrite = fs.writeFileSync',
    'let mutated = false',
    'fs.readFileSync = function patchedRead(file, ...rest) {',
    '  const result = originalRead.call(this, file, ...rest)',
    "  if (!mutated && typeof file === 'string' && path.resolve(file) === target) {",
    '    mutated = true',
    "    originalWrite(target, result.toString('utf8') + '\\n# concurrent edit\\n')",
    '  }',
    '  return result',
    '}',
    '',
  ].join('\n'))
  const res = spawnSync(process.execPath, ['--require', hookFile, script, '--apply', '--home', home, '--profile', 'web'], {
    encoding: 'utf8',
    env: childEnv({ MIGRATE_TEST_RACE_TARGET: patchFile }),
    cwd: repoRoot,
    timeout: 30000,
  })
  assert.notEqual(res.status, 0, '检测到并发修改应中止')
  assert.equal(res.stdout, '')
  assert.match(res.stderr, /发生变化|并发修改/)
  assertNoLeaks(res.stdout + res.stderr, [secret, 'RACE_SECRET_SENTINEL', '%2B'], '并发中止')
  const after = fs.readFileSync(patchFile, 'utf8')
  assert.equal(after, `${patchText}\n# concurrent edit\n`, '并发写入者的内容不得被覆盖')
  assert.equal(fs.existsSync(path.join(home, '.credentials.yaml')), false, '中止时不得创建凭据文件')
  assert.equal(fs.existsSync(path.join(home, 'state')), false, '中止时不得创建备份')
})

test('CLI 与目标发现：参数互斥、找不到 mcp-manager 报错、profile 无条目时回退 home 并保留 profile', (t) => {
  const emptyHome = makeHome(t)
  const beforeEmpty = snap(emptyHome)
  const exclusive = runCli(emptyHome, ['--dry-run', '--apply'])
  assert.notEqual(exclusive.status, 0)
  assert.match(exclusive.stderr, /互斥/)
  assert.equal(exclusive.stdout, '')
  assert.deepEqual(snap(emptyHome), beforeEmpty)

  const missingHome = makeHome(t)
  writeRel(missingHome, 'profiles/web/cordis.patch.yml', '- id: keep-me\n  config:\n    x: 1\n')
  const beforeMissing = snap(missingHome)
  const missing = runCli(missingHome)
  assert.notEqual(missing.status, 0)
  assert.equal(missing.stdout, '')
  assert.match(missing.stderr, /未找到 id=mcp-manager 条目/)
  assert.match(missing.stderr, /不新增条目/)
  assert.deepEqual(snap(missingHome), beforeMissing)

  const home = makeHome(t)
  const profileText = '# profile 无 mcp-manager，应原样保留\n- id: keep-profile\n  config:\n    y: 2\n'
  const homeSecret = 'HOME_FALLBACK_SECRET_SENTINEL_%2F'
  const homePatchText = [
    '# home 顶层注释保留',
    '- id: mcp-manager',
    '  config:',
    '    servers:',
    '      home-srv:',
    '        transport: streamable-http',
    `        url: 'https://home.example.invalid/mcp?x=1&apikey=${homeSecret}&foo=bar'`,
    '        enabled: true',
    '# home 底部注释保留',
    '',
  ].join('\n')
  writeRel(home, 'profiles/web/cordis.patch.yml', profileText)
  const homePatchFile = writeRel(home, 'cordis.patch.yml', homePatchText)
  const applied = runCli(home, ['--apply'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(applied.stderr, '')
  assertNoLeaks(applied.stdout + applied.stderr, [homeSecret, 'HOME_FALLBACK_SECRET_SENTINEL'], 'home 回退')
  assert.match(applied.stdout, new RegExp(`目标用户层 patch：${homePatchFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  assert.match(applied.stdout, /server=home-srv 参数=apikey 引用=MCP_HOME_SRV_URL_APIKEY/)
  assert.equal(fs.readFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), 'utf8'), profileText, 'profile patch 必须保持原样')
  const homeRead = readYamlFile(homePatchFile)
  assert.equal(homeRead.js[0].config.servers['home-srv'].url, 'https://home.example.invalid/mcp?x=1&apikey=${credential:MCP_HOME_SRV_URL_APIKEY}&foo=bar')
  assert.ok(homeRead.text.includes('# home 顶层注释保留'))
  assert.ok(homeRead.text.includes('# home 底部注释保留'))
  const cred = readYamlFile(path.join(home, '.credentials.yaml')).js
  assert.deepEqual(cred, { version: 1, refs: { MCP_HOME_SRV_URL_APIKEY: homeSecret } })
})

test('已有 .credentials.yaml 但无 refs：新建 refs 并保留 version/records/注释；纯注释空文档也可用', (t) => {
  const raw = 'NO_REFS_RAW_SENTINEL_%2B=='
  const recordSecret = 'KEEP_RECORD_SENTINEL'
  for (const variant of ['version-records', 'comment-only']) {
    const home = makeHome(t)
    const credentialsText = variant === 'version-records'
      ? [
        '# 凭据文件头部注释保留',
        'version: 1',
        'records:',
        '  # 记录注释保留',
        '  demo/owner:',
        '    kind: grant',
        '    payload:',
        '      type: oauth',
        `      access: ${recordSecret}`,
        '',
      ].join('\n')
      : '# 仅注释的凭据文件保留\n'
    writeRel(home, '.credentials.yaml', credentialsText, 0o600)
    const patchText = [
      '- id: mcp-manager',
      '  config:',
      '    servers:',
      '      norefs:',
      '        transport: streamable-http',
      `        url: 'https://norefs.example.invalid/mcp?token=${raw}&x=1'`,
      '        enabled: true',
      '',
    ].join('\n')
    const patchFile = writeRel(home, 'profiles/web/cordis.patch.yml', patchText)
    const applied = runCli(home, ['--apply'])
    assert.equal(applied.status, 0, applied.stderr)
    assert.equal(applied.stderr, '')
    assertNoLeaks(applied.stdout + applied.stderr, [raw, 'NO_REFS_RAW_SENTINEL', recordSecret, 'norefs.example.invalid'], `无 refs 凭据 ${variant}`)
    assert.match(applied.stdout, /写后自检：通过/)
    const credRead = readYamlFile(path.join(home, '.credentials.yaml'))
    assert.equal(credRead.js.version, 1)
    assert.deepEqual(credRead.js.refs, { MCP_NOREFS_URL_TOKEN: raw })
    if (variant === 'version-records') {
      assert.deepEqual(credRead.js.records, {
        'demo/owner': { kind: 'grant', payload: { type: 'oauth', access: recordSecret } },
      })
      for (const comment of ['# 凭据文件头部注释保留', '# 记录注释保留']) {
        assert.ok(credRead.text.includes(comment), `凭据文件应保留注释：${comment}`)
      }
    } else {
      assert.ok(credRead.text.includes('# 仅注释的凭据文件保留'))
    }
    const patchRead = readYamlFile(patchFile)
    assert.equal(patchRead.js[0].config.servers.norefs.url, 'https://norefs.example.invalid/mcp?token=${credential:MCP_NOREFS_URL_TOKEN}&x=1')
    const backupDir = backupDirFrom(applied.stdout)
    assert.deepEqual(fs.readFileSync(path.join(backupDir, '.credentials.yaml')), Buffer.from(credentialsText, 'utf8'))
  }
})
