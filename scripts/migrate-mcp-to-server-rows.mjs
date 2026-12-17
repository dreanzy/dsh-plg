#!/usr/bin/env node
/**
 * 一次性迁移：profile 的 cordis.patch.yml 里 mcp-manager.config.servers 字典
 * → 官方 @deepseek-ai/dsh-mcp-manager/server 行（id: mcp-server-<name>）。
 *
 * 默认只读（dry-run）；仅 `--apply` 才会先备份再原子写盘，写后重读校验，失败回滚。
 * 清单绝不输出 command/args/url/env/headers/cwd 原值，也不输出任何凭据值；
 * 不读写 .credentials.yaml。同名行/同名 serverName 冲突时整体中止，不覆盖。
 * shortcut: 只处理 <home>/profiles/<profile>/cordis.patch.yml 里的顶层 mcp-manager 条目；
 * 重复运行因 servers 字典已移除自然幂等（「没有可迁移的条目」），不写额外迁移标记。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const USAGE = [
  '用法：node scripts/migrate-mcp-to-server-rows.mjs --profile <name> [--home <dir>] [--dry-run | --apply]',
  '',
  '把 profile 的 cordis.patch.yml 里 mcp-manager.config.servers 字典逐条迁成官方服务器行',
  "（@deepseek-ai/dsh-mcp-manager/server，id 为 mcp-server-<name>），并在同一次编辑里删除字典条目。",
  '',
  '  --profile <name>  必填。目标 profile；patch 文件为 <home>/profiles/<name>/cordis.patch.yml',
  '  --home <dir>      可选。DSH home，默认 $DSH_HOME 或 ~/.dsh；测试时指向副本',
  '  --apply           先备份到 <home>/state/space-pack/mcp/backup-<timestamp>/ 再原子写盘',
  '  --dry-run         显式预演（默认模式就是 dry-run；与 --apply 互斥）',
  '  --help, -h        显示本帮助',
  '',
  '安全与行为：',
  '  - dry-run 只读：只输出脱敏清单，不写盘、不建备份目录或临时文件。',
  '  - 清单只显示 name、transport、toolLoading、是否停用、action 与将删除的字典键；',
  '    不打印 command/args/url/env/headers/cwd 原值，也不打印任何凭据值。',
  '  - 服务器名必须匹配官方规则 [A-Za-z0-9_-]{1,32}；目标已有同 id 行或同 serverName 的',
  '    @deepseek-ai/dsh-mcp-manager/server 行（含 insert 块内）时整体中止，不覆盖、不写盘。',
  '  - entry.enabled: false 迁为行顶层 disabled: true；true/缺省不写 disabled；其余字段',
  '    （toolLoading、oauth、超时、reconnect 等）与 ${credential:...} 模板逐字保留。',
  '  - 没有 servers 字典或为空时输出「没有可迁移的条目」并退出 0；--apply 同样不写盘。',
  '  - --apply 写前重读确认文件未变化，写后重读校验新行、字典移除与其它内容，失败回滚到原文件。',
  '',
  'YAML 文档编辑库优先从仓库解析 yaml；仓库没有时从 $DSH_INSTALL_DIR 或已知安装位置动态加载',
  'node_modules/yaml（需要 parseDocument / Document API），不新增项目依赖。',
].join('\n')

const MANAGER_ID = 'mcp-manager'
const MANAGER_PLUGIN = '@deepseek-ai/dsh-mcp-manager'
const SERVER_PLUGIN = '@deepseek-ai/dsh-mcp-manager/server'
const SERVER_ID_PREFIX = 'mcp-server-'
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/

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

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function ownSet(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function fsCode(error) {
  return (error && (error.code || error.name)) || '未知错误'
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function parseArgs(argv) {
  const opts = { apply: false, dryRun: false, home: undefined, profile: undefined, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') { opts.help = true; continue }
    if (arg === '--apply') { opts.apply = true; continue }
    if (arg === '--dry-run') { opts.dryRun = true; continue }
    if (arg === '--home' || arg === '--profile') {
      const value = argv[i + 1]
      if (value === undefined || value === '' || value.startsWith('--')) fail(`${arg} 缺少参数值。\n${USAGE}`)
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
  if (opts.help) return opts
  if (opts.profile === undefined) fail(`缺少 --profile <name>。\n${USAGE}`)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(opts.profile)) {
    fail('--profile 名称不合法（只允许字母、数字、点、下划线、连字符，且不能是 . 或 ..）。')
  }
  if (opts.home !== undefined && opts.home.trim() === '') fail('--home 缺少参数值。\n' + USAGE)
  return opts
}

// 来源：scripts/migrate-mcp-to-official.mjs 的 loadYaml()，沿用其解析来源顺序与 API 检查。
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

// 来源：scripts/migrate-mcp-to-official.mjs 的 parseYamlForEdit()；解析器原文可能含配置值，只保留位置数字。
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

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function decodeUtf8(buffer, file) {
  const hasBom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
  const raw = hasBom ? buffer.subarray(3) : buffer
  const text = raw.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(raw)) {
    fail(`目标文件不是合法的 UTF-8 文本：${file}；已中止，未写任何文件。`)
  }
  return text
}

function readSnapshot(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) fail(`目标不是普通文件：${file}；已中止，未写任何文件。`)
    const buffer = fs.readFileSync(fd)
    return {
      buffer,
      text: decodeUtf8(buffer, file),
      sha256: sha256(buffer),
      size: buffer.length,
      mtimeMs: stat.mtimeMs,
      mode: stat.mode & 0o777,
    }
  } catch (error) {
    if (error && error.safe) throw error
    fail(`读取失败（${fsCode(error)}）：${file}；已中止，未写任何文件。`)
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch { /* 忽略关闭失败 */ } }
  }
}

