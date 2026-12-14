import test from 'node:test'
import assert from 'node:assert/strict'

import { registerCommandTrees } from '../lib/tree.js'

const NODES = [
  { name: 'session', description: '删会话' },
  { name: 'blank-session', description: '清空会话' },
  { name: 'attachment', description: '清附件' },
  { name: 'status', description: '看状态' },
]

function fakeService() {
  const providers = new Map()
  const roots = []
  return {
    providers,
    roots,
    register(provider) {
      if (providers.has(provider.root)) throw new Error('already registered')
      providers.set(provider.root, provider)
      roots.push(provider.root)
      return () => {
        providers.delete(provider.root)
        const index = roots.indexOf(provider.root)
        if (index >= 0) roots.splice(index, 1)
      }
    },
  }
}

test('registerCommandTrees：每个 root 各注册一棵树', () => {
  const service = fakeService()
  const handle = registerCommandTrees({ tuiCommandTrees: service }, ['session-cleanup', 'sc'], NODES)
  assert.deepEqual(service.roots.sort(), ['sc', 'session-cleanup'])
  assert.equal(handle.status(), '')
})

test('children：完整路径只有 root 时给出四个域，再往下一层为空', () => {
  const service = fakeService()
  registerCommandTrees({ tuiCommandTrees: service }, ['session-cleanup'], NODES)
  const provider = service.providers.get('session-cleanup')
  const first = provider.children(['session-cleanup'])
  assert.deepEqual(first.map((node) => node.name), ['session', 'blank-session', 'attachment', 'status'])
  assert.deepEqual(provider.children(['session-cleanup', 'session']), [])
  assert.deepEqual(provider.children(['session-cleanup', 'status']), [])
})

test('取不到服务时给出诊断，取到后清空', () => {
  const missing = registerCommandTrees({ get() { throw new Error('nope') } }, ['sc'], NODES)
  assert.match(missing.status(), /tuiCommandTrees/u)
  const service = fakeService()
  const ok = registerCommandTrees({ tuiCommandTrees: service }, ['sc'], NODES)
  assert.equal(ok.status(), '')
})

test('服务来得晚：inject 兜底补注册一次，成功后不再报诊断', () => {
  const service = fakeService()
  let callback
  const scope = {
    get() { throw new Error('not ready') },
    inject(names, fn) { callback = fn },
  }
  const handle = registerCommandTrees(scope, ['session-cleanup'], NODES)
  assert.match(handle.status(), /Tab 没有候选/u)
  assert.equal(service.roots.length, 0)

  callback({ tuiCommandTrees: service })
  assert.deepEqual(service.roots, ['session-cleanup'])
  assert.equal(handle.status(), '')
})

test('dispose：把注册过的树都撤掉', () => {
  const service = fakeService()
  const handle = registerCommandTrees({ tuiCommandTrees: service }, ['session-cleanup', 'sc'], NODES)
  const stop = handle.dispose()
  assert.equal(typeof stop, 'function')
  stop()
  assert.equal(service.roots.length, 0)
})
