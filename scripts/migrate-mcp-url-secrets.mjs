#!/usr/bin/env node
/**
 * 一次性补迁：官方 mcp-manager 用户层 patch 中 servers.<name>.url 的 query 内嵌凭据 → 官方凭据存储。
 *
 * 默认只读（dry-run）；仅 `--apply` 才会先备份再写盘。只改写敏感 query 参数的原始值区间，
 * 不重新序列化 URL，不改 userinfo / path / 非敏感参数 / fragment，也不新增 mcp-manager 或 server 条目。
 * 清单与错误消息只输出 server 名、参数名、引用名、动作、路径与 warning，绝不输出 URL 或参数原值。
 * shortcut: 只处理 query 中的敏感参数；userinfo 与疑似敏感路径只告警不自动迁移。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const USAGE = [
  '用法：node scripts/migrate-mcp-url-secrets.mjs [--dry-run | --apply] [--home <dir>] [--profile <name>]',
  '',
  '默认 dry-run：只读校验并输出中文补迁清单，不写任何文件、不创建备份或临时文件。',
  '  --apply          先备份再写盘（不要对正在运行的 DSH home 直接执行）',
  '  --dry-run        显式预演；与 --apply 互斥（默认模式就是 dry-run）',
  '  --home <dir>     指定 DSH home，默认 $DSH_HOME 或 ~/.dsh；测试时指向副本',
  '  --profile <name> 指定 profile，默认 $DSH_PROFILE 或 web；用户层 patch 为 <home>/profiles/<name>/cordis.patch.yml',
  '  --help           显示本帮助',
  '',
  '只改写目标用户层 patch 中已有 mcp-manager 条目的 config.servers.<name>.url：',
  '  query 敏感参数（token/apikey/api_key/api-key/key/secret/auth/password/passwd/pwd/signature/sig/credential 等，大小写不敏感）',
  '  的值替换为 ${credential:MCP_<SERVER>_URL_<PARAM>}，原始编码文本逐字写入 .credentials.yaml 的 refs。',
  'YAML 文档编辑库优先从仓库解析 yaml；仓库没有时从 $DSH_INSTALL_DIR/node_modules/yaml 动态加载，不新增项目依赖。',
].join('\n')

const TEMPLATE_RE = /^\$\{credential:([^}\r\n]+)\}$/

class MigrationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MigrationError'
    this.safe = true
  }
}

function fail(message) {
  throw new MigrationError(message)
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function ownSet(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function fsCode(error) {
  return (error && (error.code || error.name)) || '未知错误'
}

function parseArgs(argv) {
  const opts = { dryRun: false, apply: false, home: undefined, profile: undefined, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') { opts.help = true; continue }
    if (arg === '--dry-run') { opts.dryRun = true; continue }
    if (arg === '--apply') { opts.apply = true; continue }
    if (arg === '--home' || arg === '--profile') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) fail(`${arg} 缺少参数值。\n${USAGE}`)
      opts[arg.slice(2)] = value
      i += 1
      continue
    }
    if (arg.startsWith('--home=') || arg.startsWith('--profile=')) {
      const eq = arg.indexOf('=')
      const value = arg.slice(eq + 1)
      if (value === '') fail(`${arg.slice(0, eq)} 缺少参数值。\n${USAGE}`)
      opts[arg.slice(2, eq)] = value
      continue
    }
    // 不回显未知参数：参数位置可能被误传入敏感值。
    fail(`存在不支持的参数。\n${USAGE}`)
  }
  if (opts.dryRun && opts.apply) fail('--dry-run 与 --apply 互斥，只能指定其中一个。')
  if (opts.profile !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(opts.profile)) {
    fail('--profile 名称不合法（只允许字母、数字、点、下划线、连字符，且不能是 . 或 ..）。')
  }
  return opts
}

async function loadYaml() {
  const candidates = []
  const push = (baseFile) => {
    try { candidates.push(createRequire(baseFile).resolve('yaml')) } catch { /* 尝试下一个来源 */ }
  }
  push(import.meta.url)
  const dirs = []
  if (process.env.DSH_INSTALL_DIR) dirs.push(process.env.DSH_INSTALL_DIR)
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'))
  for (const dir of dirs) push(path.join(dir, 'package.json'))
  for (const candidate of [...new Set(candidates)]) {
    try {
      const mod = await import(pathToFileURL(candidate).href)
      if (mod && typeof mod.parseDocument === 'function' && typeof mod.Document === 'function') return mod
    } catch { /* 尝试下一个来源 */ }
  }
  fail('找不到可用的 yaml 库（需要 parseDocument / Document API）：请把 DSH_INSTALL_DIR 指向已安装的 DSH 目录，或在仓库中提供 yaml。未新增项目依赖。')
}

function readOptionalText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    fail(`读取失败（${fsCode(error)}）：${file}`)
  }
}

function parseYamlForEdit(yaml, text, file) {
  let doc
  try {
    doc = yaml.parseDocument(text)
  } catch {
    fail(`YAML 解析异常：${file}；已中止，未改动任何文件（不显示解析器原文）。`)
  }
  if (doc.errors && doc.errors.length > 0) {
    const pos = doc.errors[0] && doc.errors[0].linePos && doc.errors[0].linePos[0]
    const where = pos ? `（第 ${pos.line} 行第 ${pos.col} 列）` : ''
    fail(`YAML 解析失败：${file}${where}；已中止，未改动任何文件（不显示解析器原文，以免泄露值）。`)
  }
  let js
  try {
    js = doc.toJS()
  } catch {
    fail(`YAML 转对象失败：${file}；已中止，未改动任何文件（不显示解析器原文）。`)
  }
  return { doc, js }
}

