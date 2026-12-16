#!/usr/bin/env node
/**
 * 变异测试：把已知的 bug 重新注入代码，看测试能不能抓住。
 *
 * 为什么要有它：「测试全绿」只说明没测到的地方没报错，不说明已知的错误会被抓住。
 * 2026-11-17 那轮分包页 bug（开关全显示成开、排序错、新建的包丢失）全是用户发现的，
 * 测试一条都没红——补完测试之后，用这个脚本量了一遍才敢说「下次能抓住」。
 *
 * 用法：
 *   node scripts/mutation.mjs              跑全部
 *   node scripts/mutation.mjs client       只跑客户端那组（实测 4 秒）
 *   node scripts/mutation.mjs server       只跑服务端那组（实测 145 秒）
 *   node scripts/mutation.mjs server --no-e2e
 *                                          服务端不含 e2e（实测 117 秒，可当日常检查）
 *
 * space-pack 的变异只跑「本域 + core」两段：原来每条都跑 8 段，一轮要起 136 个测试
 * 进程，40 分钟还没完。e2e 层只对 `requiresE2e` 的变异跑——它要起隔离 profile 与 web
 * 服务，四分钟起，每条都陪跑就是两小时；真要补 e2e 时给那条变异标上即可。`--no-e2e`
 * 时那条变异记成跳过并明确打印，静默跳过会让「全抓」变成一个假结论。
 *
 * 每层有 180 秒硬超时；超时记 error，不算「抓住」——卡住的一层与真的抓到，结论相反。
 *
 * 每个变异：改文件 → 跑指定层 → 恢复。**恢复在 finally 里**，中途失败也不会留下
 * 改坏的文件。服务端变异要先 `tsc`，因为 e2e 与单测跑的是 `lib/` 产物。
 *
 * 判据：每个变异至少被一层抓住。全被抓 = 退出 0；有漏网 = 退出 1 并列出是哪几个。
 *
 * 变异可以标 `expect: 'missed'`：它注入的改动**本就不该被抓住**。对照组有两个方向——
 * 改注释里的一个词（被抓住说明规则在误报）、改一行没有覆盖的代码（被抓住说明认知错了）。
 * 缺了这两条，「全抓」无法区分「测试真的守住了」与「判定逻辑写反了仍然全绿」。
 */

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TSC = 'node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/bin/tsc'

/** 每层的硬超时。超时不能当「抓住」——那会把卡住的一层变成假绿。 */
const LAYER_TIMEOUT_MS = 180_000
/** 超时专用码：与 0、与普通失败都不同，`runGroup` 据此记 error。 */
const TIMEOUT = -1

/**
 * 跑一条命令，返回退出码；超时返回 {@link TIMEOUT}。
 *
 * `stdio: 'ignore'`：沙箱禁止程序打开命名管道，`pipe` 会直接 EPERM
 * （见 AGENTS.md「沙箱限制与绕开」）。这里只需要退出码，不需要输出。
 */
function run(command, args, cwd, timeoutMs = LAYER_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: 'ignore', shell: process.platform === 'win32' })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    const settle = (code) => {
      clearTimeout(timer)
      resolve(timedOut ? TIMEOUT : (code ?? 1))
    }
    child.on('error', () => settle(1))
    child.on('close', (code) => settle(code))
  })
}

/**
 * 一个变异。
 *
 * 两种定位方式：
 * - `from` / `to`：字面量替换，适合单行、无转义的片段；
 * - `lines` + `repl`：按行号替换（1-based，含两端），适合多行片段。
 *
 * 多行片段一律用行号：`from` 里要写 `\n` 与嵌套引号，JS 字符串转义与源码转义
 * 叠在一起，锚点几乎必然失配（踩过：三个变异全部「锚点未命中」）。
 */
const CLIENT_LAYERS = [
  { name: 'check-panels', run: () => run('node', ['scripts/check-panels.mjs'], ROOT) },
  {
    name: '渲染测试',
    run: () => run('node', ['--test', '--test-isolation=none', 'test/domains/skill/pack-page.test.js'], join(ROOT, 'packages/dsh-space-pack')),
  },
]

