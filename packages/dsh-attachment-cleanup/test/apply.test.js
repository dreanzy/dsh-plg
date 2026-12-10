import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, COMMAND, handleCommand, name } from '../lib/index.js'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')

/**
 * 假 ctx。
 *
 * `get` 写成抛错版：宿主对取不到的**已声明**服务会抛，不是返回 undefined，只有这样才能
 * 测到降级路径。`inject` 只在依赖都到齐时回调，与宿主一致。默认给一个记录用的
 * `commands` 服务；传 `commands: false` 表示这个 profile 没有命令面。
 */
function fakeCtx(overrides = {}) {
  const seen = { registered: [], injected: [], effects: [] }
  const services = { ...overrides }
  if (services['commands'] === undefined) {
    services['commands'] = {
      register(definition) {
        seen.registered.push(definition)
        return () => {}
      },
    }
  }
  return {
    seen,
    // 宿主把服务同时挂在 ctx 上（`ctx.commands`）与 `get()` 里；两个口都要在。
    ...services,
    get(serviceName) {
      if (Object.hasOwn(services, serviceName)) return services[serviceName]
      throw new Error(`service ${serviceName} 取不到`)
    },
    inject(names, callback) {
      seen.injected.push(names.join(','))
      for (const wanted of names) {
        if (!Object.hasOwn(services, wanted)) return
      }
      callback()
    },
    effect(callback) {
      seen.effects.push(callback)
      return callback
    },
    logger: { warn() {}, info() {} },
  }
}

test('apply: 名字与命令常量落在宿主规则内', () => {
  assert.equal(name, 'attachment-cleanup')
  assert.match(COMMAND, /^[a-z][a-z0-9_-]*$/u)
})

test('apply: 只有命令服务时也装配成功，且命令形状正确', () => {
  const ctx = fakeCtx()
  assert.doesNotThrow(() => apply(ctx))
  assert.equal(ctx.seen.registered.length, 1)
  const definition = ctx.seen.registered[0]
  assert.equal(definition.name, 'attachment-cleanup')
  assert.equal(typeof definition.handler, 'function')
  assert.match(definition.input.hint, /set/)
})

test('apply: 命令服务缺席时只 warn，不抛', () => {
  const ctx = fakeCtx({ commands: false })
  assert.doesNotThrow(() => apply(ctx))
})

test('apply: 依赖到齐时树、路由、启动钩子各在册一次', () => {
  const roots = []
  const ctx = fakeCtx({
    connection: { fetch: { register() { return () => {} } } },
    tuiCommandTrees: {
      register(spec) {
        roots.push(spec.root)
        return () => {}
      },
    },
  })
  assert.doesNotThrow(() => apply(ctx))
  // 补全树的 root 必须与命令名逐字相同，否则 DST 挂不上、Tab 不出候选。
  assert.deepEqual(roots, [COMMAND])
  // 命令走 `ctx.commands` 直接注册，不经过 inject；这三处是底栏、路由与启动钩子。
  assert.deepEqual([...ctx.seen.injected].sort(), ['connection', 'loader', 'tuiStatus'])
})

test('apply: fetch.register 抛错被吃掉，装配继续', () => {
  const ctx = fakeCtx({
    connection: { fetch: { register() { throw new Error('路由器坏了') } } },
  })
  assert.doesNotThrow(() => apply(ctx))
})

test('handleCommand: 坏输入给用法，状态可读，首次 set 能建目录', async () => {
  await mkdir(join(ROOT, '.tmp'), { recursive: true })
  const dir = await mkdtemp(join(ROOT, '.tmp', 'ac-apply-'))
  try {
    const paths = {
      dshHome: join(dir, 'home'),
      root: join(dir, 'cleanup'),
      settings: join(dir, 'cleanup', 'settings.json'),
      lock: join(dir, 'cleanup', '.lock'),
    }
    const help = await handleCommand(paths, 'nonsense', undefined, new Date(2026, 11, 8))
    assert.equal(help.kind, 'success')
    assert.match(help.text, /用法/)

    const bad = await handleCommand(paths, 'set abc', undefined, new Date(2026, 11, 8))
    assert.equal(bad.kind, 'error')

    const status = await handleCommand(paths, '', undefined, new Date(2026, 11, 8))
    assert.equal(status.kind, 'success')
    assert.match(status.text, /清理 30 天/)

    // 清理根还不存在时 set 也要成功（withLock 自己建父目录）
    const set = await handleCommand(paths, 'set clean 7', undefined, new Date(2026, 11, 8))
    assert.equal(set.kind, 'success')
    assert.match(set.text, /已设置 清理天数/)
    assert.match(set.text, /清理 7 天/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