function refPart(value) {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '_')
}

// 参数名按大小写/分隔符分词后匹配，避免误伤 monkey / author / design 等普通名字。
const SENSITIVE_WORDS = new Set([
  'token', 'apikey', 'key', 'secret', 'auth', 'password', 'passwd', 'pwd',
  'signature', 'sig', 'credential', 'credentials', 'authorization', 'oauth',
  'passphrase', 'accesskey', 'privatekey', 'secretkey', 'clientsecret', 'authtoken',
])
const SENSITIVE_WITH_NUMBER_RE = /^(?:token|apikey|key|secret|auth|password|passwd|pwd|signature|sig|credential|accesskey|authtoken)\d+$/

function nameTokens(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function isSensitiveParamName(name) {
  for (const token of nameTokens(name)) {
    if (SENSITIVE_WORDS.has(token)) return true
    if (SENSITIVE_WITH_NUMBER_RE.test(token)) return true
  }
  return false
}

function decodeQueryName(rawName) {
  try {
    return decodeURIComponent(rawName.replace(/\+/g, ' '))
  } catch {
    return rawName
  }
}

function looksLikeOpaqueSecret(segment) {
  if (/^eyJ[A-Za-z0-9_-]{16,}/.test(segment)) return true
  if (!/^[A-Za-z0-9_-]{32,}$/.test(segment)) return false
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(segment)) return false
  return /[A-Za-z]/.test(segment) && /\d/.test(segment)
}

function pathLooksSensitive(pathname) {
  for (const rawSeg of String(pathname).split('/').filter(Boolean)) {
    let seg = rawSeg
    try { seg = decodeURIComponent(rawSeg) } catch { /* 保留原始段用于判断 */ }
    if (isSensitiveParamName(seg)) return true
    if (looksLikeOpaqueSecret(seg)) return true
  }
  return false
}

function inspectPatchFile(yaml, file, text) {
  if (text === null) {
    return { file, exists: false, text: null, doc: null, js: null, empty: true, hasManager: false, index: -1, existingServers: {}, existingServerNames: [] }
  }
  const parsed = parseYamlForEdit(yaml, text, file)
  const { doc, js } = parsed
  let rows = null
  let empty = false
  if (js === null) {
    empty = true
  } else if (Array.isArray(js)) {
    rows = js
  } else {
    fail(`${file} 顶层不是 YAML 列表（Cordis patch 应为数组）；已中止。`)
  }
  if (!empty && !Array.isArray(rows)) fail(`${file} 顶层不是 YAML 列表（Cordis patch 应为数组）；已中止。`)
  const managerIndexes = []
  if (rows) {
    rows.forEach((row, index) => {
      if (isPlainObject(row) && row.id === 'mcp-manager') managerIndexes.push(index)
    })
  }
  if (managerIndexes.length > 1) {
    fail(`${file} 含多个 id=mcp-manager 条目，无法确定处理目标；已中止。`)
  }
  const index = managerIndexes.length === 1 ? managerIndexes[0] : -1
  let existingServers = {}
  if (index !== -1) {
    const row = rows[index]
    if (hasOwn(row, 'config')) {
      if (!isPlainObject(row.config)) fail(`${file} 的 mcp-manager 条目 config 不是映射，无法安全处理；已中止。`)
      if (hasOwn(row.config, 'servers')) {
        if (!isPlainObject(row.config.servers)) fail(`${file} 的 mcp-manager.config.servers 不是映射，无法安全处理；已中止。`)
        existingServers = row.config.servers
      }
    }
  }
  return {
    file,
    exists: true,
    text,
    doc,
    js: rows ?? [],
    empty,
    hasManager: index !== -1,
    index,
    existingServers,
    existingServerNames: Object.keys(existingServers),
  }
}

function selectTargetPatch(yaml, home, profile, warnings) {
  const profileFile = path.join(home, 'profiles', profile, 'cordis.patch.yml')
  const homeFile = path.join(home, 'cordis.patch.yml')
  const profileInfo = inspectPatchFile(yaml, profileFile, readOptionalText(profileFile))
  const homeInfo = inspectPatchFile(yaml, homeFile, readOptionalText(homeFile))
  const discovery = {
    profileFile,
    profileExists: profileInfo.exists,
    profileHasManager: profileInfo.hasManager,
    homeFile,
    homeExists: homeInfo.exists,
    homeHasManager: homeInfo.hasManager,
  }
  let target
  let reason
  if (profileInfo.hasManager) {
    target = profileInfo
    reason = '发现顺序：先检查 profile 用户层，其已含 id=mcp-manager 条目；选择 profile 用户层。'
    if (homeInfo.hasManager) {
      warnings.push('profile 与全局 home 用户层都含 mcp-manager 条目；本次只处理 profile 用户层，home 条目保持不变，请核对官方层叠优先级下是否互相覆盖。')
    }
  } else if (homeInfo.hasManager) {
    target = homeInfo
    reason = '发现顺序：先检查 profile 用户层（无 mcp-manager 条目），再检查全局 home 用户层（已有 id=mcp-manager 条目）；选择实际拥有该条目的全局 home 用户层。'
  } else {
    const pState = profileInfo.exists ? '无 id=mcp-manager 条目' : '文件不存在'
    const hState = homeInfo.exists ? '无 id=mcp-manager 条目' : '文件不存在'
    fail(`未找到 id=mcp-manager 条目：已检查 profile 用户层 ${profileFile}（${pState}）与全局 home 用户层 ${homeFile}（${hState}）；本脚本只补迁已有条目的 URL 凭据，不新增条目。请先完成官方 mcp-manager 迁移。`)
  }
  return { target, reason, discovery }
}