/**
 * Space Pack 的测试必须按域分段跑。
 *
 * 四个域合进一个包里之后，同一进程的 `DSH_HOME` 会被前一个域的用例改掉，
 * 后一个域里「无参路径落在 DSH_HOME 下」的断言就会对着别人的临时目录判——单进程跑
 * 整目录会得到假红或假绿（见 ADR-0023「后果」）。分段跑与包自己的 test 脚本一致。
 */
const SPACE_SEGMENTS = [
  'test/settings.test.js',
  'test/gate.test.js',
  'test/summary.test.js',
  'test/core/',
  'test/domains/model/',
  'test/domains/skill/',
  'test/domains/mcp/',
  'test/domains/plugin/',
]

/**
 * 一条变异该跑哪几段。
 *
 * 原来每条变异都跑全部 8 段，一轮 17 条变异就要起 136 个测试进程外加 34 次 tsc，
 * 实测 40 分钟还没跑完。改哪个域只需要那个域的段，再补 `test/core/`——求值链的
 * 公共语义在 core，域测试会间接依赖它。对不上号的（新增的源文件、非 space-pack
 * 的包）退回全跑：多跑只是慢，少跑会让「没抓住」变成假结论。
 */
function segmentsFor(mutation) {
  const file = mutation.file
  const domain = /^packages\/dsh-space-pack\/src\/domains\/([^/]+)\//u.exec(file)
  if (domain !== null) return ['test/domains/' + domain[1] + '/', 'test/core/']
  if (file.startsWith('packages/dsh-space-pack/src/core/')) return ['test/core/']
  const stem = /^packages\/dsh-space-pack\/src\/(.+)\.ts$/u.exec(file)
  if (stem !== null) {
    const guess = 'test/' + stem[1] + '.test.js'
    if (SPACE_SEGMENTS.includes(guess)) return [guess, 'test/core/']
  }
  return SPACE_SEGMENTS
}

const SERVER_LAYERS = [
  {
    name: '单测',
    run: async (pkg, mutation) => {
      if (pkg !== 'dsh-space-pack') {
        return run('node', ['--test', '--test-isolation=none', 'test/'], join(ROOT, 'packages', pkg))
      }
      for (const segment of segmentsFor(mutation)) {
        // mcp 段带真实子进程 fixture（echo-server / http-server）：变异态下偶尔有用例
        // 等不到 close 事件，没有用例级超时就会一直挂到这一层的 180 秒。20 秒把它变成
        // 一条点名的失败，整轮不再被单条拖住。
        const extra = segment === 'test/domains/mcp/' ? ['--test-timeout=20000'] : []
        const code = await run(
          'node',
          ['--test', '--test-isolation=none', ...extra, segment],
          join(ROOT, 'packages', pkg),
        )
        if (code !== 0) return code
      }
      return 0
    },
  },
  { name: 'e2e', run: () => run('node', ['scripts/e2e.mjs'], ROOT) },
]

/**
 * 客户端变异：分包页的开关取值、排序、新建选中。
 *
 * 这几条全是 2026-11-17 那轮真出过的 bug，不是编出来的。
 */
