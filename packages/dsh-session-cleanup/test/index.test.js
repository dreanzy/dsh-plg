import test from 'node:test'
import assert from 'node:assert/strict'

import { apply, COMMAND, inject, name, SCENE_ATTACH, SCENE_BLANK, SCENE_SESSION, SHORT } from '../lib/index.js'

/** 假 ctx：`get` 一律抛（模拟「已声明但服务不在」），commands/tuiScenes 用最小实现。 */
function fakeCtx(overrides = {}) {
  const calls = { commands: [], scenes: [], effects: [], injects: [], warns: [] }
  const ctx = {
    get() { throw new Error('service not available') },
    effect(callback) { calls.effects.push(callback) },
    logger: { warn(message) { calls.warns.push(message) } },
    commands: {
      register(definition) { calls.commands.push(definition); return () => undefined },
    },
    tuiScenes: {
      register(descriptor) { calls.scenes.push(descriptor); return () => undefined },
      open(id) { calls.scenes.push({ opened: id }); return true },
    },
  }
  Object.assign(ctx, overrides)
  // `tuiScenes` 是运行时 inject：回调拿到的 scope 就是子 ctx，这里直接传 ctx 本身。
  ctx.inject = (names, callback) => {
    calls.injects.push({ names, callback })
    if (names.includes('tuiScenes')) callback(ctx)
  }
  return { ctx, calls }
}

test('常量：包名、命令名与三个 scene id', () => {
  assert.equal(name, 'session-cleanup')
  assert.equal(COMMAND, 'session-cleanup')
  assert.equal(SHORT, 'sc')
  assert.deepEqual(inject, ['commands'])
  assert.equal(SCENE_SESSION, 'session-cleanup')
  assert.equal(SCENE_BLANK, 'session-blank-cleanup')
  assert.equal(SCENE_ATTACH, 'attachment-cleanup')
})

test('apply：注册两条命令、三个 scene，且每条命令都有 handler', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const names = calls.commands.map((definition) => definition.name).sort()
  assert.deepEqual(names, ['sc', 'session-cleanup'])
  for (const definition of calls.commands) {
    assert.equal(typeof definition.handler, 'function')
    assert.equal(typeof definition.description, 'string')
  }
  const scenes = calls.scenes
    .filter((entry) => typeof entry === 'object' && entry.id !== undefined)
    .map((entry) => entry.id)
    .sort()
  assert.deepEqual(scenes, ['attachment-cleanup', 'session-blank-cleanup', 'session-cleanup'])
})

test('handler：status 给回执，三个清理域打开各自的屏', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const command = calls.commands.find((definition) => definition.name === 'session-cleanup')
  const status = await command.handler({ rawInput: 'status' })
  assert.equal(status.kind, 'success')
  assert.match(status.text, /会话/u)

  for (const [domain, sceneId] of [['session', SCENE_SESSION], ['blank-session', SCENE_BLANK], ['attachment', SCENE_ATTACH]]) {
    const outcome = await command.handler({ rawInput: domain })
    assert.equal(outcome.kind, 'success')
    assert.deepEqual(calls.scenes.at(-1), { opened: sceneId })
  }
})

test('handler：未知域与旧语法回 error，不打开任何屏', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const command = calls.commands.find((definition) => definition.name === 'sc')
  const before = calls.scenes.length
  for (const raw of ['zzz', 'now', 'set clean 7', 'session extra']) {
    const outcome = await command.handler({ rawInput: raw })
    assert.equal(outcome.kind, 'error', raw)
  }
  assert.equal(calls.scenes.length, before)
})

test('apply：scene 注册被拒时命令回报 error，而不是静默', async () => {
  const calls = { commands: [] }
  const ctx = {
    get() { throw new Error('service not available') },
    inject() {},
    effect() {},
    logger: { warn() {} },
    commands: { register(definition) { calls.commands.push(definition); return () => undefined } },
    tuiScenes: { register() { throw new Error('duplicate') }, open() { return false } },
  }
  apply(ctx)
  const command = calls.commands.find((definition) => definition.name === 'session-cleanup')
  const outcome = await command.handler({ rawInput: 'session' })
  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /打不开界面/u)
})

test('apply：服务全缺也不抛，且卸载回调登记了', () => {
  const { ctx, calls } = fakeCtx()
  assert.doesNotThrow(() => { apply(ctx) })
  assert.ok(calls.effects.length > 0)
  // 卸载路径逐个执行：都不该抛。
  for (const register of calls.effects) {
    const dispose = register()
    if (typeof dispose === 'function') assert.doesNotThrow(() => { dispose() })
  }
})

test('apply：取不到 tuiStatus/tuiSettingsSections 只记 warn，不影响命令注册', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  // 三个可降级服务都现取过；get 抛错被吃掉。
  const names = calls.injects.map((entry) => entry.names.join(','))
  assert.ok(names.some((entry) => entry.includes('tuiStatus')))
  assert.equal(calls.commands.length, 2)
})