function analyzeServers(target, warnings, skipped) {
  const migrations = []
  const names = Object.keys(target.existingServers).sort()
  let urlServerCount = 0
  for (const name of names) {
    const entry = target.existingServers[name]
    if (!isPlainObject(entry)) {
      warnings.push(`服务器 ${name} 的条目不是映射，已跳过（不修改）。`)
      continue
    }
    if (!hasOwn(entry, 'url')) continue
    const rawUrl = entry.url
    if (typeof rawUrl !== 'string') {
      warnings.push(`服务器 ${name} 的 url 不是字符串，无法扫描；保留原值。`)
      continue
    }
    if (rawUrl === '') {
      warnings.push(`服务器 ${name} 的 url 为空字符串，无法扫描；保留原值。`)
      continue
    }
    urlServerCount += 1
    if (TEMPLATE_RE.test(rawUrl)) {
      const ref = TEMPLATE_RE.exec(rawUrl)[1]
      skipped.push({ server: name, param: '(url)', action: 'template', ref })
      continue
    }
    let parsedUrl
    try {
      parsedUrl = new URL(rawUrl)
    } catch {
      warnings.push(`服务器 ${name} 的 url 无法解析为合法 URL；保留原值，请手动检查（不显示原值）。`)
      continue
    }
    const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(rawUrl)
    if (!schemeMatch) {
      warnings.push(`服务器 ${name} 的 url 不是带 scheme:// 的绝对 URL，无法安全扫描；保留原值。`)
      continue
    }
    const schemeEnd = schemeMatch[0].length
    let authorityEnd = rawUrl.length
    for (const ch of ['/', '?', '#']) {
      const idx = rawUrl.indexOf(ch, schemeEnd)
      if (idx !== -1 && idx < authorityEnd) authorityEnd = idx
    }
    const authorityRaw = rawUrl.slice(schemeEnd, authorityEnd)
    if (authorityRaw.includes('@') || parsedUrl.username !== '' || parsedUrl.password !== '') {
      warnings.push(`服务器 ${name} 的 URL 含 userinfo，不属于自动补迁范围；userinfo 保持原样，请手动改为凭据模板或移除。`)
    }
    if (pathLooksSensitive(parsedUrl.pathname)) {
      warnings.push(`服务器 ${name} 的 URL 路径含疑似敏感段，不属于自动补迁范围；路径保持原样，请手动检查并改为凭据模板或移除。`)
    }
    const hashIndex = rawUrl.indexOf('#')
    const mainEnd = hashIndex === -1 ? rawUrl.length : hashIndex
    const questionIndex = rawUrl.indexOf('?', schemeEnd)
    if (questionIndex === -1 || questionIndex >= mainEnd) continue
    const queryBase = questionIndex + 1
    let segmentStart = queryBase
    for (let i = queryBase; i <= mainEnd; i += 1) {
      if (i !== mainEnd && rawUrl[i] !== '&') continue
      if (i > segmentStart) {
        const segment = rawUrl.slice(segmentStart, i)
        const eqIndex = segment.indexOf('=')
        const rawName = eqIndex === -1 ? segment : segment.slice(0, eqIndex)
        if (rawName !== '' && isSensitiveParamName(decodeQueryName(rawName))) {
          const hasEquals = eqIndex !== -1
          const valueStart = hasEquals ? segmentStart + eqIndex + 1 : i
          const valueEnd = i
          const rawValue = hasEquals ? rawUrl.slice(valueStart, valueEnd) : ''
          if (!hasEquals || rawValue === '') {
            const reason = hasEquals ? '空值（不能存入凭据）' : '无值（不能存入凭据）'
            skipped.push({ server: name, param: rawName, action: 'empty', reason })
            warnings.push(`服务器 ${name} 的 URL 参数 ${rawName} 为空值，无法存入凭据存储；保留原值，请手动处理。`)
          } else if (TEMPLATE_RE.test(rawValue)) {
            skipped.push({ server: name, param: rawName, action: 'template', ref: TEMPLATE_RE.exec(rawValue)[1] })
          } else if (rawValue.includes('${')) {
            skipped.push({ server: name, param: rawName, action: 'unsupported', reason: '含部分或非整串模板（不支持）' })
            warnings.push(`服务器 ${name} 的 URL 参数 ${rawName} 含部分或非整串模板，无法安全迁移；保留原值，请手动处理。`)
          } else {
            migrations.push({
              server: name,
              param: rawName,
              rawValue,
              valueStart,
              valueEnd,
              rawUrl,
              action: null,
              refName: null,
              template: null,
            })
          }
        }
      }
      segmentStart = i + 1
    }
  }
  return { migrations, urlServerCount }
}