const CLIENT = [
  {
    name: '分包页读工作区字段（row.itemWorkspace）',
    file: 'packages/dsh-space-pack/client/domains/skill/panel.js',
    from: '                const value = packItemOf(pack, row.name)',
    to: '                const value = row.itemWorkspace',
  },
  {
    name: '分包页 isDefault 判 sortPack === null',
    file: 'packages/dsh-space-pack/client/domains/skill/panel.js',
    from: 'packRankOf(packItemOf(sortPack, row.name), isDefault, landingOf(sortPack, sortDefault, row.name, gid))',
    to: 'packRankOf(packItemOf(sortPack, row.name), sortPack === null, landingOf(sortPack, sortDefault, row.name, gid))',
  },
  {
    name: '新建 pack 后不自动选中',
    file: 'packages/dsh-space-pack/client/domains/skill/panel.js',
    from: 'wanted.current = new Set(packs.map((entry) => entry.id))',
    to: 'wanted.current = new Set()',
  },
  {
    name: '排序档位顺序对调（follow-on / follow-off）',
    file: 'scripts/client-shared/panel-base.js',
    from: "  'follow-on': 2,\n  'follow-off': 3,",
    to: "  'follow-on': 3,\n  'follow-off': 2,",
  },
  {
    name: '三态按钮把「关」传成 null',
    file: 'scripts/client-shared/panel-base.js',
    from: "option.value === 'on' ? true : option.value === 'off' ? false : null",
    to: "option.value === 'on' ? true : null",
  },
  {
    name: '待保存期间不冻结 pack 序',
    file: 'scripts/client-shared/panel-protocol.js',
    from: 'if (!frozen) return packs',
    to: 'return packs',
  },
  {
    // 对照：只改注释里的一个词。只跑渲染测试——check-panels 现在会因产物未重建而红，
    // 那条红是「产物与源码不一致」，不是「改动被抓」，混在一起就判不出来了。
    name: '对照：只改注释里的一个词',
    expect: 'missed',
    only: ['渲染测试'],
    file: 'packages/dsh-space-pack/client/domains/skill/panel.js',
    from: '本包的面板业务面',
    to: '本包的面板业务面（对照）',
  },
]

