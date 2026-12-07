import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mountConfig, mountMcpServer } from '../../../lib/domains/mcp/mount.js'

const stdioDef = { transport: 'stdio', command: 'node', args: ['-e', 'x'], env: { A: '1' }, cwd: '' }
const httpDef = { transport: 'streamable-http', url: 'http://127.0.0.1:8080/mcp', headers: { H: '1' } }

test('mountConfig 翻出宿主 Config 的形状', () => {
  const stdio = mountConfig('srv', stdioDef)
  assert.equal(stdio.transport, 'stdio')
  assert.equal(stdio.serverName, 'srv')
  assert.deepEqual(stdio.args, ['-e', 'x'])
  assert.deepEqual(stdio.env, { A: '1' })

  const http = mountConfig('srv', httpDef)
  assert.equal(http.transport, 'streamable-http')
  assert.equal(http.url, 'http://127.0.0.1:8080/mcp')
  assert.deepEqual(http.headers, { H: '1' })
})

test('挂载把模块的 apply/inject 交给宿主并保留配置', () => {
  const calls = []
  const host = { plugin: (plugin, config) => { calls.push({ plugin, config }); return { dispose: () => calls.push({ disposed: true }) } } }
  const apply = () => {}
  const handle = mountMcpServer(host, { name: 'mcp-client', inject: ['tools'], apply }, 'srv', stdioDef)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].plugin.apply, apply)
  assert.deepEqual(calls[0].plugin.inject, ['tools'])
  assert.equal(calls[0].config.serverName, 'srv')
  assert.equal(handle.serverName, 'srv')
})

test('handle 带宿主 fiber：连接状态只能从它读', () => {
  // 挂载是异步的（`ctx.plugin` 不 await，mcp-client 的 apply 自己连接与重试），
  // 所以「连上没有」必须读 fiber 上的状态；只留 serverName 就永远看不到失败。
  const fiber = { dispose: () => {}, state: 2 }
  const host = { plugin: () => fiber }
  const handle = mountMcpServer(host, { apply: () => {} }, 'srv', httpDef)
  assert.equal(handle.fiber, fiber)
})

test('dispose 转调宿主的 dispose', () => {
  let disposed = 0
  const host = { plugin: () => ({ dispose: () => { disposed += 1 } }) }
  const handle = mountMcpServer(host, { apply: () => {} }, 'srv', httpDef)
  handle.dispose()
  assert.equal(disposed, 1)
})

test('dispose 抛错不冒泡', () => {
  const host = { plugin: () => ({ dispose: () => { throw new Error('boom') } }) }
  const handle = mountMcpServer(host, { apply: () => {} }, 'srv', httpDef)
  assert.doesNotThrow(() => handle.dispose())
})

test('模块缺 apply 时明确报错', () => {
  const host = { plugin: () => ({}) }
  assert.throws(() => mountMcpServer(host, {}, 'srv', httpDef), /缺少 apply/u)
})

test('重复 dispose 只转调宿主一次：绑定在构造时做，幂等键才稳定', () => {
  let disposed = 0
  const host = { plugin: () => ({ dispose: () => { disposed += 1 } }) }
  const handle = mountMcpServer(host, { apply: () => {} }, 'srv', httpDef)
  // 三条出口会碰这个 handle：`index.ts` 的 mounts 循环、`agent/disposed`、插件卸载。
  // 若在 dispose() 里现 bind，每次都是新函数，去重被绕过。
  handle.dispose()
  handle.dispose()
  handle.dispose()
  assert.equal(disposed, 1)
})