function readCredentialsState(yaml, file) {
  const originalText = readOptionalText(file)
  if (originalText === null) {
    return {
      file,
      exists: false,
      originalText: null,
      doc: null,
      originalMode: null,
      originalNormJs: {},
      existingRefs: {},
      emptyDoc: true,
    }
  }
  const parsed = parseYamlForEdit(yaml, originalText, file)
  let { doc, js } = parsed
  let emptyDoc = false
  let refsWasNull = false
  if (js === null) {
    emptyDoc = true
    js = {}
    const note = doc.commentBefore ?? ((doc.contents && doc.contents.commentBefore) || undefined)
    if (note && !doc.commentBefore) doc.commentBefore = note
    doc.contents = doc.createNode({ version: 1, refs: {} })
    refsWasNull = true
  } else {
    if (!isPlainObject(js) || !yaml.isMap(doc.contents)) {
      fail(`${file} 顶层不是映射，无法安全合并 refs；已中止（不显示原值）。`)
    }
    if (js.version !== 1) fail(`${file} 的 version 不是 1，无法安全合并 refs；已中止。`)
    if (hasOwn(js, 'refs')) {
      if (js.refs === null) {
        refsWasNull = true
      } else if (!isPlainObject(js.refs)) {
        fail(`${file} 的 refs 不是映射，无法安全合并；已中止。`)
      }
    }
  }
  if (refsWasNull && !emptyDoc) doc.set('refs', doc.createNode({}))
  const existingRefs = isPlainObject(js.refs) ? js.refs : {}
  const originalNormJs = {}
  if (!emptyDoc) {
    for (const key of Object.keys(js)) ownSet(originalNormJs, key, key === 'refs' && js.refs === null ? {} : js[key])
  }
  return {
    file,
    exists: true,
    originalText,
    doc,
    originalMode: statModeOrNull(file),
    originalNormJs,
    existingRefs,
    emptyDoc,
  }
}

function assignRefs(state, migrations, counts) {
  const taken = new Map()
  for (const key of Object.keys(state.existingRefs)) {
    taken.set(key, { value: state.existingRefs[key], isString: typeof state.existingRefs[key] === 'string' })
  }
  const newWrites = new Map()
  const reusedExisting = []
  const reusedPlanned = []
  for (const m of migrations) {
    const base = `MCP_${refPart(m.server)}_URL_${refPart(m.param)}`
    let candidate = base
    let suffix = 1
    while (true) {
      if (!taken.has(candidate)) {
        taken.set(candidate, { value: m.rawValue, isString: true })
        newWrites.set(candidate, m.rawValue)
        m.action = 'new'
        counts.new += 1
        break
      }
      const held = taken.get(candidate)
      if (held.isString && held.value === m.rawValue) {
        if (newWrites.has(candidate)) {
          m.action = 'reused-planned'
          counts.reusedPlanned += 1
          if (!reusedPlanned.includes(candidate)) reusedPlanned.push(candidate)
        } else {
          m.action = 'reused-existing'
          counts.reusedExisting += 1
          if (!reusedExisting.includes(candidate)) reusedExisting.push(candidate)
        }
        break
      }
      suffix += 1
      candidate = `${base}_${suffix}`
    }
    m.refName = candidate
    m.template = `\${credential:${candidate}}`
  }
  return { newWrites, reusedExisting, reusedPlanned }
}