/** 服务端变异：求值链与显示态。 */
const SERVER = [
  {
    // 域开关读了但没用：所有域永远"开着"。关闭域就成了纯装饰。
    name: '域开关被忽略（gate 恒开）',
    file: 'packages/dsh-space-pack/src/gate.ts',
    from: '      return current.settings.domains[id]',
    to: '      return true',
  },
  {
    // 全局面板也走工作区链：开关值变成「被这个工作区覆盖成什么」，
    // 而全局面板的开关列本该显示默认值。
    name: 'global 视图也从工作区链起跳',
    file: 'packages/dsh-space-pack/src/domains/plugin/effective.ts',
    from: "      scope === 'workspace' && policy.pack !== null",
    to: '      policy.pack !== null',
  },
  {
    // 悬空绑定被当成有效 pack：packs['toString'] 拿到原型链上的函数。
    //
    // 四个域共用 core 的 `resolveBound` 一条判定（原先 skill/plugin/mcp 各一份、
    // model 那份漏了 hasOwn），所以这里一条变异覆盖四域；抓住它的是
    // test/core/policy.test.js 的 resolveBound 用例。
    name: '绑定解析退回下标取值（四域共用一条判定）',
    file: 'packages/dsh-space-pack/src/core/policy.ts',
    from: '  if (!Object.hasOwn(packs, binding)) return { id: defaultId, pack: null }',
    to: '  if (packs[binding] === undefined) return { id: defaultId, pack: null }',
  },
  {
    // 失效后在飞的刷新把旧值写回：保存策略后永久不生效，直到文件字节数或 mtime 变化。
    //
    // 记账收进 core 之后一条覆盖两域（技能、MCP）；原先那两条只有 file 不同，
    // 「一处语义、两处实现」的实测结果。
    name: '快照失效后仍回填旧值（两域共用一条记账）',
    file: 'packages/dsh-space-pack/src/core/snapshot-cache.ts',
    from: '    if ((epochs.get(key) ?? 0) === epoch) entries.set(key, { value, fingerprint: stamp })',
    to: '    entries.set(key, { value, fingerprint: stamp })',
  },
  {
    name: 'landing 恒为 true',
    file: 'packages/dsh-space-pack/src/core/effective.ts',
    from: '    const landing = groupWorkspace ?? globalDecision.value',
    to: '    const landing = true',
  },
  {
    name: 'open 恒为 true',
    file: 'packages/dsh-space-pack/src/core/effective.ts',
    from: '      open: complete ? decision.value : null,',
    to: '      open: complete ? true : null,',
  },
  {
    // 直接索引退回原型链：items['toString'] 被当成用户的记录，值却不是布尔。
    name: '求值链退回原型链索引',
    file: 'packages/dsh-space-pack/src/core/policy.ts',
    from: '    Object.hasOwn(table, key) ? table[key] : undefined',
    to: '    table[key]',
  },
  {
    // 落点只看 default 层：组级开关不再影响「跟随时会落到哪」，档位随之错。
    name: '落点丢掉覆盖列的组级记录',
    file: 'packages/dsh-space-pack/src/core/effective.ts',
    from: '    const landing = groupWorkspace ?? globalDecision.value',
    to: '    const landing = globalDecision.value',
  },
  {
    // 名册残缺时行仍下发「开/关」：面板显示可用，装配却拿不到可信度。
    name: '名册残缺时行仍带生效值',
    file: 'packages/dsh-space-pack/src/core/effective.ts',
    from: '      open: complete ? decision.value : null,',
    to: '      open: decision.value,',
  },
  {
    name: '求值链丢掉 default 层',
    file: 'packages/dsh-space-pack/src/core/policy.ts',
    from: '    const top = ownOf(defaultPack.items, name)',
    to: '    const top = undefined',
  },
  {
    // pack 名册退回按 id 排：id 与名字脱钩，用户看到的顺序就成了「创建顺序」。
    // 排序收进 core 后（ADR-0016），变异目标跟着搬到 roster.ts。
    name: 'pack 名册退回按 id 排',
    file: 'packages/dsh-space-pack/src/core/roster.ts',
    lines: [154, 157],
    repl: ['    const byName = a.localeCompare(b)'],
  },
  {
    // 2026-11-18 真出过：面板列出了别的 profile 装过的插件，用户在 web 里卸载了
    // dsh-tool-antigravity，它却还在面板上——因为扫描退回扫了全部 profile。
    // 抓住它的是 e2e：单测里 profileDirs() 读的是假目录，验不到 profileContext
    // 是否真的注入到了插件进程。
    name: '目录退回扫全部 profile',
    // 单测里 `profileDirs()` 读的是假目录，验不到 profileContext 是否真的注入到了插件
    // 进程；能抓住它的只有 e2e。`--no-e2e` 时跳过这一条，不当作「漏网」。
    requiresE2e: true,
    file: 'packages/dsh-space-pack/src/domains/plugin/catalog.ts',
    from: '  if (profileDirHint !== null && (await isProfileDir(profileDirHint))) {\n    return { dirs: [profileDirHint], certain: true }\n  }',
    to: '  // 变异：忽略 profileContext，退回全扫',
  },
  {
    // 2026-12-01 加安装指纹时引入：删掉这行，每次事件都「先释放、再注册」一遍段与掩码。
    // 症状不是报错，而是名册段被反复重装、tools/change 自我驱动成重算风暴——
    // 「删掉不红」正是这条必须进变异表的原因。
    name: "mcp 落地丢掉安装指纹（每轮重装）",
    file: "packages/dsh-space-pack/src/domains/mcp/hooks.ts",
    from: "    if (previous !== undefined && previous.key === key) return previous",
    to: "    void previous",
  },
  {
    // 2026-12-01 加 releaseOnce 时引入：删掉记账，同一 disposer 会被调两次。当前宿主
    // 的 ctx.effect 自带 epoch 守卫所以看不出来，但 dsh-system-prompt 的段落 undo 是
    // splice(indexOf(reg), 1)——去掉守卫后第二次会删掉同层最后一项。
    name: "释放器丢掉一次性记账",
    file: "packages/dsh-space-pack/src/core/dispose.ts",
    from: "  if (released.has(dispose)) return undefined",
    to: "  if (false && released.has(dispose)) return undefined",
  },
  {
    // 读目录失败当成「确定没有」：面板会显示「什么都没装」，真相是读不出来。
    name: "读目录失败当成「确定没有 profile」",
    file: "packages/dsh-space-pack/src/domains/plugin/catalog.ts",
    from: "  return (error as { code?: string }).code === 'ENOENT'",
    to: "  return typeof error === 'object'",
  },
  {
    // 域名参数被忽略：`/sp skill ...` 落到第一个域。症状是「绑定成功，但改的是另一个
    // 域」——四个域的策略文件互不可见，用户很难发现绑错了地方。
    name: '域参数被忽略（恒取第一个域）',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: '  const target = spec.domains.find((entry) => entry.id === domain)',
    to: '  const target = spec.domains[0]!',
  },
  {
    // 各包的 applyCommands 永不抛，写失败只进 warnings。删掉回读复核，写失败就变成
    // 「命令说改好了、盘上没动」——ADR-0022 把复核列为必须，正是这个理由。
    name: '写后不回读复核',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: '  if (after === null || after.binding !== packId) {',
    to: '  if (after === null) {',
  },
  {
    // 对照：任何一层都不该抓住。被抓住说明变异其实改变了可观察行为，或者测试在
    // 断言一件没人能触发的事。
    //
    // 原先用「把 `row === undefined` 的 `continue` 改成 `break`」：那个分支在旧 core
    // 里不可达。合并后 core 的测试覆盖了它，变异真的被抓（2026-12-05 实测报「本该不被
    // 抓住，却被单测抓住」）。改成只动注释：注释不参与编译，也不进任何断言。
    name: '对照：只改一条注释的措辞',
    expect: 'missed',
    file: 'packages/dsh-space-pack/src/core/roster.ts',
    from: ' * `default` 不参与名字序：它是求值链终点，不是一张普通 pack，混进名字序里用户找',
    to: ' * `default` 不参与名字序：它是求值链终点，不是一张普通 pack，混进名字序里用户得',
  },
  {
    // 2026-12-11 用户报的：切换 pack 后立刻敲 `/sp`，候选还显示旧 pack，要等 5 秒 TTL
    // 过期才变。删掉「绑定成功即写缓存」，就退回那个症状——这条变异守着 ADR-0031。
    name: '绑定成功后不写补全缓存',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: '  spec.trees?.current?.patch(cwd, domain.id, after)',
    to: '  void after',
  },
  {
    // 同一天的第二轮：只靠 session-switched 时，重启后第一次 `/sp` 候选为空
    // （首个会话创建不经过切换）。删掉冷启动那次订阅就复现。
    name: '冷启动不填补全缓存',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: "    subscribe('agent/created', agentCreated)",
    to: '    void agentCreated',
  },
  {
    // 猜来的主挡住事件：重启恢复多个会话时 `list()[0]` 不是前台，而它先写了
    // `cacheCwd`。判据必须是「被信号确认过」，不是「已经有主」。
    name: '冷启动猜来的工作区挡住事件',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: '    if (cwdConfirmed) return',
    to: '    if (cacheCwd !== null) return',
  },
  {
    // 重建时不释放上一轮：宿主对同一 agent id 再发一次 `created`（恢复、重连）时，
    // 旧遮蔽副本/旧掩码留在宿主上没人能释放；而新 state 的计划键是空的，
    // 「没变就跳过」会直接返回，旧资源永远撤不掉。
    name: '生命周期重建时不释放上一轮',
    file: 'packages/dsh-space-pack/src/core/lifecycle.ts',
    from: '        await options.dispose(previous, agent)',
    to: '        void previous',
  },
  {
    // 在飞的重读写回旧工作区的数据：refresh 逐个 await 域的 view，期间可能换工作区。
    // 去掉世代号比对，那一轮回来仍 `cache = next`——补全显示上一个工作区的 pack 名。
    name: '补全缓存在飞的一轮照样写回',
    file: 'packages/dsh-space-pack/src/core/bindCommand.ts',
    from: '      if (epoch !== cacheEpoch) return',
    to: '      if (epoch !== cacheEpoch) void epoch',
  },
  {
    // 2026-12-15 真出过：冷启动首扫残缺（complete:false）时 hook 照残目录算掩码，
    // 停用组的工具（真实 dsh-blender-plugin 的 blender_rt_*）随恢复会话漏出。
    name: '插件目录残缺时照旧施加限制',
    file: 'packages/dsh-space-pack/src/domains/plugin/hooks.ts',
    from: "      capabilities.warnOnce('catalog-incomplete', '插件目录尚未完整，本轮不改变限制')\n      return",
    to: "      capabilities.warnOnce('catalog-incomplete', '插件目录尚未完整，本轮不改变限制')\n      void 0",
  },
  {
    // 2026-12-15 真出过：PTC 根的 getAll(agent) 只有 run_code，按可见清单过滤后
    // deny 恒空，停用 dsh-tool-jobs 后 run_code 程序里 job_* 仍可调。
    name: '插件域 PTC 根下仍按 agent 可见清单过滤',
    file: 'packages/dsh-space-pack/src/domains/plugin/hooks.ts',
    from: '      if (!ptcRoot && !known.has(name)) continue',
    to: '      if (!known.has(name)) continue',
  },
  {
    // 2026-12-15 同轮：插件在会话创建之后才注册工具时，没有 tools/change 重算就
    // 一直漏遮到下一次保存策略或重开会话。
    name: '插件域不监听 tools/change（晚注册工具不补遮）',
    file: 'packages/dsh-space-pack/src/domains/plugin/hooks.ts',
    from: "  const offToolsChange = ctx.on('tools/change', onToolsChange)",
    to: '  const offToolsChange = () => {}',
  },
  {
    // 2026-12-15 同轮：面板后台补扫把目录从残缺补到完整后不通知 hooks 重算，
    // 先恢复的会话会一直按不完整的名单运行。
    name: '插件目录补扫完整后不重算已恢复会话',
    file: 'packages/dsh-space-pack/src/domains/plugin/routes.ts',
    from: '          // hooks 只在会话创建与保存策略时重算；冷启动先恢复的会话要靠这一下补遮。\n          await deps.reapply()',
    to: '          // hooks 只在会话创建与保存策略时重算；冷启动先恢复的会话要靠这一下补遮。\n          void deps.reapply',
  },
  {
    // 2026-12-15 同轮：预热只 load 一次，首扫残缺就不会再重试，完整目录永远不来。
    name: '插件目录预热拿到残缺缓存就停止重试',
    file: 'packages/dsh-space-pack/src/domains/plugin/catalog.ts',
    from: '    if (catalog.complete !== false) return catalog',
    to: '    return catalog',
  },
  {
    // 新机制：执行守卫按实时禁用集合拒绝被禁服务器的已加载工具；去掉它，官方加载进 agent 自身 scope 的工具就绕过遮蔽。
    name: 'MCP 执行守卫不再按禁用集合拒绝已加载工具',
    file: 'packages/dsh-space-pack/src/domains/mcp/hooks.ts',
    from: '              if (isServerTool(name, live.disabled)) {',
    to: '              if (isServerTool(name, new Set())) {',
  },
  {
    // 新机制：pack 策略只允许 enabled；改回接受 mode 会让旧三档语义在求值前被悄悄接收。
    name: 'MCP pack 策略重新接受旧 mode 字段',
    file: 'packages/dsh-space-pack/src/domains/mcp/ops.ts',
    from: "    if (key !== 'enabled') {",
    to: "    if (key !== 'enabled' && key !== 'mode') {",
  },
  {
    // 新机制：写官方 Settings 必须带 expectedRevision 做并发冲突检查；丢掉它旧编辑器会静默覆盖并发改动。
    name: '写官方 mcp-manager 配置丢掉 expectedRevision',
    file: 'packages/dsh-space-pack/src/domains/mcp/official.ts',
    from: "    await settings.mutate(ns, [{ op: 'set', path: ['servers', name], value: next }], expectedRevision)",
    to: "    await settings.mutate(ns, [{ op: 'set', path: ['servers', name], value: next }], undefined)",
  },
  {
    // 新机制：资源工具也要按 server 参数拒绝被禁服务器；只遮工具名会漏掉共享资源工具。
    name: 'MCP 资源工具守卫不再看 server 参数',
    file: 'packages/dsh-space-pack/src/domains/mcp/hooks.ts',
    from: '                if (server !== null && live.disabled.has(server)) return `MCP server "${server}" 在此工作区已禁用`',
    to: '                if (server !== null && live.disabled.has(server) && false) return `MCP server "${server}" 在此工作区已禁用`',
  },
  {
    // 真机上漏过的一面：官方 mcp-client 给每台服务器注册独立的 `mcp:<server>` 说明段，
    // 它不随 loader/工具被 restrict 遮住；不注册空同名段，被禁工作区的服务器说明仍会进系统提示。
    name: 'MCP 被禁服务器不再遮蔽官方说明段',
    file: 'packages/dsh-space-pack/src/domains/mcp/hooks.ts',
    from: '          for (const serverName of [...disabledSet].sort()) {',
    to: '          for (const serverName of ([] as string[])) {',
  },
  {
    // 面板保存自动凭据：URL 不再改写，粘贴带 token/apikey 的 URL 会原样写进 profile patch。
    name: 'MCP 面板保存不再自动改写 URL 明文凭据',
    file: 'packages/dsh-space-pack/src/domains/mcp/official.ts',
    from: '        url: await convertUrlToTemplates(rawDef.url, name, plannerOf),',
    to: '        url: rawDef.url,',
  },
]

