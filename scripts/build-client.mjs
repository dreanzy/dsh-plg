#!/usr/bin/env node
/**
 * 把面板共享层与各域业务面拼成一份 `client.js`。
 *
 * 两种包形态：
 * - 单域包（历史形态）：`client/prelude.js` + 共享层 + 协议层 + `client/panel.js`。
 * - Space Pack：`client/shell.js` + `client/domains/<域>/`，每个域各自一段 IIFE。
 *
 * 为什么是文本拼接而不是打包器：宿主用 `require('react')` 提供 React，产物必须是能被
 * `window.__ModuleLoader__.load` 原样吞下的单文件（见 ADR-0017）。
 *
 * 占位符：
 * - `__PREFIX__` → CSS 类名前缀。单域包取包目录名；Space Pack 取 `<包目录>-<域名>`，
 *   四份共享层因此各有自己的类名，不会互相覆盖。
 * - `__PACK__`   → API 路径段。单域包取包名去 `dsh-`；Space Pack 按域取 `<域名>-pack`。
 *
 * 用法：
 *   node scripts/build-client.mjs                 构建所有含客户端业务面的包
 *   node scripts/build-client.mjs dsh-space-pack  只构建一个
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SHARED_BASE = join(ROOT, 'scripts', 'client-shared', 'panel-base.js')
const SHARED_PROTOCOL = join(ROOT, 'scripts', 'client-shared', 'panel-protocol.js')

/** 约定被破坏时立刻失败：宁可不出产物，也不出一个加载即崩的 client.js。 */
function assert(condition, message) {
  if (!condition) throw new Error('build-client: ' + message)
}

const normalize = (text) => text.replaceAll('\r\n', '\n')

/** 读目录，不存在时返回空数组。 */
async function dirsOf(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  } catch {
    return []
  }
}

/** 单域包的历史拼法。 */
async function buildLegacy(pkgDir, manifest, options) {
  const pkgRoot = join(ROOT, 'packages', pkgDir)
  const base = await readFile(SHARED_BASE, 'utf8')
  const prelude = await readFile(join(pkgRoot, 'client', 'prelude.js'), 'utf8')
  let protocol
  try {
    protocol = await readFile(join(pkgRoot, 'client', 'protocol.js'), 'utf8')
  } catch {
    protocol = await readFile(SHARED_PROTOCOL, 'utf8')
  }
  const panel = await readFile(join(pkgRoot, 'client', 'panel.js'), 'utf8')

  const short = pkgDir.replace(/^dsh-/u, '')
  const fill = (text) => normalize(text).replaceAll('__PREFIX__', pkgDir).replaceAll('__PACK__', short)
  const out = [
    '/**',
    ' * 由 scripts/build-client.mjs 生成，不要手改。',
    ' * 源码：packages/' + pkgDir + '/client/prelude.js + scripts/client-shared/panel-base.js',
    ' *      + 协议层 + packages/' + pkgDir + '/client/panel.js',
    ' */',
    'window.__ModuleLoader__.load({',
    "  id: '" + manifest.name + "',",
    '  factory(require) {',
    fill(prelude),
    '',
    fill(base),
    '',
    fill(protocol),
    '',
    normalize(panel),
    '  },',
    '})',
    '',
  ].join('\n')
  return finish(pkgDir, pkgRoot, out, options)
}