function buildCredentialsContent(yaml, state, newWrites) {
  const sortedWrites = [...newWrites.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  let editedDoc
  try {
    if (!state.exists) {
      const freshRefs = {}
      for (const [ref, value] of sortedWrites) ownSet(freshRefs, ref, value)
      editedDoc = new yaml.Document({ version: 1, refs: freshRefs })
    } else {
      editedDoc = state.doc
      for (const [ref, value] of sortedWrites) editedDoc.setIn(['refs', ref], value)
    }
  } catch {
    fail(`编辑凭据文档失败（${state.file}）；已中止，未写任何文件（不显示原值）。`)
  }
  let content
  try {
    content = editedDoc.toString({ lineWidth: 0 })
  } catch {
    fail(`序列化凭据文档失败（${state.file}）；已中止，未写任何文件（不显示原值）。`)
  }
  if (!content.endsWith('\n')) content += '\n'
  const check = parseYamlForEdit(yaml, content, `${state.file}（补迁后校验）`)
  if (!isPlainObject(check.js) || check.js.version !== 1 || !isPlainObject(check.js.refs)) {
    fail('凭据文件补迁校验失败：结果结构不符；已中止，未写盘。')
  }
  if (!state.exists) {
    if (Object.keys(check.js).sort().join(',') !== 'refs,version') {
      fail('凭据文件补迁校验失败：新建文档出现意外顶层键；已中止，未写盘。')
    }
  } else {
    for (const key of Object.keys(state.originalNormJs)) {
      if (key === 'refs') {
        for (const ref of Object.keys(state.originalNormJs.refs)) {
          if (!isDeepStrictEqual(check.js.refs[ref], state.originalNormJs.refs[ref])) {
            fail(`凭据文件补迁校验失败：已有引用 ${ref} 发生变化；已中止，未写盘。`)
          }
        }
      } else if (!isDeepStrictEqual(check.js[key], state.originalNormJs[key])) {
        fail(`凭据文件补迁校验失败：顶层键 ${key} 发生变化；已中止，未写盘。`)
      }
    }
    const allowed = state.emptyDoc ? new Set(['version', 'refs']) : new Set([...Object.keys(state.originalNormJs), 'refs'])
    for (const key of Object.keys(check.js)) {
      if (!allowed.has(key)) fail(`凭据文件补迁校验失败：出现意外顶层键 ${key}；已中止，未写盘。`)
    }
  }
  for (const [ref, value] of sortedWrites) {
    if (typeof check.js.refs[ref] !== 'string' || check.js.refs[ref] !== value) {
      fail(`凭据文件补迁校验失败：引用 ${ref} 的值未能逐字保留；已中止，未写盘。`)
    }
  }
  const changed = !state.exists || content !== state.originalText
  return { content: changed ? content : null, changed, newFile: !state.exists }
}

function buildPatchContent(yaml, target, label, migrations, warnings) {
  const byServer = new Map()
  for (const m of migrations) {
    if (!byServer.has(m.server)) byServer.set(m.server, [])
    byServer.get(m.server).push(m)
  }
  const expected = JSON.parse(JSON.stringify(target.js ?? []))
  for (const [server, list] of byServer) {
    const rawUrl = list[0].rawUrl
    const edits = list
      .map((m) => ({ start: m.valueStart, end: m.valueEnd, text: m.template }))
      .sort((a, b) => a.start - b.start)
    let out = ''
    let cursor = 0
    for (const edit of edits) {
      out += rawUrl.slice(cursor, edit.start) + edit.text
      cursor = edit.end
    }
    out += rawUrl.slice(cursor)
    try {
      // 展开位置已替换为合法模板；新 URL 仍须能被标准 URL 解析器接受。
      new URL(out)
    } catch {
      fail(`生成的 URL 无法解析：服务器 ${server}；已中止，未写入任何文件（不显示原值）。`)
    }
    expected[target.index].config.servers[server].url = out
    try {
      const docPath = [target.index, 'config', 'servers', server, 'url']
      const node = target.doc.getIn(docPath, true)
      if (node && yaml.isScalar(node)) node.value = out
      else target.doc.setIn(docPath, out)
    } catch {
      fail(`编辑目标 patch 失败（${target.file}）；已中止，未写任何文件（不显示原值）。`)
    }
  }
  let content
  try {
    content = target.doc.toString({ lineWidth: 0 })
  } catch {
    fail(`序列化目标 patch 失败（${target.file}）；已中止，未写入任何文件。`)
  }
  if (!content.endsWith('\n')) content += '\n'
  const check = parseYamlForEdit(yaml, content, `${label}（补迁后校验）`)
  if (!isDeepStrictEqual(check.js, expected)) {
    fail(`目标 patch 补迁校验失败（${target.file}）：结果与预期不符，已中止且未写盘；可能原文件含特殊 YAML 结构，请人工核对。`)
  }
  for (const m of migrations) {
    if (!content.includes(m.template)) {
      fail(`目标 patch 补迁校验失败：缺少凭据模板引用 ${m.refName}；已中止且未写盘。`)
    }
    if (content.includes(m.rawValue)) {
      warnings.push(`服务器 ${m.server} 的参数 ${m.param} 的原值仍出现在目标 patch 的其他位置（非本次自动改写的 query 参数）；请人工核对。`)
    }
  }
  return { content, changed: content !== target.text, expectedJs: expected }
}

function buildPlan({ home, profile, yaml }) {
  const warnings = []
  const skipped = []
  const counts = { new: 0, reusedExisting: 0, reusedPlanned: 0, template: 0, empty: 0, unsupported: 0 }
  const { target, reason, discovery } = selectTargetPatch(yaml, home, profile, warnings)
  const analysis = analyzeServers(target, warnings, skipped)
  const migrations = analysis.migrations
  for (const s of skipped) counts[s.action] += 1
  const credFile = path.join(home, '.credentials.yaml')
  const credentials = {
    file: credFile,
    exists: null,
    originalText: null,
    changed: false,
    newFile: false,
    content: null,
    newRefs: [],
    reusedExisting: [],
    reusedPlanned: [],
  }
  const patch = {
    file: target.file,
    text: target.text,
    content: null,
    changed: false,
    expectedJs: target.js,
  }
  const expectedBefore = new Map()
  const writes = []
  let backupDir = null
  let relItems = []

  if (migrations.length > 0) {
    const credState = readCredentialsState(yaml, credFile)
    credentials.exists = credState.exists
    credentials.originalText = credState.originalText
    const assigned = assignRefs(credState, migrations, counts)
    credentials.newRefs = [...assigned.newWrites.keys()].sort()
    credentials.reusedExisting = assigned.reusedExisting
    credentials.reusedPlanned = assigned.reusedPlanned
    expectedBefore.set(credFile, { existed: credState.exists, text: credState.originalText })
    expectedBefore.set(target.file, { existed: true, text: target.text })

    if (assigned.newWrites.size > 0) {
      const built = buildCredentialsContent(yaml, credState, assigned.newWrites)
      credentials.changed = built.changed
      credentials.newFile = built.newFile
      credentials.content = built.content
      let mode = 0o600
      let originalMode = credState.originalMode
      if (credState.exists) {
        const kept = credState.originalMode ?? 0o600
        if (process.platform !== 'win32' && (kept & 0o077) !== 0) {
          warnings.push(`凭据存储 ${credFile} 的原权限为 ${kept.toString(8)}（组/其他可读）；写入时收紧为 0600。`)
          mode = 0o600
        } else {
          mode = kept
        }
        if (originalMode === null) originalMode = mode
      }
      if (credentials.changed) {
        writes.push({
          path: credFile,
          label: '官方凭据存储 .credentials.yaml',
          secret: true,
          content: credentials.content,
          existed: credState.exists,
          originalText: credState.originalText,
          mode,
          originalMode,
        })
      }
    }
    const label = target.file === path.join(home, 'cordis.patch.yml') ? '全局 home 用户层 cordis.patch.yml' : 'profile 用户层 cordis.patch.yml'
    const builtPatch = buildPatchContent(yaml, target, label, migrations, warnings)
    patch.content = builtPatch.changed ? builtPatch.content : null
    patch.changed = builtPatch.changed
    patch.expectedJs = builtPatch.expectedJs
    if (patch.changed) {
      const mode = statModeOrNull(target.file) ?? 0o644
      writes.push({
        path: target.file,
        label: '用户层 cordis.patch.yml',
        secret: false,
        content: patch.content,
        existed: true,
        originalText: target.text,
        mode,
        originalMode: mode,
      })
    }
    if (writes.length > 0) {
      backupDir = nextBackupDir(home)
      relItems = writes
        .filter((w) => w.existed)
        .map((w) => path.relative(home, w.path).split(path.sep).join('/'))
    }
  }

  return {
    home,
    profile,
    yaml,
    warnings,
    skipped,
    counts,
    migrations,
    urlServerCount: analysis.urlServerCount,
    target: { file: target.file, reason, discovery },
    credentials,
    patch,
    expectedBefore,
    writes,
    backup: { dir: backupDir, relItems },
    anyChange: writes.length > 0,
  }
}

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function nextBackupDir(home) {
  const parent = path.join(home, 'state', 'space-pack', 'mcp')
  const base = `backup-url-secrets-${timestamp()}`
  let suffix = 1
  while (true) {
    const dir = path.join(parent, suffix === 1 ? base : `${base}-${suffix}`)
    if (!fs.existsSync(dir)) return dir
    suffix += 1
  }
}

function createBackupDir(home) {
  const parent = path.join(home, 'state', 'space-pack', 'mcp')
  try {
    fs.mkdirSync(parent, { recursive: true })
  } catch (error) {
    fail(`创建备份父目录失败（${fsCode(error)}）：${parent}`)
  }
  const base = `backup-url-secrets-${timestamp()}`
  let suffix = 1
  while (true) {
    const dir = path.join(parent, suffix === 1 ? base : `${base}-${suffix}`)
    try {
      fs.mkdirSync(dir, { mode: 0o700 })
      try { fs.chmodSync(dir, 0o700) } catch { /* Windows 上忽略 POSIX 权限 */ }
      return dir
    } catch (error) {
      if (error && error.code === 'EEXIST') { suffix += 1; continue }
      fail(`创建备份目录失败（${fsCode(error)}）：${dir}`)
    }
  }
}

function statModeOrNull(file) {
  try { return fs.statSync(file).mode & 0o777 } catch { return null }
}

function atomicWrite(file, content, mode) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.migrate-url-secrets-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`)
  let fd
  try {
    fd = fs.openSync(tmp, 'wx', mode === undefined || mode === null ? 0o666 : mode)
    if (typeof content === 'string') fs.writeFileSync(fd, content, 'utf8')
    else fs.writeFileSync(fd, content)
    try { if (mode !== undefined && mode !== null) fs.chmodSync(tmp, mode) } catch { /* Windows 上尽量保持 */ }
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    fs.renameSync(tmp, file)
    try {
      const dfd = fs.openSync(dir, 'r')
      try { fs.fsyncSync(dfd) } finally { fs.closeSync(dfd) }
    } catch { /* 目录 fsync 在部分平台不可用 */ }
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch { /* 清理 */ } }
    try { fs.unlinkSync(tmp) } catch { /* 清理 */ }
    throw error
  }
}

function verifyAfterWrite(plan, yaml) {
  for (const write of plan.writes) {
    let current
    try {
      current = fs.readFileSync(write.path, 'utf8')
    } catch (error) {
      fail(`写后自检失败：无法读取 ${write.path}（${fsCode(error)}）`)
    }
    if (current !== write.content) fail(`写后自检失败：${write.path} 内容与预期不一致`)
  }
  const credWrite = plan.writes.find((w) => w.path === plan.credentials.file)
  const credText = credWrite ? credWrite.content : plan.credentials.originalText
  if (typeof credText !== 'string') fail('写后自检失败：凭据存储不可读')
  const credCheck = parseYamlForEdit(yaml, credText, `${plan.credentials.file}（写后自检）`)
  if (!isPlainObject(credCheck.js) || credCheck.js.version !== 1 || !isPlainObject(credCheck.js.refs)) {
    fail('写后自检失败：凭据存储结构不符')
  }
  for (const m of plan.migrations) {
    if (typeof credCheck.js.refs[m.refName] !== 'string' || credCheck.js.refs[m.refName] !== m.rawValue) {
      fail(`写后自检失败：凭据引用 ${m.refName} 的值未逐字保留`)
    }
  }
  const patchWrite = plan.writes.find((w) => w.path === plan.target.file)
  if (!patchWrite) fail('写后自检失败：未写入用户层 patch')
  const patchCheck = parseYamlForEdit(yaml, patchWrite.content, `${plan.target.file}（写后自检）`)
  if (!isDeepStrictEqual(patchCheck.js, plan.patch.expectedJs)) {
    fail('写后自检失败：用户层 patch 结构与预期不一致')
  }
  for (const m of plan.migrations) {
    if (!patchWrite.content.includes(m.template)) {
      fail(`写后自检失败：用户层 patch 缺少凭据模板引用 ${m.refName}`)
    }
  }
}

function applyPlan(plan, yaml) {
  // 生成后、备份前重读原文件做乐观并发检查。
  for (const [file, snapshot] of plan.expectedBefore) {
    const current = readOptionalText(file)
    const existed = current !== null
    if (existed !== snapshot.existed || (existed && current !== snapshot.text)) {
      fail(`文件在生成清单后发生变化（疑似并发修改），已中止且未写入任何文件、未创建备份：${file}`)
    }
  }

  const backupDir = createBackupDir(plan.home)
  try {
    for (const write of plan.writes) {
      if (!write.existed) continue
      const dest = path.join(backupDir, path.relative(plan.home, write.path))
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const mode = write.secret ? 0o600 : (write.originalMode ?? write.mode)
      fs.writeFileSync(dest, fs.readFileSync(write.path), { mode })
      try { fs.chmodSync(dest, mode) } catch { /* Windows 上忽略 POSIX 权限 */ }
    }
    for (const write of plan.writes) {
      if (!write.existed) continue
      const rel = path.relative(plan.home, write.path)
      const dest = path.join(backupDir, rel)
      let copied
      try { copied = fs.readFileSync(dest) } catch (error) {
        fail(`备份校验失败：备份目录缺少 ${rel}（${fsCode(error)}）；未写任何目标文件。备份目录：${backupDir}`)
      }
      const expected = Buffer.from(plan.expectedBefore.get(write.path).text, 'utf8')
      if (!copied.equals(expected)) {
        fail(`备份校验失败：${rel} 的备份内容与原文件不逐字节一致；未写任何目标文件。备份目录：${backupDir}`)
      }
    }
  } catch (error) {
    if (error && error.safe) throw error
    fail(`备份失败（${fsCode(error)}）；未写任何目标文件。备份目录：${backupDir}`)
  }

  const written = []
  try {
    for (const write of plan.writes) {
      atomicWrite(write.path, write.content, write.mode)
      written.push(write)
    }
    verifyAfterWrite(plan, yaml)
  } catch (error) {
    const rollbackFailures = []
    for (const write of [...written].reverse()) {
      try {
        if (write.existed) {
          const backupFile = path.join(backupDir, path.relative(plan.home, write.path))
          const original = fs.readFileSync(backupFile)
          atomicWrite(write.path, original, write.originalMode ?? write.mode)
        } else {
          try { fs.unlinkSync(write.path) } catch (inner) {
            if (!inner || inner.code !== 'ENOENT') throw inner
          }
        }
      } catch {
        rollbackFailures.push(write.path)
      }
    }
    const reason = error && error.safe ? error.message : `写入失败（${fsCode(error)}）`
    if (rollbackFailures.length > 0) {
      fail(`${reason}。已尝试回滚；回滚失败的文件：${rollbackFailures.join('、')}，请从备份目录手动恢复：${backupDir}`)
    }
    fail(`${reason}。已从备份回滚已写文件。备份目录：${backupDir}`)
  }
  return { backupDir, writtenPaths: plan.writes.map((w) => w.path) }
}

function actionText(m) {
  if (m.action === 'new') return '新增'
  if (m.action === 'reused-existing') return '复用已有同值引用'
  return '复用本次已规划同值引用'
}

function appendWarnings(lines, warnings) {
  if (warnings.length === 0) return
  lines.push('')
  lines.push('警告：')
  for (const warning of warnings) lines.push(`  - ${warning}`)
}

function appendManifestDetails(lines, plan, phase) {
  lines.push(`扫描：含字符串 url 的服务器条目 ${plan.urlServerCount} 台；发现敏感 query 参数迁移项 ${plan.migrations.length} 个。`)
  if (plan.skipped.length > 0) {
    lines.push('')
    lines.push(`已跳过的敏感 query 参数（${plan.skipped.length} 个）：`)
    for (const s of plan.skipped) {
      if (s.action === 'template') {
        lines.push(`  - server=${s.server} 参数=${s.param} 动作=跳过 原因=已是整串凭据模板 引用=${s.ref ?? '（原样保留）'}`)
      } else {
        lines.push(`  - server=${s.server} 参数=${s.param} 动作=跳过 原因=${s.reason}（警告）`)
      }
    }
  }
  if (plan.migrations.length > 0) {
    lines.push('')
    lines.push(`迁移条目（${plan.migrations.length} 个）：`)
    for (const m of plan.migrations) {
      lines.push(`  - server=${m.server} 参数=${m.param} 引用=${m.refName} 动作=${actionText(m)} 复用已有ref=${m.action === 'reused-existing' ? '是' : '否'}`)
    }
    lines.push('')
    lines.push(`凭据存储：${plan.credentials.file}`)
    if (!plan.credentials.changed) {
      lines.push('  无需写入：待用引用均复用已有的同值 refs，文件保持原样。')
    } else if (plan.credentials.newFile) {
      lines.push(`  ${phase === 'dry-run' ? '将新建' : '已新建'}（version: 1, refs）。`)
    } else {
      lines.push(`  ${phase === 'dry-run' ? '将更新' : '已更新'}：保留原有 version/records/其他顶层键、已有 refs 与注释。`)
    }
    lines.push(`  新增写入 refs（${plan.credentials.newRefs.length} 个）：${plan.credentials.newRefs.length > 0 ? plan.credentials.newRefs.join('、') : '无'}`)
    lines.push(`  复用已有同值 refs（${plan.credentials.reusedExisting.length} 个）：${plan.credentials.reusedExisting.length > 0 ? plan.credentials.reusedExisting.join('、') : '无'}`)
    if (plan.credentials.reusedPlanned.length > 0) {
      lines.push(`  复用本次已规划同值 refs（${plan.credentials.reusedPlanned.length} 个）：${plan.credentials.reusedPlanned.join('、')}`)
    }
    if (plan.writes.length > 0) {
      lines.push(phase === 'dry-run'
        ? '将写入的文件（dry-run 不执行；顺序：先凭据存储，后用户层 patch）：'
        : '已写入的文件（顺序：先凭据存储，后用户层 patch）：')
      for (const w of plan.writes) {
        lines.push(`  - [${w.existed ? '改写' : '新建'}] ${w.path}`)
      }
      if (phase === 'dry-run') {
        lines.push(`计划备份目录（apply 时才创建；dry-run 不创建任何备份或临时文件）：${plan.backup.dir}`)
        lines.push(`  将备份（相对 DSH home；含必要的秘密回滚副本）：${plan.backup.relItems.length > 0 ? plan.backup.relItems.join('、') : '无（目标文件均为新建）'}`)
      }
    }
  }
  appendWarnings(lines, plan.warnings)
}

function printManifest(plan, phase, result) {
  const lines = []
  const noop = !plan.anyChange
  if (noop) {
    lines.push(`MCP URL 凭据补迁清单（${phase === 'dry-run' ? 'dry-run 预演' : 'apply'}：无操作）`)
  } else if (phase === 'dry-run') {
    lines.push('MCP URL 凭据补迁清单（dry-run 预演：只读校验与生成完成，未写入任何文件；使用 --apply 才会先备份再写盘）')
  } else {
    lines.push('MCP URL 凭据补迁完成（apply：已先备份并写盘）')
  }
  lines.push(`DSH home：${plan.home}`)
  lines.push(`profile：${plan.profile}`)
  lines.push(`目标用户层 patch：${plan.target.file}`)
  lines.push(`  选择理由：${plan.target.reason}`)
  const d = plan.target.discovery
  lines.push(`  发现顺序：先 profile 用户层（${d.profileFile}：${d.profileExists ? (d.profileHasManager ? '含 id=mcp-manager 条目' : '无 id=mcp-manager 条目') : '文件不存在'}），再全局 home 用户层（${d.homeFile}：${d.homeExists ? (d.homeHasManager ? '含 id=mcp-manager 条目' : '无 id=mcp-manager 条目') : '文件不存在'}）。`)
  lines.push('')
  if (noop) {
    lines.push('未发现需要从 URL query 迁移的凭据；未创建备份，未写入任何文件。')
    lines.push(`扫描：含字符串 url 的服务器条目 ${plan.urlServerCount} 台。`)
    if (plan.skipped.length > 0) {
      lines.push('')
      lines.push(`已跳过的敏感 query 参数（${plan.skipped.length} 个）：`)
      for (const s of plan.skipped) {
        if (s.action === 'template') {
          lines.push(`  - server=${s.server} 参数=${s.param} 动作=跳过 原因=已是整串凭据模板 引用=${s.ref ?? '（原样保留）'}`)
        } else {
          lines.push(`  - server=${s.server} 参数=${s.param} 动作=跳过 原因=${s.reason}（警告）`)
        }
      }
    }
    appendWarnings(lines, plan.warnings)
    if (phase === 'dry-run') lines.push('未写入任何文件')
    process.stdout.write(`${lines.join('\n')}\n`)
    return
  }

  appendManifestDetails(lines, plan, phase)
  lines.push('')
  if (phase === 'dry-run') {
    lines.push('写盘前校验（apply 时执行）：先重读原文件做并发检查 → 创建备份并逐字节核对 → 先写凭据存储、后写用户层 patch（临时文件 + fsync + rename，保留原文件 mode）→ 任一失败从备份回滚已写文件 → 写后自检凭据 refs 与原值逐字一致、patch 中被迁移参数均为凭据模板且不再含原值。')
    lines.push('提示：正式执行前建议退出正在运行的 DSH，避免官方 Settings 或凭据服务并发改写目标文件。')
    lines.push('未写入任何文件')
  } else {
    lines.push(`备份目录：${result ? result.backupDir : plan.backup.dir}`)
    lines.push(`  备份内容（保留相对 DSH home 的原始路径；含必要的秘密回滚副本）：${plan.backup.relItems.length > 0 ? plan.backup.relItems.join('、') : '无'}`)
    lines.push('写后自检：通过（被迁移的 URL query 参数已改为凭据模板且不再含原值，全部新引用已出现在 patch 中；凭据 refs 与原值逐字一致，原有 refs/records/顶层键保持不变）。')
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

async function runCli(argv) {
  const opts = parseArgs(argv)
  if (opts.help) {
    process.stdout.write(`${USAGE}\n`)
    return
  }
  const defaultHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const home = path.resolve(opts.home ?? defaultHome)
  const profile = opts.profile ?? (process.env.DSH_PROFILE || 'web')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(profile)) fail('profile 名称不合法。')
  const yaml = await loadYaml()
  const plan = buildPlan({ home, profile, yaml })
  if (!opts.apply) {
    printManifest(plan, 'dry-run', null)
    return
  }
  if (!plan.anyChange) {
    printManifest(plan, 'apply', null)
    return
  }
  const result = applyPlan(plan, yaml)
  printManifest(plan, 'apply', result)
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const selfPath = fileURLToPath(import.meta.url)
if (invokedPath === selfPath) {
  runCli(process.argv.slice(2)).catch((error) => {
    if (error && error.safe) {
      process.stderr.write(`错误：${error.message}\n`)
    } else {
      process.stderr.write(`错误：URL 凭据补迁中止（${fsCode(error)}）；为避免泄露配置内容，不显示原始异常文本。\n`)
    }
    process.exitCode = 1
  })
}