/**
 * 写文件。
 *
 * 先写临时文件再 rename：沙箱下对同一路径连续 `writeFileSync` 会偶发
 * `UNKNOWN: unknown error`（实测：连跑几个变异后必现）。rename 是原子的，
 * 也不会留下半截文件。
 */
function writeAtomic(path, text) {
  const temp = path + '.mutation-tmp'
  writeFileSync(temp, text)
  renameSync(temp, path)
}

/**
 * 把变异应用到源码上；锚点对不上时返回 `null`。
 *
 * 返回 `null` 而不是抛错：锚点失配是「代码改过了，这条变异过期了」，
 * 该报出来让人更新脚本，不该让整轮跑挂掉。
 */
function applyMutation(source, mutation) {
  if (mutation.lines !== undefined) {
    const lines = source.split('\n')
    const [from, to] = mutation.lines
    if (from < 1 || to > lines.length || from > to) return null
    const next = lines.slice()
    next.splice(from - 1, to - from + 1, ...mutation.repl)
    const result = next.join('\n')
    return result === source ? null : result
  }
  if (!source.includes(mutation.from)) return null
  return source.replace(mutation.from, mutation.to)
}

/**
 * 跑一组变异。
 *
 * 恢复用 `finally`：变异中途抛错（编译失败、超时中断）也必须把文件写回去，
 * 否则下一次跑会基于改坏的源码，报一堆看不懂的错。
 *
 * 服务端「恢复后重建」留到组末一次：每条变异注入时都会先重建，组内不会读到变异版
 * 的 `lib/`，省下的是「每条都重建两遍」的另一半。客户端产物仍在每条之后立即重建，
 * 因为源码已恢复、产物若停在变异版，后面每条都会读错。
 */
