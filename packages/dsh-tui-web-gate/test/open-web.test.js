import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import {
  BLOCK_TIMEOUT_MS,
  COMMAND,
  apply,
  browserBlockCommand,
  clipboardCommand,
  inTern,
  openBlock,
  openWebGui,
  openerCommand,
  parseBlockReply,
  resolveTarget,
} from '../lib/index.js'

/** 宿主的命令名规则，插件必须落在里面。 */
const HOST_COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u

function lookup(services, { emit } = {}) {
  return {
    get(name) {
      const value = services[name]
      if (value instanceof Error) throw value
      return value
    },
    ...(emit === undefined ? {} : { emit }),
  }
}

const server = (origin) => ({ getOrigin: () => origin })
const webApp = (advertisedUrl) => ({ getAdvertisedUrl: () => advertisedUrl })
const connection = (url) => ({ authenticatedUrl: () => url })

/** 新版认证插件的行为：监听 `webserver/entry-url`，把带 token 的完整 URL 追加进 entries。 */
const minted = (url) => (_thisArg, event, base, entries) => {
  if (event !== 'webserver/entry-url') return
  entries.push({ label: 'dsh web', url: url ?? base + '?token=abc', open: true })
}

/** 有 web 服务 + entry-url 认证插件的一整套 ctx：后面所有「打开了没」的用例都基于它。 */
const wired = () => lookup({
  webServer: server('http://127.0.0.1:53211'),
  webApp: webApp('http://127.0.0.1:53211'),
}, { emit: minted('http://127.0.0.1:53211/?token=abc') })

/** 假子进程：`event` 是最终发生的那件事，`out` 是它写进 stdout 的内容。 */
function fakeChild({ out = '', event = 'close', code = 0, hang = false } = {}) {
  const child = new EventEmitter()
  child.stdout = new Readable({ read() {} })
  child.stdin = { end() {} }
  child.unref = () => {}
  child.kill = () => {
    setImmediate(() => child.emit('close', null))
    return true
  }
  if (hang) return child
  setImmediate(() => {
    if (event === 'error') {
      child.emit('error', new Error('spawn ENOENT'))
      return
    }
    if (event === 'spawn') {
      child.emit('spawn')
      return
    }
    if (out.length > 0) child.stdout.push(out)
    child.stdout.push(null)
    setImmediate(() => child.emit(event, code))
  })
  return child
}

/** 按命令分派的假 spawn：`tern`、`opener`、`clip` 各给一份行为，并记下每次调用。 */
function fakeRunner(specs = {}) {
  const calls = []
  const run = (command, args) => {
    calls.push({ command, args })
    if (command === 'tern') return fakeChild(specs.tern)
    if (args.includes('clip')) return fakeChild(specs.clip)
    if (args.includes('start') || command === 'open' || command === 'xdg-open') return fakeChild(specs.opener)
    return fakeChild({ event: 'spawn' })
  }
  return { run, calls }
}

test('命令名落在宿主规则内', () => {
  assert.equal(COMMAND, 'open-web')
  assert.ok(HOST_COMMAND_NAME.test(COMMAND))
})

test('win32 用 cmd start 打开，空标题位保留', () => {
  assert.deepEqual(openerCommand('win32', 'http://127.0.0.1:5/?token=t'), ['cmd', ['/c', 'start', '', 'http://127.0.0.1:5/?token=t']])
})

test('darwin 与 linux 各用自己的打开命令', () => {
  assert.deepEqual(openerCommand('darwin', 'http://x/'), ['open', ['http://x/']])
  assert.deepEqual(openerCommand('linux', 'http://x/'), ['xdg-open', ['http://x/']])
})

test('剪贴板命令按平台分派', () => {
  assert.deepEqual(clipboardCommand('win32'), ['cmd', ['/c', 'clip']])
  assert.deepEqual(clipboardCommand('darwin'), ['pbcopy', []])
  assert.deepEqual(clipboardCommand('linux'), ['xclip', ['-selection', 'clipboard']])
})

test('浏览器块通道是 tern ctl browser open 加 URL', () => {
  assert.deepEqual(browserBlockCommand('http://127.0.0.1:5/?token=t'), ['tern', ['ctl', 'browser', 'open', 'http://127.0.0.1:5/?token=t']])
})

