import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../../../lib/domains/plugin/index.js'

const NEWLINE = String.fromCharCode(10)

async function makeHome() {
  const home = await mkdtemp(join(tmpdir(), 'dpp-assembly-home-'))
  const profile = join(home, 'profiles', 'assembly')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-assembly', private: true, dependencies: {}, dsh: { profile: { bundles: [] } },
  }))
  const packsDir = join(home, 'config', 'space-pack', 'plugin')
  await mkdir(packsDir, { recursive: true })
  await writeFile(join(packsDir, 'packs.json'), JSON.stringify({
    version: 1,
    ui: { showOfficialPlugins: false, showChip: true },
    packs: { default: { name: '默认', items: { 'plug-a': false } } },
  }) + NEWLINE)
  process.env['DSH_HOME'] = home
  return { home, profile }
}

function catalogWith(complete) {
  return {
    key: complete ? 'complete' : 'partial',
    plugins: complete
      ? [{
          pkg: 'plug-a', tools: ['alpha'], names: [], sections: [],
          toolVolume: 0, sectionChars: 0, toolsKnown: true, sectionsKnown: true,
        }]
      : [],
    orphanTools: [],
    orphanSections: [],
    complete,
  }
}

/** 足够 apply() 跑起来的宿主 ctx 替身：只对 agents 的就绪回调放行，不接命令与 connection。 */
function fakeHost(profile, agent, rootTools) {
  const listeners = new Map()
  const cleanups = []
  const warns = []
  const agents = [agent]
  let listed = 0
  const ctx = {
    warns,
    listed: () => listed,
    on(event, listener) {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    },
    effect(callback) {
      const cleanup = callback()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    get(name) {
      if (name === 'profileContext') return { dir: profile }
      if (name === 'tools') return rootTools
      if (name === 'agents') return { list: () => { listed += 1; return agents } }
      return undefined
    },
    inject(names, callback) {
      if (names.includes('agents')) callback()
      return undefined
    },
    logger: { info() {}, warn: (message) => warns.push(message) },
    async emit(event, ...args) {
      let result
      for (const listener of [...(listeners.get(event) ?? [])]) result = await listener(...args)
      return result
    },
  }
  return { ctx, cleanups, agents }
}

function fakeScopedAgent(cwd) {
  const calls = []
  const denied = new Set()
  const list = [{ name: 'alpha', description: 'a', parameters: { type: 'object' } }]
  const tools = {
    getAll: () => list.filter((row) => !denied.has(row.name)),
    restrict: (filter) => {
      calls.push([...filter.deny])
      for (const name of filter.deny) denied.add(name)
      return () => {
        for (const name of filter.deny) denied.delete(name)
      }
    },
  }
  const agent = {
    id: 'agent-1',
    ctx: { get: (name) => (name === 'tools' ? tools : undefined) },
    session: { id: 'session-1', header: { cwd } },
  }
  return { agent, tools, calls, denied }
}

test('预热首扫残缺：重试拿到完整目录后对已有会话 bootstrap 并施加遮蔽', async () => {
  const { profile } = await makeHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dpp-assembly-ws-'))
  const { agent, tools, calls, denied } = fakeScopedAgent(cwd)
  let loads = 0
  let current = null
  const feed = {
    read: () => current,
    load: async () => {
      loads += 1
      current = loads === 1 ? catalogWith(false) : catalogWith(true)
      return current
    },
  }
  const { ctx, cleanups } = fakeHost(profile, agent, tools)

  apply(ctx, { catalog: feed })
  await new Promise((resolve) => setTimeout(resolve, 600))

  assert.ok(loads >= 2, '首扫残缺后应再次 load')
  assert.deepEqual(calls, [['alpha']], '已有会话在完整目录到来后应被施加遮蔽')
  assert.deepEqual([...denied], ['alpha'])
  for (const cleanup of cleanups) cleanup()
})

test('预热多次重扫仍不完整：不 bootstrap、不施加，并记录一次告警', async () => {
  const { profile } = await makeHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dpp-assembly-ws-'))
  const { agent, tools, calls } = fakeScopedAgent(cwd)
  let loads = 0
  const feed = {
    read: () => catalogWith(false),
    load: async () => {
      loads += 1
      return catalogWith(false)
    },
  }
  const { ctx, cleanups } = fakeHost(profile, agent, tools)

  apply(ctx, { catalog: feed })
  await new Promise((resolve) => setTimeout(resolve, 1200))

  assert.equal(loads, 4, '最多尝试 4 次')
  assert.equal(ctx.listed(), 0, '始终不完整时不应枚举已有会话来施加')
  assert.deepEqual(calls, [])
  assert.ok(ctx.warns.some((line) => line.includes('多次重扫仍不完整')), ctx.warns)
  for (const cleanup of cleanups) cleanup()
})

test('缓存已有完整目录：预热重扫未完成也先对已有会话施加遮蔽', async () => {
  const { profile } = await makeHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dpp-assembly-ws-'))
  const { agent, tools, calls, denied } = fakeScopedAgent(cwd)
  let loads = 0
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const feed = {
    // 盘上缓存是上次的完整目录；本次预热仍在重扫，所以 load 一直悬着。
    read: () => catalogWith(true),
    load: async () => {
      loads += 1
      await gate
      return catalogWith(true)
    },
  }
  const { ctx, cleanups } = fakeHost(profile, agent, tools)

  apply(ctx, { catalog: feed })
  // 给 hooks.bootstrap 的异步读盘留一点时间，此时 warmup 尚未完成。
  await new Promise((resolve) => setTimeout(resolve, 30))

  assert.equal(loads, 1, '预热已发起但未完成')
  assert.deepEqual(calls, [['alpha']], '不等重扫结束就应先遮蔽')
  assert.deepEqual([...denied], ['alpha'])

  release()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(calls, [['alpha']], '预热完成后重施不应重复叠加限制')
  assert.deepEqual([...denied], ['alpha'])
  for (const cleanup of cleanups) cleanup()
})

test('恢复会话出现在 agents 之后：agent/pre-step 在 next 之前补施加遮蔽', async () => {
  const { profile } = await makeHome()
  const cwd = await mkdtemp(join(tmpdir(), 'dpp-assembly-ws-'))
  const { agent, tools, calls, denied } = fakeScopedAgent(cwd)
  const feed = {
    read: () => catalogWith(true),
    load: async () => catalogWith(true),
  }
  const { ctx, cleanups, agents } = fakeHost(profile, agent, tools)
  // 插件 bootstrap 时这个恢复会话还不在 live 列表里；之后它出现也不发 agent/created。
  agents.length = 0

  apply(ctx, { catalog: feed })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(calls, [], 'bootstrap 时还没有可施加的会话')

  agents.push(agent)
  const seenAtNext = []
  const result = await ctx.emit(
    'agent/pre-step',
    { agent, messages: [], turn: 1, step: 1 },
    async () => {
      seenAtNext.push([...denied])
      return { kind: 'enter' }
    },
  )
  assert.deepEqual(result, { kind: 'enter' }, 'next 的返回值必须原样透传')
  assert.deepEqual(calls, [['alpha']], '进入下一步之前先施加限制')
  assert.deepEqual(seenAtNext, [['alpha']], 'next 看到的是已遮蔽的工具集')

  await ctx.emit('agent/pre-step', { agent, messages: [], turn: 1, step: 2 }, async () => {
    seenAtNext.push([...denied])
    return { kind: 'enter' }
  })
  assert.deepEqual(calls, [['alpha']], '后续步骤计划未变不重复施加')
  assert.deepEqual(seenAtNext, [['alpha'], ['alpha']])
  for (const cleanup of cleanups) cleanup()
})
