import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COMMAND, SCENE_ID, apply, inject, name } from '../lib/index.js'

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
})

test('apply 注册一条命令与一个 scene，id 一致', () => {
  const { ctx, state } = makeCtx()
  apply(ctx)
  assert.equal(state.commands.length, 1)
  assert.equal(state.commands[0].name, COMMAND)
  assert.equal(state.scenes.length, 1)
  assert.equal(state.scenes[0].id, SCENE_ID)
  assert.equal(typeof state.scenes[0].component, 'function')
})

test('命令 handler 打开 scene 并回报 silent success', () => {
  const { ctx, state } = makeCtx()
  apply(ctx)
  const result = state.commands[0].handler()
  assert.deepEqual(state.opened, [SCENE_ID])
  assert.equal(result.kind, 'success')
  assert.equal(result.text, '')
})

test('服务全取不到时 apply 不抛，命令照常注册', () => {
  const { ctx, state } = makeCtx()
  assert.doesNotThrow(() => { apply(ctx) })
  assert.equal(state.commands.length, 1)
})

test('scene 注册失败时 apply 不抛，命令回报 error 而不是静默', () => {
  const { ctx, state } = makeCtx({ sceneRegisterThrows: true })
  assert.doesNotThrow(() => { apply(ctx) })
  assert.equal(state.commands.length, 1)
  const result = state.commands[0].handler()
  assert.equal(result.kind, 'error')
  assert.match(result.text, /tuiScenes|unregistered/iu)
})

test('open 返回 false 时命令回报 error', () => {
  const { ctx, state } = makeCtx({ openReturnsFalse: true })
  apply(ctx)
  const result = state.commands[0].handler()
  assert.equal(result.kind, 'error')
})