function buildRow(name, entry) {
  const config = {}
  ownSet(config, 'serverName', name)
  for (const key of Object.keys(entry)) {
    if (key === 'enabled') continue
    ownSet(config, key, entry[key])
  }
  const row = { id: `${SERVER_ID_PREFIX}${name}`, name: SERVER_PLUGIN, config }
  if (entry.enabled === false) row.disabled = true
  return row
}

/** 所有带 id 的行/覆盖项，以及 @deepseek-ai/dsh-mcp-manager/server 行的 serverName；含 insert 块与 group 子行。 */
function scanExistingRows(items) {
  const ids = new Set()
  const serverNames = new Set()
  const visit = (item) => {
    if (!isPlainObject(item)) return
    if (typeof item.id === 'string') ids.add(item.id)
    if (item.name === SERVER_PLUGIN && isPlainObject(item.config) && typeof item.config.serverName === 'string') {
      serverNames.add(item.config.serverName)
    }
    if (Array.isArray(item.insert)) for (const each of item.insert) visit(each)
    if (Array.isArray(item.config)) for (const each of item.config) visit(each)
  }
  for (const item of items) visit(item)
  return { ids, serverNames }
}

function collectServerRows(items, out = []) {
  for (const item of items) {
    if (!isPlainObject(item)) continue
    if (item.name === SERVER_PLUGIN) out.push(item)
    if (Array.isArray(item.insert)) collectServerRows(item.insert, out)
    if (Array.isArray(item.config)) collectServerRows(item.config, out)
  }
  return out
}