async function runGroup(mutations, layers, build) {
  const results = []
  const builtPkgs = new Set()
  try {
    for (const mutation of mutations) {
      // 只由 e2e 守护的变异在这一层没有观察者：记成跳过，不计入「漏网」。
      if (mutation.requiresE2e === true && !layers.some((layer) => layer.name === 'e2e')) {
        results.push({ name: mutation.name, skipped: '只由 e2e 守护' })
        continue
      }
      const path = join(ROOT, mutation.file)
      const original = readFileSync(path, 'utf8')
      const mutated = applyMutation(original, mutation)
      if (mutated === null) {
        results.push({ name: mutation.name, error: '锚点未命中（代码改过，变异没注入）' })
        continue
      }
      const pkg = mutation.file.split('/')[1]
      const caught = {}
      try {
        writeAtomic(path, mutated)
        if (build === 'server') {
          builtPkgs.add(pkg)
          const built = await run('node', [TSC, '-p', 'packages/' + pkg + '/tsconfig.json'], ROOT)
          if (built !== 0) {
            results.push({ name: mutation.name, error: '编译失败' })
            continue
          }
        } else if (build === 'client') {
          // 客户端变异改的是源码，测试读的是产物：不重建等于什么都没改。
          const built = await run('node', ['scripts/build-client.mjs'], ROOT)
          if (built !== 0) {
            results.push({ name: mutation.name, error: '客户端构建失败' })
            continue
          }
        }
        const activeLayers =
          mutation.only !== undefined
            ? layers.filter((layer) => mutation.only.includes(layer.name))
            : // e2e 一层要起隔离 profile、装包、开服务，四分钟起。23 条变异每条都陪它
              // 跑一遍就是两小时，而真正只由 e2e 守护的变异用 `requiresE2e` 声明。
              // 默认跳过它：某条变异确实只有 e2e 能抓，会以「没有一层抓住」报红，
              // 那时给它补 `requiresE2e: true` 即可——报红不会变成假绿。
              layers.filter((layer) => layer.name !== 'e2e' || mutation.requiresE2e === true)
        let timedOut = null
        for (const layer of activeLayers) {
          const code = await layer.run(pkg, mutation)
          // 超时不能记成「抓住」：卡住的一层与真的抓到，结论正好相反。
          if (code === TIMEOUT) {
            timedOut = layer.name
            break
          }
          caught[layer.name] = code !== 0
        }
        if (timedOut === null) {
          results.push({ name: mutation.name, expect: mutation.expect ?? 'caught', caught })
        } else {
          results.push({
            name: mutation.name,
            error: timedOut + ' 超过 ' + String(LAYER_TIMEOUT_MS / 1000) + ' 秒未结束，不算抓住',
          })
        }
      } finally {
        writeAtomic(path, original)
        if (build === 'client') await run('node', ['scripts/build-client.mjs'], ROOT)
      }
    }
  } finally {
    if (build === 'server') {
      for (const pkg of builtPkgs) await run('node', [TSC, '-p', 'packages/' + pkg + '/tsconfig.json'], ROOT)
    }
  }
  return results
}