/** Space Pack：共享层拼进每个域的 IIFE，外壳收集四个入口。 */
async function buildSpace(pkgDir, manifest, ids, options) {
  const pkgRoot = join(ROOT, 'packages', pkgDir)
  const domainsDir = join(pkgRoot, 'client', 'domains')
  const base = await readFile(SHARED_BASE, 'utf8')
  const sharedProtocol = await readFile(SHARED_PROTOCOL, 'utf8')
  const shell = await readFile(join(pkgRoot, 'client', 'shell.js'), 'utf8')

  const blocks = []
  for (const id of ids) {
    const dir = join(domainsDir, id)
    const prelude = await readFile(join(dir, 'prelude.js'), 'utf8')
    let protocol
    try {
      protocol = await readFile(join(dir, 'protocol.js'), 'utf8')
    } catch {
      protocol = sharedProtocol
    }
    const panel = await readFile(join(dir, 'panel.js'), 'utf8')
    assert(!/^\s*import\s/mu.test(panel), id + '/panel.js 不能含 import')
    assert(!/^\s*export\s/mu.test(panel), id + '/panel.js 不能含 export')
    // 每域一份前缀：四份共享层同时存在时，CSS 类名不能互相覆盖。
    const fill = (text) =>
      normalize(text).replaceAll('__PREFIX__', pkgDir + '-' + id).replaceAll('__PACK__', id + '-pack')
    blocks.push(
      '    const __D_' + id + ' = (() => {',
      fill(prelude),
      '',
      fill(base),
      '',
      fill(protocol),
      '',
      fill(panel),
      '    })()',
      '',
    )
  }

  const out = [
    '/**',
    ' * 由 scripts/build-client.mjs 生成，不要手改。',
    ' * 源码：packages/' + pkgDir + '/client/shell.js + client/domains/<domain>/',
    ' *      （每域：prelude + scripts/client-shared/panel-base + 协议层 + panel）',
    ' */',
    'window.__ModuleLoader__.load({',
    "  id: '" + manifest.name + "',",
    '  factory(require) {',
    ...blocks,
    normalize(shell),
    '  },',
    '})',
    '',
  ].join('\n')

  assert(out.includes('window.__ModuleLoader__.load('), '产物缺少加载器外壳')
  assert(out.includes('const __D_'), '产物缺少域段')
  return finish(pkgDir, pkgRoot, out, options)
}

/** 三条硬断言 + 落盘。 */
async function finish(pkgDir, pkgRoot, out, options) {
  assert(!out.includes('__PREFIX__'), '占位符 __PREFIX__ 没有被替换')
  assert(!out.includes('__PACK__'), '占位符 __PACK__ 没有被替换')
  if (options.write !== false) {
    await mkdir(join(pkgRoot, 'client'), { recursive: true })
    await writeFile(join(pkgRoot, 'client', 'client.js'), out, 'utf8')
  }
  return { pkgDir, out, lines: out.split('\n').length }
}

/**
 * 生成一个包的产物。
 *
 * `write: false` 只算出文本不落盘——`check-panels` 用它验证「磁盘上的产物与源码一致」。
 */
export async function buildOne(pkgDir, options = {}) {
  const pkgRoot = join(ROOT, 'packages', pkgDir)
  const manifest = JSON.parse(await readFile(join(pkgRoot, 'package.json'), 'utf8'))
  const ids = await dirsOf(join(pkgRoot, 'client', 'domains'))
  if (ids.length > 0) return buildSpace(pkgDir, manifest, ids, options)
  return buildLegacy(pkgDir, manifest, options)
}

/** 被 import 时只导出能力，不执行构建。 */
const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))

const args = invokedDirectly ? process.argv.slice(2) : []
const candidates = args.length > 0
  ? args
  : (await readdir(join(ROOT, 'packages'), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)

let built = 0
if (!invokedDirectly) {
  // 被 import：到此为止。
} else
for (const dir of candidates) {
  const hasDomains = (await dirsOf(join(ROOT, 'packages', dir, 'client', 'domains'))).length > 0
  const hasPanel = await readFile(join(ROOT, 'packages', dir, 'client', 'panel.js'), 'utf8').then(() => true).catch(() => false)
  if (!hasDomains && !hasPanel) continue
  const result = await buildOne(dir)
  console.log('client: ' + result.pkgDir + ' → ' + String(result.lines) + ' 行')
  built += 1
}

if (invokedDirectly && built === 0) {
  console.error('build-client: 没有找到任何客户端业务面')
  process.exit(1)
}