/** 原文件中以 # 开头的行（注释）在新文本中按出现次数仍全部存在时返回 0；不比较内容，避免在错误里回显注释。 */
function missingCommentLines(originalText, newText) {
  const original = originalText.split('\n').filter((line) => /^\s*#/.test(line)).map((line) => line.trim())
  if (original.length === 0) return 0
  const remaining = new Map()
  for (const line of newText.split('\n')) {
    if (!/^\s*#/.test(line)) continue
    const key = line.trim()
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }
  let missing = 0
  for (const line of original) {
    const count = remaining.get(line) ?? 0
    if (count === 0) missing += 1
    else remaining.set(line, count - 1)
  }
  return missing
}

function analyzePatch(yaml, snapshot, file) {
  const { doc, js } = parseYamlForEdit(yaml, snapshot.text, file)
  let rows
  if (js === null || js === undefined) rows = []
  else if (Array.isArray(js)) rows = js
  else fail(`${file} 顶层不是 YAML 列表（Cordis patch 应为数组）；已中止，未写任何文件。`)

  const matches = []
  rows.forEach((row, index) => {
    if (isPlainObject(row) && (row.id === MANAGER_ID || row.name === MANAGER_PLUGIN)) matches.push(index)
  })
  if (matches.length > 1) fail(`${file} 含多个 mcp-manager 条目，无法确定迁移目标；已中止，未写任何文件。`)
  if (matches.length === 0) return { status: 'none', reason: '未找到 mcp-manager 条目' }

  const managerIndex = matches[0]
  const manager = rows[managerIndex]
  if (!hasOwn(manager, 'config') || manager.config === undefined || manager.config === null) {
    return { status: 'none', reason: 'mcp-manager 条目没有 config.servers 字典' }
  }
  if (!isPlainObject(manager.config)) {
    fail(`${file} 的 mcp-manager 条目 config 不是映射；已中止，未写任何文件（不显示原值）。`)
  }
  if (!hasOwn(manager.config, 'servers')) {
    return { status: 'none', reason: 'mcp-manager.config 没有 servers 字典' }
  }
  const servers = manager.config.servers
  if (!isPlainObject(servers)) {
    fail(`${file} 的 mcp-manager.config.servers 不是合法的对象（映射）；已中止，未写任何文件（不显示原值）。`)
  }
  const names = Object.keys(servers).sort(compareText)
  if (names.length === 0) {
    return { status: 'none', reason: 'mcp-manager.config.servers 字典为空' }
  }
  if (!yaml.isSeq(doc.contents)) {
    fail(`${file} 顶层不是 YAML 列表（Cordis patch 应为数组）；已中止，未写任何文件。`)
  }
  return { status: 'ok', doc, rows, managerIndex, names, servers }
}

function buildPlan({ yaml, snapshot, file, home, profile }) {
  const analyzed = analyzePatch(yaml, snapshot, file)
  if (analyzed.status === 'none') {
    return { status: 'none', reason: analyzed.reason, file, home, profile }
  }
  const { doc, rows, managerIndex, names, servers } = analyzed

  const newRows = []
  const descriptors = []
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index]
    if (!NAME_RE.test(name)) {
      fail(`mcp-manager.config.servers 中存在不符合官方规则 /^[A-Za-z0-9_-]{1,32}$/ 的服务器名（第 ${index + 1} 项）；已中止整个迁移，未写任何文件（不回显非法名称）。`)
    }
    const entry = servers[name]
    if (!isPlainObject(entry)) fail(`服务器 ${name} 的条目不是对象；已中止整个迁移，未写任何文件。`)
    if (hasOwn(entry, 'enabled') && typeof entry.enabled !== 'boolean') {
      fail(`服务器 ${name} 的 enabled 不是布尔值；已中止整个迁移，未写任何文件（不显示原值）。`)
    }
    if (hasOwn(entry, 'serverName')) {
      fail(`服务器 ${name} 的条目含保留字段 serverName，无法无损迁移；已中止整个迁移，未写任何文件。`)
    }
    const row = buildRow(name, entry)
    newRows.push(row)
    descriptors.push({
      name,
      rowId: row.id,
      transport: typeof entry.transport === 'string' ? entry.transport : '（非字符串，未显示）',
      toolLoading: typeof entry.toolLoading === 'string' ? entry.toolLoading : '（未设置或非字符串，不补默认）',
      willDisable: entry.enabled === false,
      dictKey: `servers.${name}`,
    })
  }

  const existing = scanExistingRows(rows)
  const conflicts = []
  for (const descriptor of descriptors) {
    if (existing.ids.has(descriptor.rowId)) conflicts.push(`已有 id=${descriptor.rowId} 的行`)
    if (existing.serverNames.has(descriptor.name)) conflicts.push(`已有 serverName=${descriptor.name} 的 ${SERVER_PLUGIN} 行`)
  }
  if (conflicts.length > 0) {
    fail(`冲突：目标 patch 中${conflicts.join('；')}；拒绝覆盖，已中止，未写任何文件。`)
  }

  const contents = doc.contents
  const lastNode = contents.items[contents.items.length - 1]
  // 与官方 ConfigEditor.insert 一致：仅当最后一个顶层项是无 id、insert 为序列的映射时并入其 insert 序列。
  const extendLast = yaml.isMap(lastNode) && !lastNode.has('id') && yaml.isSeq(lastNode.get('insert'))
  const insertMode = extendLast ? 'extend-last' : 'append'

  let edited
  try {
    doc.deleteIn([managerIndex, 'config', 'servers'])
    if (extendLast) {
      const list = lastNode.get('insert')
      for (const row of newRows) list.add(doc.createNode(row))
    } else {
      doc.add(doc.createNode({ insert: newRows }))
    }
    edited = doc.toString({ lineWidth: 0 })
  } catch (error) {
    if (error && error.safe) throw error
    fail(`编辑目标 patch 失败（${file}）；已中止，未写任何文件（不显示原值）。`)
  }

  let content = edited
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1)
  content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!content.endsWith('\n')) content += '\n'

  const expectedRows = structuredClone(rows)
  const expectedManager = expectedRows[managerIndex]
  delete expectedManager.config.servers
  if (extendLast) {
    const last = expectedRows[expectedRows.length - 1]
    if (!Array.isArray(last.insert)) fail(`内部校验失败：末尾 insert 块与解析结果不一致（${file}）；已中止，未写任何文件。`)
    last.insert.push(...structuredClone(newRows))
  } else {
    expectedRows.push({ insert: structuredClone(newRows) })
  }

  const check = parseYamlForEdit(yaml, content, `${file}（迁移后校验）`)
  if (!isDeepStrictEqual(check.js, expectedRows)) {
    fail(`迁移结果自校验失败（${file}）：生成的结构与预期不符；已中止，未写任何文件（可能原文件含特殊 YAML 结构，请人工核对）。`)
  }
  const missingComments = missingCommentLines(snapshot.text, content)
  if (missingComments > 0) {
    fail(`迁移结果自校验失败（${file}）：原文件有 ${missingComments} 行注释无法在新内容中保留（例如写在 servers 字典内部）；已中止，未写任何文件（不显示注释内容，请人工核对）。`)
  }

  return {
    status: 'ok',
    file,
    home,
    profile,
    snapshot,
    originalText: snapshot.text,
    content,
    expectedRows,
    managerIndex,
    names,
    newRows,
    descriptors,
    insertMode,
    preServerRowCount: collectServerRows(rows).length,
    postServerRowCount: collectServerRows(expectedRows).length,
  }
}