const args = process.argv.slice(2)
const noE2e = args.includes('--no-e2e')
const which = args.find((arg) => arg === 'client' || arg === 'server')
const serverLayers = noE2e ? SERVER_LAYERS.filter((layer) => layer.name !== 'e2e') : SERVER_LAYERS
const groups = []
if (which === undefined || which === 'client') groups.push(['客户端', CLIENT, CLIENT_LAYERS, 'client'])
if (which === undefined || which === 'server') groups.push(['服务端', SERVER, serverLayers, 'server'])

if (groups.length === 0) {
  console.error('用法：node scripts/mutation.mjs [client|server]')
  process.exit(1)
}

let problems = 0
let total = 0
for (const [label, mutations, layers, needsBuild] of groups) {
  console.log('== ' + label + ' ==')
  const results = await runGroup(mutations, layers, needsBuild)
  for (const result of results) {
    if (result.skipped !== undefined) {
      console.log('· 跳过 ' + result.name + '（' + result.skipped + '）')
      continue
    }
    total += 1
    if (result.error !== undefined) {
      problems += 1
      console.error('✖ ' + result.name + '：' + result.error)
      continue
    }
    const caughtBy = Object.entries(result.caught).filter(([, hit]) => hit).map(([name]) => name)
    const caught = caughtBy.length > 0
    if (result.expect === 'missed') {
      // 对照组：注入的改动本就不该被抓住。被抓住说明判定条件比预期宽。
      if (caught) {
        problems += 1
        console.error('✖ ' + result.name + '：本该不被抓住，却被 ' + caughtBy.join(' + ') + ' 抓住')
      } else {
        console.log('✔ ' + result.name + '（如预期未被抓住）')
      }
      continue
    }
    if (!caught) {
      problems += 1
      console.error('✖ ' + result.name + '：没有一层抓住（' + Object.keys(result.caught).join(' / ') + ' 全绿）')
    } else {
      console.log('✔ ' + result.name + '（' + caughtBy.join(' + ') + '）')
    }
  }
}

console.log('')
if (problems > 0) {
  console.error('mutation: ' + String(problems) + '/' + String(total) + ' 个变异不符合预期——见上面的逐条说明')
  process.exit(1)
}
console.log('mutation: ' + String(total) + '/' + String(total) + ' 个变异全部符合预期')
