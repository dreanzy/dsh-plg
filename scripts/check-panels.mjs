/**
 * 面板的结构护栏。
 *
 * 这里不测渲染（仓库没有 DOM 测试环境），只留两件跨包、且用字符串最便宜的事：
 * 1. 每个 client 能被宿主的模块加载器解析，工厂返回带 `apply` 的对象；
 * 2. 已废弃的结构与旧命令契约没有回潮（mustNot）。
 *
 * 能符号化的结构断言与行为用例已搬到各包的 test/client.test.js：它们通过 factory 的
 * `__internals` 出口断言，改名或删结构会让用例直接失败，不必等这里数不到字符串。
 * `apply` 抛错的红线冒烟也在那里——四域各跑一次，而不是只跑一个。
 */
import { readFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { buildOne } from './build-client.mjs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('..', import.meta.url))
const packagesDir = join(root, 'packages')
/** 面板共享层：纪律检查的一半对象（另一半是各包的 panel.js）。 */
const sharedBase = join(root, 'scripts', 'client-shared', 'panel-base.js')
const sharedProtocol = join(root, 'scripts', 'client-shared', 'panel-protocol.js')

const fakeReact = {
  createElement: () => null,
  useCallback: (fn) => fn,
  useEffect: () => undefined,
  useMemo: (fn) => (typeof fn === 'function' ? fn() : undefined),
  useState: (initial) => [initial, () => undefined],
  useRef: (initial) => ({ current: initial }),
  useSyncExternalStore: (_subscribe, read) => read(),
}

/**
 * 每个面板的结构断言，按域索引。count 表示出现次数，未写表示「至少一次」。
 *
 * 只留无法用符号表达的那几条：它们是渲染表达式里的判据，字符串计数是验证它们仍在的
 * 最低成本方式。可符号化的结构（TABS、各页面组件、待保存队列）已搬进各包的
 * test/client.test.js，由 factory 的 __internals 出口断言——改名或删结构会让用例
 * 直接失败，而不是等这里数不到字符串。
 */
const RULES = {
  skill: {
    must: { 'pack.id !== DEFAULT_PACK_ID': 1, 'dryRun': 1 },
    // 侧栏入口与单机开关已废弃：一旦回潮，就是又有人把面板挂回侧栏。
    // 求值链已收进服务端：客户端再写一遍 rankOf / diffOf / itemValue / groupValue
    // 就是把链复制回来，显示态会与服务端静默漂移。
    mustNot: [
      'sidebar.panellist',
      'showSidebarEntry',
      'function rankOf(',
      'function diffOf(',
      'function itemValue(',
      'function groupValue(',
    ],
  },
  plugin: {
    must: { 'pack.id !== DEFAULT_PACK_ID': 1, 'dryRun': 1 },
    mustNot: [
      'sidebar.panellist',
      'showSidebarEntry',
      'function rankOf(',
      'function diffOf(',
      'function itemValue(',
      'function groupValue(',
      'function rowOpen(',
    ],
  },
  mcp: {
    must: { 'diagText': 2, 'pack.id !== DEFAULT_PACK_ID': 1, 'dryRun': 1 },
    // diag 的渲染表达式不再就地序列化：回潮就是把预计算改回每次渲染重做。
    // 求值链已收进服务端，理由同 skill。
    mustNot: [
      'sidebar.panellist',
      'showSidebarEntry',
      '}, JSON.stringify(diag',
      'function rankOf(',
      'function diffOf(',
      'function groupValueOf(',
    ],
  },
  model: {
    must: { '!pack.isDefault': 1, 'labelView': 2, 'dryRun': 1 },
    // 后三条是旧命令契约；localStorage 同理——配置已经搬到服务端。
    mustNot: ['sidebar.panellist', 'showSidebarEntry', 'putScheme', 'deleteScheme', 'bindWorkspace', 'localStorage'],
  },
}

/**
 * 剥掉块注释与行注释。
 *
 * 计数与判据都只该看代码：`dryRun` 这类词在注释里出现 3-6 次，把代码里的用法删掉
 * 计数仍然达标；反过来，注释里解释「为什么不用 X」也会让禁用判据误报。
 */
/**
 * 目录名 → 域名。
 *
 * Space Pack 的产物按 `client/domains/<域>/` 分目录，走的一直是域名；单域包
 * （合并前的形态，或将来某个独立的单域插件）走 `dsh-<域>-pack`。两种都认，
 * 认不出时返回 null，调用方按「没有规则」处理。
 */
function domainOf(dirName) {
  if (RULES[dirName] !== undefined) return dirName
  const match = /^dsh-(model|skill|mcp|plugin)-pack$/u.exec(dirName)
  return match?.[1] ?? null
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')
}

/**
 * 界面基调红线里能用字符串表达的那几条（见 docs/ui-baseline.md）。
 *
 * 只收「当前已满足、且回潮会静默坏掉」的：不测渲染，测的是「这条纪律还在不在」。
 * 真正的样式正确性要真渲染才看得见，这里挡的是回潮。
 */
const BASELINE = [
  {
    // 红线 12：宿主的设置弹层把 Esc 当「关闭面板」。不拦的话，改名改到一半按 Esc
    // 以为在反悔，结果整个面板连带未保存的改动一起没了。
    name: '每个 onKeyDown 都拦 Esc',
    check(source) {
      const handlers = source.match(/onKeyDown:s*(event)s*=>s*{/g) ?? []
      const stopEscape = (source.match(/stopEscape(event)/g) ?? []).length
      const inline = (source.match(/event.key === 'Escape'/g) ?? []).length
      // 每个内联 handler 要么自己判 Escape，要么调 stopEscape；两者加起来要够。
      return handlers.length === 0 || stopEscape + inline >= handlers.length
    },
    detail: '有 onKeyDown 没拦 Esc：宿主的设置弹层会把它当「关闭面板」',
  },
  {
    // 红线 13：设置页在 settings.section，chip 弹层在 shell.overlay，是两棵没有父子
    // 关系的 DOM。样式表只在一处渲染，另一处的按钮就只剩内联尺寸。
    name: '样式表在两个挂载点各注入一次',
    check(source) {
      return (source.match(/CHIP_CSS/g) ?? []).length >= 2 && (source.match(/PANEL_CSS/g) ?? []).length >= 2
    },
    detail: 'CHIP_CSS / PANEL_CSS 只被引用一次：另一个挂载点的按钮会落回浏览器默认样式',
  },
  {
    // 红线 14：行同时有「当前」「待保存」和 hover 三种底色，内联写其中一种就把
    // :hover 压死。统一用 data-state 让 CSS 决定叠加顺序。
    name: '可点行的状态底色走 data-state',
    check(source) {
      return (source.match(/data-state/g) ?? []).length >= 2
    },
    detail: '没有 data-state：行状态底色只能内联，会把 :hover 压死',
  },
  {
    // 红线 2：--dsw-alias-state-idle-primary 在暗色主题下解析成接近白色，与白色圆点
    // 叠成一条纯白胶囊，开与关完全看不出。开关必须用反色。
    name: '开关不用 state-idle-primary',
    check(source) {
      // 注释里提到它是允许的——`T` 的注释正是在解释「为什么不用它」。
      // 只查代码：剥掉块注释与行注释再判。
      return !stripComments(source).includes('--dsw-alias-state-idle-primary')
    },
    detail: '开关用了 --dsw-alias-state-idle-primary：暗色主题下会变成一条白条',
  },
  {
    // 分包页编辑的是**用户选中的**那张 pack，服务端行上的 itemWorkspace / landing /
    // groupWorkspace 算的是**工作区绑定的**那张。两者不是一回事：全局视图里
    // policy.pack 恒为 null，拿它渲染会让每张 pack 都显示成同一份值——默认 pack 里
    // 显式关掉的项显示成「开」，其余 pack 全显示成「跟随」。
    name: '分包页不读工作区求值字段',
    check(source) {
      return !/\brow\.(itemWorkspace|landing|groupWorkspace|groupGlobal)\b/u.test(stripComments(source))
    },
    detail: '分包页读了 row.itemWorkspace / row.landing：那是工作区绑定的 pack，不是用户选中的那张',
  },
  {
    // 2026-11-18 真出过：残留键组件在三个包里都写了 `style: S.action`，但只有
    // plugin-pack 有这个样式键。另外两包拿到 `undefined`，按钮落回浏览器默认样式
    // ——用户看到的是「一条黑框」，而 `node --check`、单测、check-panels 全绿。
    //
    // 判据：源码里引用的每个 `S.<键>` 都必须在同一个文件的 `S = {` 里定义过。
    // 只查 S 不查 T：T 是颜色常量，漏了会直接报 undefined 而不是静默降级。
    name: '引用的 S 样式键都有定义',
    check(source) {
      const code = stripComments(source)
      // 样式表可能分两段：共享层的 `const S = {`，与本包 prelude 里的
      // `const S_EXTRA = () => ({`。两段的键都算已定义（见 ADR-0017）。
      const defined = new Set()
      for (const start of [code.indexOf('const S = {'), code.indexOf('const S_EXTRA = () => ({')]) {
        if (start < 0) continue
        // 从起点起找到配对的 `}`：按花括号深度扫，跳过字符串。
        let depth = 0
        let end = -1
        let quote = null
        for (let index = start; index < code.length; index += 1) {
          const char = code[index]
          if (quote !== null) {
            if (char === '\\') { index += 1; continue }
            if (char === quote) quote = null
            continue
          }
          if (char === '"' || char === "'" || char === '`') { quote = char; continue }
          if (char === '{') depth += 1
          else if (char === '}') {
            depth -= 1
            if (depth === 0) { end = index; break }
          }
        }
        if (end < 0) continue
        // 定义：行首缩进后的 `键:` 或 `键(`（函数式样式）。
        for (const match of code.slice(start, end).matchAll(/^\s{4,}([A-Za-z_][A-Za-z0-9_]*)\s*[:(]/gmu)) defined.add(match[1])
      }
      if (defined.size === 0) return true
      // 引用：`S.键`，排除 `S.键(` 之外的属性链（`S.a.b` 只取 a）。
      for (const match of code.matchAll(/\bS\.([A-Za-z_][A-Za-z0-9_]*)/gu)) {
        if (!defined.has(match[1])) return false
      }
      return true
    },
    detail: '引用了未定义的 S 样式键：该处 style 会拿到 undefined，控件落回浏览器默认样式',
  },
  {
    // 分包页的档位要判「选中的是不是 default pack」，不是「选中的是不是 null」。
    // default pack 在数据里是真实对象，永远不为 null——写成 sortPack === null 会让
    // isDefault 恒假，default 里没记录的项被算成「跟随」而不是「开」，于是「关」
    // 排到了「开」前面。
    name: '分包页档位判 isDefault 而不是 null',
    check(source) {
      // 逐行判：`packRankOf(packItemOf(...), sortPack === null, ...)` 里第一个参数自带
      // 括号，用 `[^)]*` 会在那里停住，判据形同虚设。
      for (const line of stripComments(source).split('\n')) {
        if (line.includes('packRankOf(') && line.includes('=== null')) return false
      }
      return true
    },
    detail: 'packRankOf 的 isDefault 参数写成了 `xxx === null`：default pack 是真实对象，恒不为 null',
  },
]

function loadFactory(path) {
  const captured = []
  // `process.platform` 必须给：沙箱里没有它时 `isWindows()` 恒为 false，而
  // `normalizeCwd` 在 Windows 下要转小写——那条分支在检查里永远走不到。
  // 与各包 `test/client.test.js` 的 `loadClient` 保持同一份沙箱形状。
  const sandbox = {
    window: { __ModuleLoader__: { load: (entry) => captured.push(entry) } },
    console,
    setTimeout,
    clearTimeout,
    process: { platform: 'win32' },
  }
  vm.runInNewContext(readFileSync(path, 'utf8'), sandbox, { filename: path })
  if (captured.length !== 1) throw new Error('模块没有通过 __ModuleLoader__.load 注册一次')
  const entry = captured[0]
  if (typeof entry.id !== 'string' || entry.id === '') throw new Error('模块缺少 id')
  if (typeof entry.factory !== 'function') throw new Error('模块缺少 factory')
  const mod = entry.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error('工厂请求了未提供的模块：' + String(name))
  })
  if (typeof mod !== 'object' || mod === null) throw new Error('factory 没有返回对象')
  if (typeof mod.apply !== 'function') throw new Error('factory 的返回值缺少 apply')
  return { entry, mod }
}

let failures = 0
let checked = 0

let dirs
try {
  dirs = await readdir(packagesDir, { withFileTypes: true })
} catch {
  console.log('panels: 没有 packages 目录，跳过')
  process.exit(0)
}

/**
 * 一个面板的检查。
 *
 * 加载与纪律查的不是同一份文件：宿主真正吞下的是产物 `client.js`，而纪律是写代码时的
 * 约束，应查人写的 `panel-core.js` 与 `panel.js`（见 ADR-0017）。混在一起查，共享层
 * 会被每个包的计数各算一遍。
 */
for (const dir of dirs) {
  if (!dir.isDirectory()) continue
  const clientDir = join(packagesDir, dir.name, 'client')
  let files
  try {
    files = await readdir(clientDir)
  } catch {
    continue
  }
  if (!files.includes('client.js')) continue

  const label = dir.name + '/client'
  // 客户端产物存在 ≠ 会被加载：web boot 只认 manifest 里的 `dsh.client`。
  // 少了它，插件装得好好的、服务端路由全通，设置页与 chip 却一个都不出现——
  // 而且没有任何一层会报错。2026-12-03 就是这么漏的：合并包 B1 阶段刻意不写
  // `dsh.client`（当时产物还不存在），B2 生成产物后忘了补回。
  {
    const manifest = JSON.parse(readFileSync(join(packagesDir, dir.name, 'package.json'), 'utf8'))
    const client = manifest?.dsh?.client
    const ok = client !== undefined && client.platform === 'web' && Array.isArray(client.inject) && client.inject.length > 0
    if (!ok) {
      failures += 1
      console.error(label + ': manifest 缺 dsh.client（platform=web + inject）—— web boot 不会加载这个客户端，设置页与 chip 都不出现')
    }
  }
  // Space Pack 形态：一个产物里四份业务面。纪律按域分别查——共享层会被每份各算一遍，
  // 混在一起查则 S 键集合会取到第一个域的 S_EXTRA，另外三个域的键全被判成未定义。
  const domainDirs = await readdir(join(clientDir, 'domains')).catch(() => null)
  if (domainDirs !== null) {
    checked += 1
    try {
      loadFactory(join(clientDir, 'client.js'))
    } catch (error) {
      failures += 1
      console.error(label + '/client.js: 无法作为宿主模块加载 —— ' + String(error && error.message ? error.message : error))
      continue
    }
    for (const domain of domainDirs.sort()) {
      const domainDir = join(clientDir, 'domains', domain)
      let protocolPath = join(domainDir, 'protocol.js')
      try {
        readFileSync(protocolPath, 'utf8')
      } catch {
        protocolPath = sharedProtocol
      }
      const source = [
        readFileSync(join(domainDir, 'prelude.js'), 'utf8'),
        readFileSync(sharedBase, 'utf8'),
        readFileSync(protocolPath, 'utf8'),
        readFileSync(join(domainDir, 'panel.js'), 'utf8'),
      ].join('\n')
      const domainLabel = label + '/' + domain
      for (const rule of BASELINE) {
        if (rule.check(source)) continue
        failures += 1
        console.error(domainLabel + ': ' + rule.name + ' —— ' + rule.detail)
      }
      const rules = RULES[domain]
      if (rules === undefined) continue
      const code = stripComments(source)
      for (const [needle, count] of Object.entries(rules.must ?? {})) {
        const actual = code.split(needle).length - 1
        if (actual < count) {
          failures += 1
          console.error(domainLabel + ': 缺少 `' + needle + '`（期望至少 ' + count + ' 处，实际 ' + actual + '）')
        }
      }
      for (const needle of rules.mustNot ?? []) {
        if (source.includes(needle)) {
          failures += 1
          console.error(domainLabel + ': 不应再出现 `' + needle + '`（派生已被预计算取代）')
        }
      }
    }
    continue
  }
  checked += 1
  try {
    loadFactory(join(clientDir, 'client.js'))
  } catch (error) {
    failures += 1
    console.error(label + '/client.js: 无法作为宿主模块加载 —— ' + String(error && error.message ? error.message : error))
    continue
  }

  // 纪律查源码。未迁移到共享层的包还没有 panel.js，回退到产物本身。
  // 四段源码一起查：prelude 里有 S_EXTRA / T_EXTRA，协议层可能被本包覆盖。
  let source
  try {
    let protocolPath = join(clientDir, 'protocol.js')
    try {
      readFileSync(protocolPath, 'utf8')
    } catch {
      protocolPath = sharedProtocol
    }
    source = [
      readFileSync(join(clientDir, 'prelude.js'), 'utf8'),
      readFileSync(sharedBase, 'utf8'),
      readFileSync(protocolPath, 'utf8'),
      readFileSync(join(clientDir, 'panel.js'), 'utf8'),
    ].join('\n')
  } catch {
    source = readFileSync(join(clientDir, 'client.js'), 'utf8')
  }
  // 计数前先剥注释：`dryRun` 这类词在注释里出现 3-6 次，把代码里的用法删掉
  // 计数仍然达标，断言形同虚设。
  const code = stripComments(source)
  // 界面基调红线：与结构断言共用同一次遍历（见 docs/ui-baseline.md）。
  for (const rule of BASELINE) {
    if (rule.check(source)) continue
    failures += 1
    console.error(label + ': ' + rule.name + ' —— ' + rule.detail)
  }
  const rules = RULES[domainOf(dir.name)]
  if (rules === undefined) continue
  for (const [needle, count] of Object.entries(rules.must ?? {})) {
    const actual = code.split(needle).length - 1
    if (actual < count) {
      failures += 1
      console.error(label + ': 缺少 `' + needle + '`（期望至少 ' + count + ' 处，实际 ' + actual + '）')
    }
  }
  for (const needle of rules.mustNot ?? []) {
    if (source.includes(needle)) {
      failures += 1
      console.error(label + ': 不应再出现 `' + needle + '`（派生已被预计算取代）')
    }
  }
}

// 产物必须与源码一致：改了 panel.js 却忘了构建，测试与面板都会跑旧代码。
// 源码安装看不到 scripts/，构建只能在开发期做（见 ADR-0017），所以这条检查是唯一的守卫。
for (const dir of dirs) {
  if (!dir.isDirectory()) continue
  const clientDir = join(packagesDir, dir.name, 'client')
  const hasDomains = (await readdir(join(clientDir, 'domains')).catch(() => null)) !== null
  if (!hasDomains) {
    try {
      await readFile(join(clientDir, 'panel.js'), 'utf8')
    } catch {
      continue
    }
  }
  const expected = (await buildOne(dir.name, { write: false })).out
  const onDisk = await readFile(join(clientDir, 'client.js'), 'utf8')
  if (expected !== onDisk) {
    failures += 1
    console.error(dir.name + '/client/client.js: 与源码不一致 —— 跑 node scripts/build-client.mjs')
  }
}

if (checked === 0) {
  console.error('panels: 没有加载到任何面板文件——目录改名或权限问题会让这条检查静默失效')
  process.exit(1)
}

if (failures > 0) {
  console.error('')
  console.error('面板结构检查失败 ' + failures + ' 处')
  process.exit(1)
}
console.log('panels: ok（加载 ' + checked + ' 个面板文件，派生断言全部满足）')