test('只认 TERM_PROGRAM=tern', () => {
  assert.equal(inTern({ TERM_PROGRAM: 'tern' }), true)
  assert.equal(inTern({ TERM_PROGRAM: 'Tern' }), false)
  assert.equal(inTern({ TERM_PROGRAM: 'vscode' }), false)
  assert.equal(inTern({}), false)
})

test('没有 webServer 时指向 profile 该加的两行', () => {
  for (const ctx of [lookup({}), lookup({ webServer: new Error('service not found') })]) {
    const target = resolveTarget(ctx)
    assert.equal(target.kind, 'error')
    assert.match(target.text, /webserver/)
    assert.match(target.text, /web-runtime/)
  }
})

test('端口还没绑定时给出可重试的说明', () => {
  const target = resolveTarget(lookup({ webServer: { getOrigin: () => { throw new Error('origin read before the listener bound a port') } } }))
  assert.equal(target.kind, 'error')
  assert.match(target.text, /绑定端口/)
})

test('entry-url 有认证插件贡献时取带 token 的入口 URL', () => {
  const target = resolveTarget(wired())
  assert.deepEqual(target, { kind: 'url', url: 'http://127.0.0.1:53211/?token=abc' })
})

test('webApp 的 advertised URL 作为 entry-url 的 base（反代/publicUrl）', () => {
  const seen = []
  const target = resolveTarget(lookup({
    webServer: server('http://127.0.0.1:53211'),
    webApp: webApp('https://dsh.example.com/gui'),
  }, {
    emit(_thisArg, event, base, entries) {
      seen.push(base)
      entries.push({ label: 'dsh web', url: base + '?token=abc', open: true })
    },
  }))
  assert.deepEqual(seen, ['https://dsh.example.com/gui/'])
  assert.deepEqual(target, { kind: 'url', url: 'https://dsh.example.com/gui/?token=abc' })
})

test('entry-url 没有贡献时退回 advertised/origin 裸地址，尾斜杠不重复', () => {
  assert.deepEqual(
    resolveTarget(lookup({ webServer: server('http://127.0.0.1:53211') })),
    { kind: 'url', url: 'http://127.0.0.1:53211/' },
  )
  assert.deepEqual(
    resolveTarget(lookup({ webServer: server('http://127.0.0.1:53211'), webApp: webApp('http://127.0.0.1:53211') })),
    { kind: 'url', url: 'http://127.0.0.1:53211/' },
  )
})

test('禁止自动打开标记的入口也接受，多条时优先 open', () => {
  const target = resolveTarget(lookup({ webServer: server('http://127.0.0.1:53211') }, {
    emit(_thisArg, event, base, entries) {
      if (event !== 'webserver/entry-url') return
      entries.push({ label: 'dsh web', url: base + '?token=first', open: false })
      entries.push({ label: 'dsh web', url: base + '?token=second', open: true })
    },
  }))
  assert.deepEqual(target, { kind: 'url', url: 'http://127.0.0.1:53211/?token=second' })
})

test('旧宿主有 connection.authenticatedUrl 时仍兼容', () => {
  const target = resolveTarget(lookup({
    webServer: server('http://127.0.0.1:53211'),
    connection: connection('http://127.0.0.1:53211/?token=old'),
  }))
  assert.deepEqual(target, { kind: 'url', url: 'http://127.0.0.1:53211/?token=old' })
})

test('entry-url 分发抛错时降级为一句错误', () => {
  const target = resolveTarget(lookup({ webServer: server('http://127.0.0.1:53211') }, {
    emit() { throw new Error('listener boom') },
  }))
  assert.equal(target.kind, 'error')
  assert.match(target.text, /拼登录 URL 失败/)
  assert.match(target.text, /listener boom/)
})

test('旧宿主 connection.authenticatedUrl 抛错时降级为一句错误', () => {
  const target = resolveTarget(lookup({
    webServer: server('http://127.0.0.1:53211'),
    connection: { authenticatedUrl: () => { throw new Error('no launch token') } },
  }))
  assert.equal(target.kind, 'error')
  assert.match(target.text, /拼登录 URL 失败/)
  assert.match(target.text, /no launch token/)
})

