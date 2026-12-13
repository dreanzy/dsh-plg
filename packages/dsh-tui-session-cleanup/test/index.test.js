import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BLANK_COMMAND, BLANK_SCENE_ID, COMMAND, SCENE_ID, apply, inject, name } from '../lib/index.js'

process.env.DSH_TUI_SESSION_CLEANUP_LANG = 'en'

/**
 * 假 ctx：`get` 对取不到的服务**抛错**——宿主就是这个行为，
 * 返回 undefined 的假 ctx 会把降级路径掩盖掉。
 */
function makeCtx(options = {}) {
  const state = { commands: [], scenes: [], opened: [], warnings: [] }
  const services = options.services ?? {}
  const ctx = {
    logger: { warn: (message) => { state.warnings.push(message) } },
    get(serviceName) {
      if (!(serviceName in services)) throw new Error('service not available: ' + serviceName)
      return services[serviceName]
    },
    commands: {
      register: (definition) => {
        state.commands.push(definition)
        return () => {}
      },
    },
    tuiScenes: {
      register: (descriptor) => {
        state.scenes.push(descriptor)
        return () => {}
      },
      open: (id) => {
        state.opened.push(id)
        return true
      },
    },
  }
  if (options.sceneRegisterThrows === true) {
    ctx.tuiScenes.register = () => { throw new Error('scene registry refused') }
  }
  if (options.openReturnsFalse === true) {
    ctx.tuiScenes.open = (id) => { state.opened.push(id); return false }
  }
  return { ctx, state }
}

test('插件名与 inject 是命令表 + scene 表', () => {
  assert.equal(name, 'session-cleanup')
  assert.deepEqual(inject, ['commands', 'tuiScenes'])
  assert.equal(COMMAND, 'session-cleanup')
  assert.equal(SCENE_ID, 'session-cleanup')
  assert.equal(BLANK_COMMAND, 'session-blank-cleanup')
  assert.equal(BLANK_SCENE_ID, 'session-blank-cleanup')
})

test('apply 注册两条命令与两个 scene，命令名与 scene id 一一对应', () => {
  const { ctx, state } = makeCtx()
  apply(ctx)
  assert.deepEqual(state.commands.map((definition) => definition.name), [COMMAND, BLANK_COMMAND])
  assert.deepEqual(state.scenes.map((descriptor) => descriptor.id), [SCENE_ID, BLANK_SCENE_ID])
  for (const descriptor of state.scenes) assert.equal(typeof descriptor.component, 'function')
})

test('每条命令的 handler 只打开自己的 scene', () => {
  const { ctx, state } = makeCtx()
  apply(ctx)
  assert.deepEqual(state.commands[0].handler(), { kind: 'success', text: '' })
  assert.deepEqual(state.commands[1].handler(), { kind: 'success', text: '' })
  assert.deepEqual(state.opened, [SCENE_ID, BLANK_SCENE_ID])
})

test('空会话命令的描述带上阈值天数', () => {
  const { ctx, state } = makeCtx()
  apply(ctx)
  assert.match(state.commands[1].description, /7/u)
})

test('服务全取不到时 apply 不抛，命令照常注册', () => {
  const { ctx, state } = makeCtx()
  assert.doesNotThrow(() => { apply(ctx) })
  assert.equal(state.commands.length, 2)
})

test('scene 注册失败时 apply 不抛，两条命令都回报 error 而不是静默', () => {
  const { ctx, state } = makeCtx({ sceneRegisterThrows: true })
  assert.doesNotThrow(() => { apply(ctx) })
  assert.equal(state.commands.length, 2)
  for (const definition of state.commands) {
    const result = definition.handler()
    assert.equal(result.kind, 'error')
    assert.match(result.text, /tuiScenes|unregistered/iu)
  }
})

test('open 返回 false 时命令回报 error', () => {
  const { ctx, state } = makeCtx({ openReturnsFalse: true })
  apply(ctx)
  for (const definition of state.commands) {
    assert.equal(definition.handler().kind, 'error')
  }
})