function nextBackupDir(home) {
  const parent = path.join(home, 'state', 'space-pack', 'mcp')
  const base = `backup-${timestamp()}`
  let suffix = 1
  while (true) {
    const dir = path.join(parent, suffix === 1 ? base : `${base}-${suffix}`)
    if (!fs.existsSync(dir)) return dir
    suffix += 1
  }
}

// 来源：scripts/migrate-mcp-to-official.mjs 的 createBackupDir()，沿用备份位置与 0700 目录约定。
function createBackupDir(home) {
  const parent = path.join(home, 'state', 'space-pack', 'mcp')
  try {
    fs.mkdirSync(parent, { recursive: true })
  } catch (error) {
    fail(`创建备份父目录失败（${fsCode(error)}）：${parent}`)
  }
  const base = `backup-${timestamp()}`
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

// 来源：scripts/migrate-mcp-to-official.mjs 的 atomicWrite()：同目录临时文件 + fsync + rename。
function atomicWrite(file, content, mode) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.migrate-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`)
  let fd
  try {
    fd = fs.openSync(tmp, 'wx', mode === undefined || mode === null ? 0o666 : mode)
    fs.writeFileSync(fd, content, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    fs.renameSync(tmp, file)
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch { /* 清理 */ } }
    try { fs.unlinkSync(tmp) } catch { /* 清理 */ }
    throw error
  }
}

function recheckUnchanged(file, snapshot) {
  const now = readSnapshot(file)
  if (now.sha256 !== snapshot.sha256 || now.size !== snapshot.size || now.mtimeMs !== snapshot.mtimeMs) {
    fail(`目标文件在生成清单后发生了变化（mtime 或内容摘要不一致）；已中止，未写目标文件（${file}）。`)
  }
}

function verifyWritten(yaml, file, plan) {
  let bytes
  try { bytes = fs.readFileSync(file) } catch (error) { fail(`写入后读取失败（${fsCode(error)}）`) }
  const actualText = bytes.toString('utf8')
  if (actualText !== plan.content) fail('写入后内容与本次生成的内容不一致')

  let doc
  try { doc = yaml.parseDocument(actualText) } catch { fail('写入后 YAML 解析异常') }
  if (doc.errors && doc.errors.length > 0) {
    const pos = doc.errors[0] && doc.errors[0].linePos && doc.errors[0].linePos[0]
    fail(`写入后 YAML 解析失败${pos ? `（第 ${pos.line} 行第 ${pos.col} 列）` : ''}`)
  }
  let js
  try { js = doc.toJS() } catch { fail('写入后 YAML 转对象失败') }
  if (!Array.isArray(js)) fail('写入后顶层不是 YAML 列表')
  if (!isDeepStrictEqual(js, plan.expectedRows)) fail('写入后的结构或字段与预期不符（其它内容发生变化）')
  const missingComments = missingCommentLines(plan.originalText, actualText)
  if (missingComments > 0) fail(`写入后原文件有 ${missingComments} 行注释缺失或发生变化`)

  const managers = js.filter((item) => isPlainObject(item) && (item.id === MANAGER_ID || item.name === MANAGER_PLUGIN))
  if (managers.length !== 1) fail('写入后 mcp-manager 条目数量不符')
  const manager = managers[0]
  if (isPlainObject(manager.config) && hasOwn(manager.config, 'servers')) {
    const remaining = isPlainObject(manager.config.servers)
      ? Object.keys(manager.config.servers).filter((name) => plan.names.includes(name))
      : plan.names
    if (remaining.length > 0) fail('写入后 mcp-manager.config.servers 仍含待迁移字典条目')
  }

  const rows = collectServerRows(js)
  if (rows.length !== plan.postServerRowCount) {
    fail(`写入后 mcp-server 行数量不符（期望 ${plan.postServerRowCount}，实际 ${rows.length}）`)
  }
  for (const expected of plan.newRows) {
    const found = rows.filter((row) => row.id === expected.id)
    if (found.length !== 1) fail(`写入后找不到唯一的服务器行 ${expected.id}`)
    if (!isDeepStrictEqual(found[0], expected)) fail(`写入后服务器行 ${expected.id} 的结构与预期不符`)
  }
}

function applyPlan({ yaml, plan, file, home, profile }) {
  const mode = plan.snapshot.mode
  recheckUnchanged(file, plan.snapshot)

  const backupDir = createBackupDir(home)
  const backupFile = path.join(backupDir, 'profiles', profile, 'cordis.patch.yml')
  try {
    fs.mkdirSync(path.dirname(backupFile), { recursive: true })
    fs.writeFileSync(backupFile, plan.snapshot.buffer, { mode: 0o600, flag: 'wx' })
    try { fs.chmodSync(backupFile, 0o600) } catch { /* Windows 上忽略 POSIX 权限 */ }
    const copied = fs.readFileSync(backupFile)
    if (!copied.equals(plan.snapshot.buffer)) {
      fail(`备份文件与原文件不是逐字节一致；已中止，未写目标文件。备份目录：${backupDir}`)
    }
  } catch (error) {
    if (error && error.safe) throw error
    fail(`备份失败（${fsCode(error)}）；未写目标文件。备份目录：${backupDir}`)
  }

  recheckUnchanged(file, plan.snapshot)

  try {
    atomicWrite(file, plan.content, mode)
    verifyWritten(yaml, file, plan)
  } catch (error) {
    const reason = error && error.safe ? error.message : `写入失败（${fsCode(error)}）`
    let rolledBack = false
    let detail = ''
    try {
      let current = null
      try { current = fs.readFileSync(file) } catch (readError) { if (!readError || readError.code !== 'ENOENT') throw readError }
      if (!current || !current.equals(plan.snapshot.buffer)) atomicWrite(file, plan.snapshot.buffer, mode)
      const after = fs.readFileSync(file)
      rolledBack = after.equals(plan.snapshot.buffer)
    } catch (rollbackError) {
      detail = fsCode(rollbackError)
    }
    if (rolledBack) fail(`写入或写入后校验失败：${reason}；已回滚到原文件（逐字节一致）。备份目录：${backupDir}`)
    fail(`写入或写入后校验失败：${reason}；回滚失败${detail ? `（${detail}）` : ''}，请从备份目录手动恢复原文件：${backupDir}`)
  }

  return {
    backupDir,
    backupFile,
    migratedCount: plan.newRows.length,
    postServerRowCount: plan.postServerRowCount,
  }
}

function printNone(plan, applied) {
  const lines = [
    `MCP 服务器行迁移（${applied ? 'apply' : 'dry-run'}）：没有可迁移的条目`,
    `目标文件：${plan.file}`,
    `原因：${plan.reason}；未写入任何文件，未创建备份。`,
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
}

function printPlan(plan, result) {
  const lines = []
  if (result) {
    lines.push('MCP 服务器行迁移（apply：已备份并写盘）')
  } else {
    lines.push('MCP 服务器行迁移清单（dry-run 预演：只读，不写盘；使用 --apply 才会备份并写盘）')
  }
  lines.push(`DSH home：${plan.home}`)
  lines.push(`profile：${plan.profile}`)
  lines.push(`目标文件：${plan.file}`)
  lines.push('')
  lines.push(`待迁移条目（mcp-manager.config.servers → ${SERVER_PLUGIN} 行，共 ${plan.newRows.length} 条）：`)
  for (const d of plan.descriptors) {
    const disabledText = d.willDisable ? '是（行顶层加 disabled: true）' : '否（行顶层不写 disabled）'
    lines.push(`- ${d.name}：action=migrate；transport=${d.transport}；toolLoading=${d.toolLoading}；将停用=${disabledText}；将删除字典键=${d.dictKey}；新行 id=${d.rowId}`)
  }
  lines.push('')
  lines.push(`摘要：将删除字典条目 ${plan.newRows.length} 个（${plan.names.join('、')}）；将新增 ${plan.newRows.length} 行（id：${plan.newRows.map((row) => row.id).join('、')}）。`)
  lines.push('删除后 mcp-manager.config.servers 为空：将删除 config.servers 键（mcp-manager 条目本身与其它 config 字段保留）。')
  lines.push(`新增行写入方式：${plan.insertMode === 'extend-last' ? '并入末尾已有的 insert 块' : '在 patch 末尾追加新的顶层 insert 块'}（与官方 ConfigEditor.insert 一致）。`)
  if (result) {
    lines.push('')
    lines.push(`备份目录：${result.backupDir}`)
    lines.push(`备份文件：${result.backupFile}`)
    lines.push(`已迁移条目数：${result.migratedCount}`)
    lines.push(`迁后 mcp-server 行数：${result.postServerRowCount}（迁移前 ${plan.preServerRowCount}，新增 ${result.migratedCount}）`)
    lines.push('校验：写前重读确认未变化；备份逐字节一致；写入后重读校验新行数量与 id、字典条目移除、其它内容不变。')
  } else {
    lines.push('')
    lines.push(`apply 时备份目录：${nextBackupDir(plan.home)}（dry-run 不创建）`)
    lines.push('提示：正式执行前建议退出正在运行的 DSH，避免并发改写 profile patch。')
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
  const profile = opts.profile
  const profileDir = path.join(home, 'profiles', profile)
  let dirStat
  try {
    dirStat = fs.statSync(profileDir)
  } catch (error) {
    if (error && error.code === 'ENOENT') fail(`profile "${profile}" 不存在：${profileDir}；已中止，未写任何文件。`)
    fail(`无法读取 profile 目录（${fsCode(error)}）：${profileDir}；已中止，未写任何文件。`)
  }
  if (!dirStat.isDirectory()) fail(`profile 路径不是目录：${profileDir}；已中止，未写任何文件。`)

  const file = path.join(profileDir, 'cordis.patch.yml')
  let fileStat
  try {
    fileStat = fs.statSync(file)
  } catch (error) {
    if (error && error.code === 'ENOENT') fail(`目标文件不存在：${file}；已中止，未写任何文件。`)
    fail(`无法读取目标文件（${fsCode(error)}）：${file}；已中止，未写任何文件。`)
  }
  if (!fileStat.isFile()) fail(`目标不是普通文件：${file}；已中止，未写任何文件。`)

  const yaml = await loadYaml()
  const snapshot = readSnapshot(file)
  const plan = buildPlan({ yaml, snapshot, file, home, profile })
  if (plan.status === 'none') {
    printNone(plan, opts.apply)
    return
  }
  if (!opts.apply) {
    printPlan(plan, null)
    return
  }
  const result = applyPlan({ yaml, plan, file, home, profile })
  printPlan(plan, result)
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const selfPath = fileURLToPath(import.meta.url)
if (invokedPath === selfPath) {
  runCli(process.argv.slice(2)).catch((error) => {
    if (error && error.safe) {
      process.stderr.write(`错误：${error.message}\n`)
    } else {
      process.stderr.write(`错误：迁移中止（${fsCode(error)}）；为避免泄露配置内容，不显示原始异常文本。\n`)
    }
    process.exitCode = 1
  })
}
