import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COMMAND,
  apply,
  clipboardCommand,
  openerCommand,
  openWebGui,
  resolveTarget,
} from '../lib/index.js'

/** 宿主的命令名规则，插件必须落在里面。 */
const HOST_COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u

function lookup(services) {
  return {
    get(name) {
      const value = services[name]
      if (value instanceof Error) throw value
      return value
    },
  }
}

const server = (origin) => ({ getOrigin: () => origin })
const connection = (url) => ({ authenticatedUrl: () => url })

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

test('有 connection 时拼出带 token 的登录 URL', () => {
  const target = resolveTarget(lookup({
    webServer: server('http://127.0.0.1:53211'),
    connection: connection('http://127.0.0.1:53211/?token=abc'),
  }))
  assert.deepEqual(target, { kind: 'url', url: 'http://127.0.0.1:53211/?token=abc' })
})

test('没有 connection 时退回裸 origin，尾斜杠不重复', () => {
  const target = resolveTarget(lookup({ webServer: server('http://127.0.0.1:53211') }))
  assert.deepEqual(target, { kind: 'url', url: 'http://127.0.0.1:53211/' })
})

test('拼 URL 抛错时降级为一句错误', () => {
  const target = resolveTarget(lookup({
    webServer: server('http://127.0.0.1:53211'),
    connection: { authenticatedUrl: () => { throw new Error('no launch token') } },
  }))
  assert.equal(target.kind, 'error')
  assert.match(target.text, /拼登录 URL 失败/)
  assert.match(target.text, /no launch token/)
})

test('无 web 服务时命令直接返回错误，不碰进程', async () => {
  const outcome = await openWebGui(lookup({}), 'win32')
  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /webserver/)
})

test('apply 注册 /open-web 并把 ctx 传下去', () => {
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
