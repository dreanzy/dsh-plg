#!/usr/bin/env node
/**
 * 一次性迁移：旧 space-pack 托管 MCP → 官方 mcp-manager + 官方凭据存储。
 *
 * 默认只读（dry-run）；仅 `--apply` 才会先备份再写盘。
 * 清单绝不输出 env/headers 明文值，也不输出 command/args/url/cwd 的原值。
 * shortcut: 只支持旧 `servers.json`（version 1）与旧 pack/groups 布局；重复运行由
 * 「旧 servers.json 已归档 + 目标内容已是新格式」自然幂等，不写额外迁移标记。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const USAGE = [
  '用法：node scripts/migrate-mcp-to-official.mjs [--dry-run | --apply] [--home <DSH home>] [--profile <name>]',
  '',
  '默认 dry-run：只读校验并输出中文迁移清单，不写任何文件。',
  '  --apply          先备份再写盘（不要对正在运行的 DSH home 直接执行）',
  '  --dry-run        显式预演；与 --apply 互斥（默认模式就是 dry-run）',
  '  --home <dir>     指定 DSH home，默认 $DSH_HOME 或 ~/.dsh；测试时指向副本',
  '  --profile <name> 指定 profile，默认 $DSH_PROFILE 或 web；用户层 patch 为 <home>/profiles/<name>/cordis.patch.yml',
  '  --help           显示本帮助',
  '',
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

function parseJsonText(text, file) {
  try {
    return JSON.parse(text)
  } catch (error) {
    // 解析器的原始 message 可能引用含秘密的源码片段，只保留位置数字。
    const match = /position (\d+)/.exec(String(error && error.message))
    fail(`${file} 不是合法 JSON${match ? `（位置 ${match[1]}）` : ''}；已中止（不显示解析器原文）。`)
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

function rewriteRowKey(oldKey) {
  if (oldKey.startsWith('own:') || oldKey.startsWith('global:')) return `server:${oldKey.slice(oldKey.indexOf(':') + 1)}`
  return oldKey
}

function validateJsonRoot(root, file, label) {
  if (!isPlainObject(root)) fail(`${file} 顶层不是对象（${label}）；已中止。`)
  if (root.version !== 1) fail(`${file} 的 version 不是 1（不支持的 ${label} 布局）；已中止。`)
}

function planPacks(text, file) {
  if (text === null) {
    return { exists: false, raw: null, changed: false, originalText: null, content: null, summary: [], warnings: [] }
  }
  const root = parseJsonText(text, file)
  validateJsonRoot(root, file, 'packs.json')
  if (!isPlainObject(root.packs)) fail(`${file} 的 packs 不是对象；已中止。`)
  const warnings = []
  const summary = []
  const newPacks = {}
  for (const packId of Object.keys(root.packs).sort()) {
    const pack = root.packs[packId]
    if (!isPlainObject(pack)) fail(`${file} 的 packs.${packId} 不是对象；已中止。`)
    const newPack = {}
    let packSummary = { id: packId, hasRows: false, rows: [], removed: [] }
    for (const key of Object.keys(pack)) {
      if (key === 'rows') {
        const rows = pack.rows
        if (!isPlainObject(rows)) fail(`${file} 的 packs.${packId}.rows 不是对象；已中止。`)
        const mapped = new Map()
        for (const oldKey of Object.keys(rows).sort()) {
          const newKey = rewriteRowKey(oldKey)
          if (mapped.has(newKey)) {
            fail(`行键冲突：${file} 的 packs.${packId}.rows 中 "${mapped.get(newKey)}" 与 "${oldKey}" 都映射到 "${newKey}"；已中止，不会覆盖。`)
          }
          mapped.set(newKey, oldKey)
        }
        const migratedRows = {}
        const rowSummaries = []
        const removed = new Set()
        for (const newKey of [...mapped.keys()].sort()) {
          const oldKey = mapped.get(newKey)
          const row = rows[oldKey]
          if (!isPlainObject(row)) fail(`${file} 的 packs.${packId}.rows["${oldKey}"] 不是对象；已中止。`)
          const newRow = {}
          if (hasOwn(row, 'enabled')) {
            if (typeof row.enabled !== 'boolean') {
              fail(`${file} 的 packs.${packId}.rows["${oldKey}"].enabled 不是布尔值；已中止（不显示原值）。`)
            }
            ownSet(newRow, 'enabled', row.enabled)
          }
          const dropped = Object.keys(row).filter((k) => k !== 'enabled').sort()
          for (const name of dropped) removed.add(name)
          ownSet(migratedRows, newKey, newRow)
          rowSummaries.push({ oldKey, newKey, enabled: typeof row.enabled === 'boolean' ? row.enabled : null, dropped })
        }
        ownSet(newPack, 'rows', migratedRows)
        packSummary = { id: packId, hasRows: true, rows: rowSummaries, removed: [...removed].sort() }
      } else {
        // name / groups（值）与其他 pack 字段原样保留。
        ownSet(newPack, key, pack[key])
      }
    }
    ownSet(newPacks, packId, newPack)
    summary.push(packSummary)
  }
  const out = {}
  ownSet(out, 'version', root.version)
  if (hasOwn(root, 'ui')) ownSet(out, 'ui', root.ui)
  ownSet(out, 'packs', newPacks)
  for (const key of Object.keys(root)) {
    if (key !== 'version' && key !== 'ui' && key !== 'packs') ownSet(out, key, root[key])
  }
  const content = `${JSON.stringify(out, null, 2)}\n`
  const warningsForUnknown = []
  for (const p of summary) {
    for (const r of p.rows) {
      if (!r.oldKey.startsWith('own:') && !r.oldKey.startsWith('global:') && !r.oldKey.startsWith('server:')) {
        warningsForUnknown.push(`packs.${p.id}.rows 存在未识别的行键 "${r.oldKey}"，已原样保留，请核对。`)
      }
    }
  }
  warnings.push(...warningsForUnknown)
  return { exists: true, raw: root, changed: content !== text, originalText: text, content, summary, warnings }
}

function planGroups(text, file) {
  if (text === null) {
    return { exists: false, changed: false, originalText: null, content: null, renames: [], groupsCount: null, warnings: [] }
  }
  const root = parseJsonText(text, file)
  validateJsonRoot(root, file, 'groups.json')
  let assignmentsOut = null
  const renames = []
  if (hasOwn(root, 'assignments')) {
    if (!isPlainObject(root.assignments)) fail(`${file} 的 assignments 不是对象；已中止。`)
    const mapped = new Map()
    for (const oldKey of Object.keys(root.assignments).sort()) {
      const newKey = rewriteRowKey(oldKey)
      if (mapped.has(newKey)) {
        fail(`行键冲突：${file} 的 assignments 中 "${mapped.get(newKey)}" 与 "${oldKey}" 都映射到 "${newKey}"；已中止，不会覆盖。`)
      }
      mapped.set(newKey, oldKey)
    }
    assignmentsOut = {}
    for (const newKey of [...mapped.keys()].sort()) {
      const oldKey = mapped.get(newKey)
      ownSet(assignmentsOut, newKey, root.assignments[oldKey])
      renames.push({ oldKey, newKey })
    }
  }
  const out = {}
  ownSet(out, 'version', root.version)
  for (const key of Object.keys(root)) {
    if (key === 'version') continue
    if (key === 'assignments') ownSet(out, key, assignmentsOut)
    else ownSet(out, key, root[key])
  }
  const content = `${JSON.stringify(out, null, 2)}\n`
  const groupsCount = Array.isArray(root.groups) ? root.groups.length : null
  return { exists: true, changed: content !== text, originalText: text, content, renames, groupsCount, warnings: [] }
}

function parseOldServers(text, file) {
  if (text === null) return null
  const root = parseJsonText(text, file)
  validateJsonRoot(root, file, 'servers.json')
  if (!isPlainObject(root.servers)) fail(`${file} 的 servers 不是对象；已中止。`)
  return root.servers
}

function deriveToolLoading(name, oldPacksRaw, packsFile) {
  let row
  if (oldPacksRaw && isPlainObject(oldPacksRaw.packs)) {
    const pack = oldPacksRaw.packs.default
    if (isPlainObject(pack) && hasOwn(pack, 'rows')) {
      if (!isPlainObject(pack.rows)) fail(`${packsFile} 的 packs.default.rows 不是对象，无法推导 toolLoading；已中止。`)
      if (hasOwn(pack.rows, `own:${name}`)) {
        row = pack.rows[`own:${name}`]
        if (!isPlainObject(row)) fail(`${packsFile} 的 packs.default.rows["own:${name}"] 不是对象；已中止。`)
      }
    }
  }
  const mode = row && hasOwn(row, 'mode') ? row.mode : undefined
  if (mode === undefined) {
    return { toolLoading: 'on-demand', basis: `未配置 packs.default.rows["own:${name}"].mode（缺省）→ on-demand` }
  }
  if (mode === 'eager') {
    return { toolLoading: 'eager', basis: `packs.default.rows["own:${name}"].mode=eager → eager` }
  }
  if (mode === 'dynamic' || mode === 'lazy') {
    return { toolLoading: 'on-demand', basis: `packs.default.rows["own:${name}"].mode=${mode} → on-demand` }
  }
  fail(`服务器 ${name} 的旧加载模式不在支持范围（仅支持 eager、dynamic、lazy 或缺省）；已中止（不显示原值）。`)
}

function refPart(value) {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '_')
}

function collectServers(oldServers, oldPacksRaw, packsFile) {
  const names = Object.keys(oldServers).sort()
  const skeleton = new Map()
  const warnings = []
  for (const name of names) {
    if (name === '') fail('旧 servers.json 中存在空服务器名；已中止。')
    const def = oldServers[name]
    if (!isPlainObject(def)) fail(`服务器 ${name} 的旧定义不是对象；已中止。`)
    let transport
    if (def.transport === 'stdio') transport = 'stdio'
    else if (def.transport === 'http' || def.transport === 'streamable-http') transport = 'streamable-http'
    else fail(`服务器 ${name} 的 transport 不受支持（仅支持 stdio、http、streamable-http）；已中止（不显示原值）。`)

    const allowed = transport === 'stdio'
      ? new Set(['transport', 'command', 'args', 'env', 'cwd'])
      : new Set(['transport', 'url', 'headers'])
    const cross = transport === 'stdio' ? 'headers' : 'env'
    for (const key of Object.keys(def)) {
      if (!allowed.has(key) && key !== cross && key !== 'headers' && key !== 'env') {
        warnings.push(`服务器 ${name} 的旧字段 ${key} 不属于官方迁移字段，已忽略（不显示值）。`)
      }
    }
    if (hasOwn(def, cross)) warnings.push(`服务器 ${name} 含跨传输字段 ${cross}：其值按规则处理凭据，但不写入官方条目。`)

    if (transport === 'stdio') {
      if (typeof def.command !== 'string' || def.command === '') fail(`服务器 ${name} 缺少非空字符串 command，无法生成合法官方条目；已中止。`)
      if (hasOwn(def, 'args') && (!Array.isArray(def.args) || def.args.some((x) => typeof x !== 'string'))) {
        fail(`服务器 ${name} 的 args 不是字符串数组；已中止。`)
      }
      if (hasOwn(def, 'cwd') && typeof def.cwd !== 'string') fail(`服务器 ${name} 的 cwd 不是字符串；已中止。`)
    } else if (typeof def.url !== 'string' || def.url === '') {
      fail(`服务器 ${name} 缺少非空字符串 url，无法生成合法官方条目；已中止。`)
    }

    const sections = {}
    for (const section of ['env', 'headers']) {
      const items = []
      if (hasOwn(def, section)) {
        const raw = def[section]
        if (!isPlainObject(raw)) fail(`服务器 ${name} 的 ${section} 不是对象；已中止。`)
        for (const key of Object.keys(raw).sort()) {
          const value = raw[key]
          if (typeof value !== 'string') {
            fail(`服务器 ${name} 的 ${section}.${key} 不是字符串，无法写入凭据存储；已中止（不显示原值）。`)
          }
          items.push({
            key,
            value,
            section,
            fieldLabel: section === 'env' ? 'ENV' : 'HEADER',
            inEntry: section === 'env' ? transport === 'stdio' : transport === 'streamable-http',
          })
        }
      }
      sections[section] = items
    }
    const derived = deriveToolLoading(name, oldPacksRaw, packsFile)
    skeleton.set(name, { name, transport, def, sections, toolLoading: derived.toolLoading, basis: derived.basis })
  }
  return { names, skeleton, warnings }
}

function resolveServersAndCredentials(yaml, home, skeleton, warnings) {
  const file = path.join(home, '.credentials.yaml')
  let plainNeeded = false
  for (const server of skeleton.values()) {
    for (const section of ['env', 'headers']) {
      for (const item of server.sections[section]) {
        if (item.value !== '' && !TEMPLATE_RE.test(item.value)) plainNeeded = true
      }
    }
  }

  let exists = false
  let originalText = null
  let doc = null
  let originalJs = null
  let existingRefs = {}
  if (plainNeeded) {
    originalText = readOptionalText(file)
    exists = originalText !== null
    if (exists) {
      const parsed = parseYamlForEdit(yaml, originalText, file)
      doc = parsed.doc
      originalJs = parsed.js
      if (!isPlainObject(originalJs) || !yaml.isMap(doc.contents)) {
        fail(`${file} 顶层不是映射，无法安全合并 refs；已中止（不显示原值）。`)
      }
      if (originalJs.version !== 1) fail(`${file} 的 version 不是 1，无法安全合并 refs；已中止。`)
      if (hasOwn(originalJs, 'refs')) {
        if (!isPlainObject(originalJs.refs)) fail(`${file} 的 refs 不是映射，无法安全合并；已中止。`)
        existingRefs = originalJs.refs
      }
    }
  }

  const taken = new Map()
  for (const key of Object.keys(existingRefs)) {
    taken.set(key, { value: existingRefs[key], isString: typeof existingRefs[key] === 'string' })
  }
  const newWrites = new Map() // ref -> value（仅供内存生成凭据文档，绝不进清单）
  const writeRefs = []
  const converted = new Map()
  const manifestServers = []
  const counts = { new: 0, reusedExisting: 0, reusedPlanned: 0, template: 0, empty: 0 }

  for (const server of skeleton.values()) {
    const maps = { env: {}, headers: {} }
    const fieldOps = []
    for (const section of ['env', 'headers']) {
      for (const item of server.sections[section]) {
        let action
        let refName = null
        let template = null
        let storedValue = item.value
        if (item.value === '') {
          action = 'empty'
          counts.empty += 1
          warnings.push(`服务器 ${server.name} 的 ${section}.${item.key} 是空字符串，无法存入凭据存储；保留原值，请手动处理。`)
        } else if (TEMPLATE_RE.test(item.value)) {
          action = 'template'
          refName = TEMPLATE_RE.exec(item.value)[1]
          counts.template += 1
        } else {
          const base = `MCP_${refPart(server.name)}_${item.fieldLabel}_${refPart(item.key)}`
          let candidate = base
          let suffix = 1
          while (true) {
            if (!taken.has(candidate)) {
              taken.set(candidate, { value: item.value, isString: true })
              newWrites.set(candidate, item.value)
              action = 'new'
              counts.new += 1
              break
            }
            const held = taken.get(candidate)
            if (held.isString && held.value === item.value) {
              if (newWrites.has(candidate)) {
                action = 'reused-planned'
                counts.reusedPlanned += 1
              } else {
                action = 'reused-existing'
                counts.reusedExisting += 1
              }
              break
            }
            suffix += 1
            candidate = `${base}_${suffix}`
          }
          refName = candidate
          template = '${credential:' + refName + '}'
          storedValue = template
          writeRefs.push({ ref: refName, server: server.name, section, key: item.key, action })
        }
        ownSet(maps[section], item.key, storedValue)
        fieldOps.push({
          section,
          key: item.key,
          action,
          refName,
          template,
          inEntry: item.inEntry,
        })
      }
    }

    // 官方条目字段顺序：transport → 传输字段 → toolLoading → enabled。
    const entry = {}
    if (server.transport === 'stdio') {
      ownSet(entry, 'transport', 'stdio')
      ownSet(entry, 'command', server.def.command)
      if (hasOwn(server.def, 'args')) ownSet(entry, 'args', [...server.def.args])
      if (hasOwn(server.def, 'env')) ownSet(entry, 'env', maps.env)
      if (hasOwn(server.def, 'cwd')) ownSet(entry, 'cwd', server.def.cwd)
    } else {
      ownSet(entry, 'transport', 'streamable-http')
      ownSet(entry, 'url', server.def.url)
      if (hasOwn(server.def, 'headers')) ownSet(entry, 'headers', maps.headers)
    }
    ownSet(entry, 'toolLoading', server.toolLoading)
    ownSet(entry, 'enabled', true)
    converted.set(server.name, entry)

    // 给清单的字段描述：只输出字段名、计数与引用，不输出任何原值。
    const entryFields = []
    for (const key of Object.keys(entry)) {
      if (key === 'transport') entryFields.push(`transport=${entry.transport}`)
      else if (key === 'toolLoading') entryFields.push(`toolLoading=${entry.toolLoading}`)
      else if (key === 'enabled') entryFields.push('enabled=true')
      else if (key === 'command' || key === 'url' || key === 'cwd') entryFields.push(`${key}=<保留，不打印原值>`)
      else if (key === 'args') entryFields.push(`args=<保留，${entry.args.length} 项>`)
      else if (key === 'env' || key === 'headers') entryFields.push(`${key}=<${Object.keys(entry[key]).length} 个字段，引用见下>`)
      else entryFields.push(`${key}=<保留>`)
    }
    manifestServers.push({
      name: server.name,
      transport: server.transport,
      toolLoading: server.toolLoading,
      basis: server.basis,
      entryFields,
      fieldOps: fieldOps.filter((op) => op.refName !== null || op.action === 'empty'),
      allFieldOps: fieldOps,
    })
  }

  const sortedWrites = [...newWrites.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  let content = null
  let changed = false
  let newFile = false
  if (sortedWrites.length > 0) {
    newFile = !exists
    let editedDoc = doc
    try {
      if (!exists) {
        const freshRefs = {}
        for (const [ref, value] of sortedWrites) ownSet(freshRefs, ref, value)
        editedDoc = new yaml.Document({ version: 1, refs: freshRefs })
      } else {
        for (const [ref, value] of sortedWrites) editedDoc.setIn(['refs', ref], value)
      }
      content = editedDoc.toString({ lineWidth: 0 })
    } catch {
      fail(`编辑凭据文档失败（${file}）；已中止，未写任何文件（不显示原值）。`)
    }
    if (!content.endsWith('\n')) content += '\n'
    if (!exists) {
      const check = parseYamlForEdit(yaml, content, `${file}（迁移后校验）`)
      if (!isPlainObject(check.js) || check.js.version !== 1 || !isPlainObject(check.js.refs)) {
        fail('凭据文件迁移校验失败：新建文档结构不符；已中止，未写盘。')
      }
      if (Object.keys(check.js).sort().join(',') !== 'refs,version') {
        fail('凭据文件迁移校验失败：新建文档出现意外顶层键；已中止，未写盘。')
      }
    } else {
      const check = parseYamlForEdit(yaml, content, `${file}（迁移后校验）`)
      if (!isPlainObject(check.js) || check.js.version !== 1 || !isPlainObject(check.js.refs)) {
        fail('凭据文件迁移校验失败：修改后结构不符；已中止，未写盘。')
      }
      for (const key of Object.keys(originalJs)) {
        if (key === 'refs') {
          for (const ref of Object.keys(originalJs.refs)) {
            if (!isDeepStrictEqual(check.js.refs[ref], originalJs.refs[ref])) {
              fail(`凭据文件迁移校验失败：已有引用 ${ref} 发生变化；已中止，未写盘。`)
            }
          }
        } else if (!isDeepStrictEqual(check.js[key], originalJs[key])) {
          fail(`凭据文件迁移校验失败：顶层键 ${key} 发生变化；已中止，未写盘。`)
        }
      }
      for (const key of Object.keys(check.js)) {
        if (!hasOwn(originalJs, key) && key !== 'refs') {
          fail(`凭据文件迁移校验失败：出现意外顶层键 ${key}；已中止，未写盘。`)
        }
      }
    }
    const check = parseYamlForEdit(yaml, content, `${file}（迁移后校验）`)
    for (const [ref, value] of sortedWrites) {
      if (typeof check.js.refs[ref] !== 'string' || check.js.refs[ref] !== value) {
        fail(`凭据文件迁移校验失败：引用 ${ref} 的值未能逐字保留；已中止，未写盘。`)
      }
    }
    changed = !exists || content !== originalText
  }

  const credentialPlan = {
    file,
    checked: plainNeeded,
    exists,
    originalText,
    changed,
    newFile: changed && newFile,
    content: changed ? content : null,
    writeRefs,
    writeCount: sortedWrites.length,
    counts,
  }
  return { converted, manifestServers, cred: credentialPlan }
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
    fail(`${file} 含多个 id=mcp-manager 条目，无法确定合并目标；已中止。`)
  }
  const index = managerIndexes.length === 1 ? managerIndexes[0] : -1
  let existingServers = {}
  if (index !== -1) {
    const row = rows[index]
    if (hasOwn(row, 'config')) {
      if (!isPlainObject(row.config)) fail(`${file} 的 mcp-manager 条目 config 不是映射，无法安全合并；已中止。`)
      if (hasOwn(row.config, 'servers')) {
        if (!isPlainObject(row.config.servers)) fail(`${file} 的 mcp-manager.config.servers 不是映射，无法安全合并；已中止。`)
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

function ensureYamlSeq(doc, yaml, file) {
  if (yaml.isSeq(doc.contents)) return
  if (doc.contents === null) {
    doc.contents = doc.createNode([])
    return
  }
  if (yaml.isScalar(doc.contents) && doc.contents.value === null) {
    // 仅含注释的空 patch：把注释提升到文档级再补空序列。
    const note = doc.contents.commentBefore
    if (note && !doc.commentBefore) doc.commentBefore = note
    doc.contents = doc.createNode([])
    return
  }
  fail(`${file} 顶层不是 YAML 列表（Cordis patch 应为数组）；已中止。`)
}

function planPatch(yaml, home, profile, converted, warnings) {
  const profileFile = path.join(home, 'profiles', profile, 'cordis.patch.yml')
  const homeFile = path.join(home, 'cordis.patch.yml')
  const profileInfo = inspectPatchFile(yaml, profileFile, readOptionalText(profileFile))
  const homeInfo = inspectPatchFile(yaml, homeFile, readOptionalText(homeFile))

  let target
  let action
  let reason
  if (profileInfo.hasManager) {
    target = profileInfo
    action = 'merge'
    reason = '发现顺序：先检查 profile 用户层，其已含 id=mcp-manager 条目；选择 profile 用户层并合并进该条目。'
    if (homeInfo.hasManager) {
      warnings.push('profile 与全局 home 用户层都含 mcp-manager 条目；本次只合并到 profile 用户层，home 条目保持不变，请核对官方层叠优先级下是否互相覆盖。')
    }
  } else if (homeInfo.hasManager) {
    target = homeInfo
    action = 'merge'
    reason = '发现顺序：先检查 profile 用户层（无 mcp-manager 条目），再检查全局 home 用户层（已有 id=mcp-manager 条目）；选择实际拥有该条目的全局 home 用户层。'
  } else {
    target = profileInfo
    action = target.exists ? 'append' : 'create'
    reason = '发现顺序：先检查 profile 用户层（无 mcp-manager 条目），再检查全局 home 用户层（无 mcp-manager 条目）；该行由官方 web bundle base 提供，因此把 Settings 用户层条目写入 profile 的 cordis.patch.yml。'
  }

  const names = [...converted.keys()].sort()
  const conflicts = names.filter((name) => hasOwn(target.existingServers, name))
  if (conflicts.length > 0) {
    fail(`重名冲突：目标文件 ${target.file} 的 mcp-manager.config.servers 已存在同名服务器 ${conflicts.join('、')}；拒绝覆盖，已中止（未写任何文件）。`)
  }

  let doc
  try {
    if (!target.exists) {
      const entries = {}
      for (const name of names) ownSet(entries, name, converted.get(name))
      doc = new yaml.Document([{ id: 'mcp-manager', config: { servers: entries } }])
    } else {
      doc = target.doc
      ensureYamlSeq(doc, yaml, target.file)
      if (action === 'merge') {
        for (const name of names) {
          doc.setIn([target.index, 'config', 'servers', name], doc.createNode(converted.get(name)))
        }
      } else {
        const entries = {}
        for (const name of names) ownSet(entries, name, converted.get(name))
        doc.add(doc.createNode({ id: 'mcp-manager', config: { servers: entries } }))
      }
    }
  } catch (error) {
    if (error && error.safe) throw error
    fail(`编辑目标 patch 失败（${target.file}）；已中止，未写任何文件（不显示原值）。`)
  }

  let content = null
  try {
    content = doc.toString({ lineWidth: 0 })
  } catch {
    fail(`序列化目标 patch 失败（${target.file}）；已中止，未写任何文件。`)
  }
  if (!content.endsWith('\n')) content += '\n'

  // 重新解析校验：原条目/字段全保留，只增加本次迁移的 servers；值逐字往返。
  const check = parseYamlForEdit(yaml, content, `${target.file}（迁移后校验）`)
  const expected = target.exists ? JSON.parse(JSON.stringify(target.js ?? [])) : []
  if (action === 'merge') {
    const row = expected[target.index]
    if (!isPlainObject(row.config)) ownSet(row, 'config', {})
    if (!isPlainObject(row.config.servers)) ownSet(row.config, 'servers', {})
    for (const name of names) ownSet(row.config.servers, name, converted.get(name))
  } else {
    const entries = {}
    for (const name of names) ownSet(entries, name, converted.get(name))
    expected.push({ id: 'mcp-manager', config: { servers: entries } })
  }
  if (!isDeepStrictEqual(check.js, expected)) {
    fail(`目标 patch 迁移校验失败（${target.file}）：结果与预期不符，已中止且未写盘；可能原文件含特殊 YAML 结构，请人工核对。`)
  }

  return {
    skipped: false,
    changed: !target.exists || content !== target.text,
    targetFile: target.file,
    targetRel: path.relative(home, target.file),
    targetExisted: target.exists,
    originalText: target.exists ? target.text : null,
    content,
    action,
    reason,
    discovery: {
      profileFile,
      profileExists: profileInfo.exists,
      profileHasManager: profileInfo.hasManager,
      homeFile,
      homeExists: homeInfo.exists,
      homeHasManager: homeInfo.hasManager,
    },
    existingServerNames: target.existingServerNames,
    addedServerNames: names,
  }
}

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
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

function statModeOrNull(file) {
  try { return fs.statSync(file).mode & 0o777 } catch { return null }
}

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

function buildPlan({ home, profile, yaml }) {
  const mcpConfigDir = path.join(home, 'config', 'space-pack', 'mcp')
  const files = {
    servers: path.join(mcpConfigDir, 'servers.json'),
    packs: path.join(mcpConfigDir, 'packs.json'),
    groups: path.join(mcpConfigDir, 'groups.json'),
    workspaces: path.join(mcpConfigDir, 'workspaces.json'),
    credentials: path.join(home, '.credentials.yaml'),
  }
  const serversText = readOptionalText(files.servers)
  const packsText = readOptionalText(files.packs)
  const groupsText = readOptionalText(files.groups)

  // 先完成所有解析与校验；任何失败都发生在此处，早于备份与写盘。
  const packs = planPacks(packsText, files.packs)
  const groups = planGroups(groupsText, files.groups)
  const oldServers = parseOldServers(serversText, files.servers)
  const warnings = [...packs.warnings, ...groups.warnings]

  let manifestServers = []
  let credentials = {
    file: files.credentials,
    checked: false,
    exists: null,
    originalText: null,
    changed: false,
    newFile: false,
    content: null,
    writeRefs: [],
    writeCount: 0,
    counts: { new: 0, reusedExisting: 0, reusedPlanned: 0, template: 0, empty: 0 },
  }
  let patch = {
    skipped: true,
    changed: false,
    targetFile: null,
    targetRel: null,
    targetExisted: false,
    originalText: null,
    content: null,
    action: null,
    reason: null,
    discovery: null,
    existingServerNames: [],
    addedServerNames: [],
  }

  if (oldServers !== null) {
    const collected = collectServers(oldServers, packs.raw, files.packs)
    warnings.push(...collected.warnings)
    const resolved = resolveServersAndCredentials(yaml, home, collected.skeleton, warnings)
    manifestServers = resolved.manifestServers
    credentials = resolved.cred
    if (collected.names.length > 0) {
      patch = planPatch(yaml, home, profile, resolved.converted, warnings)
    }
  }

  const writes = []
  const archives = []
  const expectedBefore = new Map()
  const remember = (file, existed, originalText) => {
    if (!expectedBefore.has(file)) expectedBefore.set(file, { existed, text: existed ? originalText : null })
  }

  if (credentials.changed) {
    const mode = credentials.exists ? (statModeOrNull(files.credentials) ?? 0o600) : 0o600
    writes.push({
      path: files.credentials,
      label: '官方凭据存储 .credentials.yaml',
      content: credentials.content,
      existed: credentials.exists,
      originalText: credentials.originalText,
      mode,
    })
    remember(files.credentials, credentials.exists, credentials.originalText)
  }
  if (!patch.skipped && patch.changed) {
    const mode = patch.targetExisted ? (statModeOrNull(patch.targetFile) ?? 0o644) : 0o666
    writes.push({
      path: patch.targetFile,
      label: 'profile/home 用户层 cordis.patch.yml',
      content: patch.content,
      existed: patch.targetExisted,
      originalText: patch.originalText,
      mode,
    })
    remember(patch.targetFile, patch.targetExisted, patch.originalText)
  }
  if (packs.changed) {
    writes.push({
      path: files.packs,
      label: 'space-pack 策略 packs.json',
      content: packs.content,
      existed: true,
      originalText: packs.originalText,
      mode: statModeOrNull(files.packs) ?? 0o644,
    })
    remember(files.packs, true, packs.originalText)
  }
  if (groups.changed) {
    writes.push({
      path: files.groups,
      label: 'space-pack 策略 groups.json',
      content: groups.content,
      existed: true,
      originalText: groups.originalText,
      mode: statModeOrNull(files.groups) ?? 0o644,
    })
    remember(files.groups, true, groups.originalText)
  }
  if (serversText !== null) {
    archives.push({
      path: files.servers,
      label: '旧托管定义 servers.json（已归档后从原位置移除）',
      originalText: serversText,
      mode: statModeOrNull(files.servers) ?? 0o644,
      backupRel: 'config/space-pack/mcp/servers.json',
    })
    remember(files.servers, true, serversText)
  }

  const mcpDirExists = fs.existsSync(mcpConfigDir)
  if (mcpDirExists && !fs.statSync(mcpConfigDir).isDirectory()) fail(`${mcpConfigDir} 不是目录；已中止。`)
  const copies = []
  const backupRelItems = []
  if (mcpDirExists) backupRelItems.push('config/space-pack/mcp/')
  if (credentials.changed && credentials.exists) {
    copies.push({ src: files.credentials, rel: '.credentials.yaml', secret: true })
    backupRelItems.push('.credentials.yaml')
  }
  if (!patch.skipped && patch.changed && patch.targetExisted) {
    copies.push({ src: patch.targetFile, rel: patch.targetRel, secret: false })
    backupRelItems.push(patch.targetRel.split(path.sep).join('/'))
  }

  const anyChange = writes.length > 0 || archives.length > 0
  const plan = {
    home,
    profile,
    mcpConfigDir,
    files,
    packs,
    groups,
    manifestServers,
    credentials,
    patch,
    warnings,
    writes,
    archives,
    expectedBefore,
    mcpDirExists,
    backup: {
      dir: anyChange ? nextBackupDir(home) : null,
      relItems: anyChange ? backupRelItems : [],
      copies,
    },
    anyChange,
  }
  return plan
}

function describeAction(action) {
  if (action === 'merge') return '合并进已有 mcp-manager 条目'
  if (action === 'append') return '追加 mcp-manager 条目'
  return '新建用户层 patch 并写入 mcp-manager 条目'
}

function fieldActionText(op) {
  switch (op.action) {
    case 'new': return `新写入凭据引用 ${op.refName}；条目值改为 ${op.template}`
    case 'reused-existing': return `复用已有同值凭据引用 ${op.refName}；条目值使用 ${op.template}`
    case 'reused-planned': return `复用本次迁移已生成的同值凭据引用 ${op.refName}；条目值使用 ${op.template}`
    case 'template': return `已是整串凭据模板，保留原引用 ${op.refName}（不写入凭据存储）`
    case 'empty': return '空字符串：无法存入凭据存储，保留原值 ""（警告）'
    default: return '未知动作'
  }
}

function printManifest(plan, phase, result) {
  const lines = []
  if (!plan.anyChange) {
    lines.push(`MCP 迁移清单（${phase === 'dry-run' ? 'dry-run 预演' : 'apply'}：无操作）`)
    lines.push(`DSH home：${plan.home}`)
    lines.push(`profile：${plan.profile}`)
    lines.push('未发现需要迁移的内容（旧 servers.json 不存在或为空待归档项，packs/groups 已无旧行键与废弃字段）；未创建备份，未写入任何文件。')
    process.stdout.write(`${lines.join('\n')}\n`)
    return
  }

  if (phase === 'dry-run') {
    lines.push('MCP 迁移清单（dry-run 预演：只读校验与生成完成，未写入任何文件；使用 --apply 才会先备份再写盘）')
  } else {
    lines.push('MCP 迁移清单（apply：已先备份并写盘完成）')
  }
  lines.push(`DSH home：${plan.home}`)
  lines.push(`profile：${plan.profile}`)
  lines.push(`凭据存储文件：${plan.credentials.file}`)
  lines.push('')

  lines.push(`服务器（${plan.manifestServers.length} 台旧托管定义 → 官方 mcp-manager）：`)
  if (plan.manifestServers.length === 0) lines.push('  无旧服务器条目（servers 为空）。')
  for (const server of plan.manifestServers) {
    lines.push(`- 服务器：${server.name}`)
    lines.push(`  迁移后条目字段：${server.entryFields.join('；')}`)
    lines.push(`  toolLoading 推导：${server.basis}`)
    const ops = server.allFieldOps
    if (ops.length === 0) {
      lines.push('  凭据字段：无 env/headers 字段（不写入凭据存储）')
    } else {
      lines.push('  凭据/字段：')
      for (const op of ops) {
        const cross = op.inEntry ? '' : '（跨传输字段：值按规则处理，但不写入官方条目）'
        lines.push(`    - ${op.section}.${op.key}：${fieldActionText(op)}${cross}`)
      }
    }
    lines.push('  enabled：官方条目 enabled=true；默认/工作区 pack 的 enabled 布尔值保留在 packs.json')
  }

  lines.push('')
  const cred = plan.credentials
  let credState
  if (!cred.checked) credState = '无需改写：没有普通 env/headers 值需要写入；未读取凭据文件'
  else if (!cred.changed) credState = '无需改写：普通值均复用已有同值引用（或无需写入）；文件保持原样'
  else if (cred.newFile) credState = `将新建：写入 ${cred.writeCount} 条引用（version: 1, refs）`
  else credState = `将更新：新增 ${cred.writeCount} 条引用，保留原有 refs/records/其他键与注释`
  lines.push(`凭据存储：${credState}`)
  if (cred.checked) {
    lines.push(`  计数：新写入引用 ${cred.counts.new} 个；复用已有同值 ${cred.counts.reusedExisting} 个；复用本次已生成同值 ${cred.counts.reusedPlanned} 个；保留原模板 ${cred.counts.template} 个；空值警告 ${cred.counts.empty} 个（均按字段计）`)
  }
  if (cred.writeRefs.length > 0) {
    lines.push('  新引用名单（只显示引用名与来源字段，不显示值）：')
    for (const item of cred.writeRefs) {
      if (item.action === 'new') lines.push(`    - ${item.ref} ← ${item.server} 的 ${item.section}.${item.key}`)
    }
  }

  lines.push('')
  lines.push(`策略文件 packs.json：${plan.files.packs}（${plan.packs.exists ? (plan.packs.changed ? '将改写' : '不变') : '不存在'}）`)
  if (plan.packs.exists) {
    for (const pack of plan.packs.summary) {
      if (!pack.hasRows) {
        lines.push(`  pack ${pack.id}：无 rows 字段（其余字段原样保留）`)
      } else if (pack.rows.length === 0) {
        lines.push(`  pack ${pack.id}：rows 为空（不变）`)
      } else {
        const rowsText = pack.rows.map((r) => {
          const keyNote = r.newKey !== r.oldKey ? `（原行键 ${r.oldKey}）` : ''
          const enabledText = r.enabled === null ? '未设置（跟随）' : String(r.enabled)
          const dropNote = r.dropped.length > 0 ? `（删除字段：${r.dropped.join('、')}）` : ''
          return `${r.newKey} enabled=${enabledText}${keyNote}${dropNote}`
        }).join('；')
        lines.push(`  pack ${pack.id}：${rowsText}`)
      }
    }
    lines.push('  ui、各 pack 的 groups 值原样保留；行内仅保留 enabled 布尔值')
  }

  lines.push(`策略文件 groups.json：${plan.files.groups}（${plan.groups.exists ? (plan.groups.changed ? '将改写' : '不变') : '不存在'}）`)
  if (plan.groups.exists) {
    if (plan.groups.renames.length === 0) {
      lines.push('  assignments：无行键（不变）')
    } else {
      lines.push(`  assignments 行键：${plan.groups.renames.map((r) => `${r.oldKey} → ${r.newKey}${r.oldKey === r.newKey ? '（已是新行键）' : ''}`).join('；')}`)
    }
    lines.push(`  groups 值原样保留${plan.groups.groupsCount === null ? '' : `（${plan.groups.groupsCount} 个分组）`}`)
  }
  lines.push(`workspaces.json：${plan.files.workspaces}（不变；不读取、不改写）`)

  lines.push('')
  if (plan.patch.skipped) {
    lines.push('官方 mcp-manager 配置：无旧服务器条目需要迁入，无需读取或改写用户层 patch')
  } else {
    lines.push(`官方 mcp-manager 配置：${describeAction(plan.patch.action)}（${plan.patch.changed ? '将改写' : '不变'}）→ ${plan.patch.targetFile}`)
    const d = plan.patch.discovery
    const pState = d.profileExists ? (d.profileHasManager ? '含 id=mcp-manager 条目' : '无 id=mcp-manager 条目') : '文件不存在'
    const hState = d.homeExists ? (d.homeHasManager ? '含 id=mcp-manager 条目' : '无 id=mcp-manager 条目') : '文件不存在'
    lines.push(`  发现顺序与选择：先 profile 用户层（${d.profileFile}：${pState}），再全局 home 用户层（${d.homeFile}：${hState}）。`)
    lines.push(`  选择理由：${plan.patch.reason}`)
    lines.push(`  目标中已有 servers（不修改）：${plan.patch.existingServerNames.length > 0 ? plan.patch.existingServerNames.join('、') : '无'}`)
    lines.push(`  将写入的官方 servers（${plan.patch.addedServerNames.length} 台）：${plan.patch.addedServerNames.join('、')}`)
    lines.push('  重名冲突：无')
  }

  lines.push('')
  lines.push(`备份目录：${result ? result.backupDir : plan.backup.dir}`)
  lines.push(`  备份内容（保留相对 DSH home 的原始路径）：${plan.backup.relItems.join('、')}`)
  lines.push('  写盘前校验：全部校验与生成在内存完成 → 检查原文件未被并发修改 → 创建备份并逐字节核对 → 写临时文件再 rename → 最后移除已归档的旧 servers.json；任一写入失败则按备份回滚已写文件')
  lines.push(phase === 'dry-run' ? '将改写的目标文件（dry-run 不执行）：' : '已改写的目标文件：')
  for (const w of plan.writes) {
    lines.push(`  - [${w.existed ? '改写' : '新建'}] ${w.path}`)
  }
  for (const a of plan.archives) {
    lines.push(`  - [归档并移除原文件] ${a.path}（备份内相对路径：${a.backupRel}）`)
  }
  lines.push(`  - [不变] ${plan.files.workspaces}（仅随旧配置目录备份，不写盘）`)
  if (phase === 'dry-run') {
    lines.push('  提示：正式执行前建议退出正在运行的 DSH，避免官方 Settings 并发改写 profile 用户层 patch。')
  }

  if (plan.warnings.length > 0) {
    lines.push('')
    lines.push('警告：')
    for (const warning of plan.warnings) lines.push(`  - ${warning}`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

function applyPlan(plan) {
  // 生成后、备份前确认输入没有变化（乐观检查），避免覆盖并发编辑。
  for (const [file, snapshot] of plan.expectedBefore) {
    const current = readOptionalText(file)
    const existed = current !== null
    if (existed !== snapshot.existed || (existed && current !== snapshot.text)) {
      fail(`文件在生成清单后发生变化，已中止（未写盘）：${file}`)
    }
  }

  const backupDir = createBackupDir(plan.home)
  try {
    if (plan.mcpDirExists) {
      const dest = path.join(backupDir, 'config', 'space-pack', 'mcp')
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.cpSync(plan.mcpConfigDir, dest, { recursive: true, force: false, errorOnExist: false, preserveTimestamps: true })
    }
    for (const copy of plan.backup.copies) {
      const dest = path.join(backupDir, copy.rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(copy.src, dest)
      const mode = copy.secret ? 0o600 : (statModeOrNull(copy.src) ?? 0o644)
      try { fs.chmodSync(dest, mode) } catch { /* Windows 上忽略 POSIX 权限 */ }
    }
    // 备份完整性校验：所有已存在的「将改写/归档」目标必须与原始文本逐字节一致。
    for (const [file, snapshot] of plan.expectedBefore) {
      if (!snapshot.existed) continue
      const rel = path.relative(plan.home, file)
      const backupFile = path.join(backupDir, rel)
      let copied
      try {
        copied = fs.readFileSync(backupFile, 'utf8')
      } catch (error) {
        fail(`备份校验失败：备份目录缺少 ${rel}（${fsCode(error)}）；未写任何目标文件。备份目录：${backupDir}`)
      }
      if (copied !== snapshot.text) {
        fail(`备份校验失败：${rel} 的备份内容与原文件不一致；未写任何目标文件。备份目录：${backupDir}`)
      }
    }
  } catch (error) {
    if (error && error.safe) throw error
    fail(`备份失败（${fsCode(error)}）；未写任何目标文件。备份目录：${backupDir}`)
  }

  const written = []
  const archivedRemoved = []
  try {
    for (const write of plan.writes) {
      atomicWrite(write.path, write.content, write.mode)
      written.push(write)
    }
    for (const archive of plan.archives) {
      fs.unlinkSync(archive.path)
      archivedRemoved.push(archive)
    }
  } catch (error) {
    const rollbackFailures = []
    for (const write of [...written].reverse()) {
      try {
        if (write.existed) {
          const backupFile = path.join(backupDir, path.relative(plan.home, write.path))
          const original = fs.readFileSync(backupFile, 'utf8')
          atomicWrite(write.path, original, write.mode)
        } else {
          try { fs.unlinkSync(write.path) } catch (inner) { if (!inner || inner.code !== 'ENOENT') throw inner }
        }
      } catch {
        rollbackFailures.push(write.path)
      }
    }
    for (const archive of [...archivedRemoved].reverse()) {
      try {
        atomicWrite(archive.path, archive.originalText, archive.mode)
      } catch {
        rollbackFailures.push(archive.path)
      }
    }
    let message = `写入失败（${fsCode(error)}），已尝试回滚。备份目录：${backupDir}`
    if (rollbackFailures.length > 0) message += `。回滚失败的文件：${rollbackFailures.join('、')}，请从备份目录手动恢复。`
    else message += '。目标文件已还原。'
    fail(message)
  }
  return { backupDir, writtenPaths: plan.writes.map((w) => w.path), archivedPaths: plan.archives.map((a) => a.path) }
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
  const result = applyPlan(plan)
  printManifest(plan, 'apply', result)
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