test('答复解析：ok 为真才算打开', () => {
  assert.deepEqual(parseBlockReply('{"ok":true}'), { kind: 'opened' })
  assert.deepEqual(parseBlockReply('\n{"ok":true,"block":3}\n'), { kind: 'opened' })
  assert.deepEqual(parseBlockReply('{"ok":false,"error":"no window"}'), { kind: 'failed', text: 'no window' })
  assert.equal(parseBlockReply('{"ok":false}').kind, 'failed')
  assert.equal(parseBlockReply('').kind, 'failed')
  assert.equal(parseBlockReply('not json').kind, 'failed')
  assert.equal(parseBlockReply('[]').kind, 'failed')
})

test('无 web 服务时命令直接返回错误，不碰进程', async () => {
  const outcome = await openWebGui(lookup({}), 'win32')
  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /webserver/)
})

test('Tern 里成功就不再碰默认浏览器', async () => {
  const { run, calls } = fakeRunner({ tern: { out: '{"ok":true}\n' } })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'tern' }, run })
  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Tern 里打开/)
  assert.match(outcome.text, /127\.0\.0\.1:53211/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'tern')
  assert.deepEqual(calls[0].args, ['ctl', 'browser', 'open', 'http://127.0.0.1:53211/?token=abc'])
})

test('不是 Tern 就完全不试浏览器块', async () => {
  const { run, calls } = fakeRunner({ opener: { event: 'spawn' } })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'vscode' }, run })
  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Web GUI 已打开/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'cmd')
})

test('Tern 里没开成时带上原因退到系统浏览器', async () => {
  const { run, calls } = fakeRunner({
    tern: { out: '{"ok":false,"error":"no window shows this pane"}' },
    opener: { event: 'spawn' },
  })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'tern' }, run })
  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Tern 里没打开/)
  assert.match(outcome.text, /no window shows this pane/)
  assert.match(outcome.text, /系统浏览器/)
  assert.equal(calls.length, 2)
})

test('Tern 起不来（命令不存在）也算失败并退化', async () => {
  const { run } = fakeRunner({ tern: { event: 'error' }, opener: { event: 'spawn' } })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'tern' }, run })
  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /spawn ENOENT/)
})

test('浏览器也打不开时写剪贴板', async () => {
  const { run, calls } = fakeRunner({
    tern: { out: '{"ok":false,"error":"nope"}' },
    opener: { event: 'error' },
    clip: { event: 'close', code: 0 },
  })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'tern' }, run })
  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /剪贴板/)
  assert.equal(calls.at(-1).args[1], 'clip')
})

test('剪贴板也失败时把 URL 打出来', async () => {
  const { run } = fakeRunner({
    tern: { out: '{"ok":false,"error":"nope"}' },
    opener: { event: 'error' },
    clip: { event: 'close', code: 1 },
  })
  const outcome = await openWebGui(wired(), 'win32', { env: { TERM_PROGRAM: 'tern' }, run })
  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /手动访问/)
  assert.match(outcome.text, /token=abc/)
})

test('答复迟迟不来就按超时失败', async () => {
  const started = Date.now()
  const result = await openBlock('http://127.0.0.1:5/', { run: () => fakeChild({ hang: true }), timeoutMs: 40 })
  assert.equal(result.kind, 'failed')
  assert.match(result.text, /超时/)
  assert.ok(Date.now() - started < BLOCK_TIMEOUT_MS)
})

test('handler 把 ctx 传下去', () => {
  const registered = []
  const commands = { register: (definition) => { registered.push(definition); return () => {} } }
  apply({ logger: { warn() {} }, commands, get: () => undefined })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'open-web')
  assert.equal(typeof registered[0].handler, 'function')
  assert.ok(registered[0].description.length > 0)
})

test('命令名被占用时只 warn，不外抛', () => {
  const warnings = []
  const commands = { register: () => { throw new Error('command "open-web" is already registered') } }
  assert.doesNotThrow(() => apply({ logger: { warn: (line) => warnings.push(line) }, commands, get: () => undefined }))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /open-web/)
})

test('logger 缺失也不外抛', () => {
  const commands = { register: () => { throw new Error('boom') } }
  assert.doesNotThrow(() => apply({ commands, get: () => undefined }))
})
