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
  const packsDir = join(home, 'packs', 'plugin')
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
      if (name === 'agents') return { list: () => { listed += 1; return [agent] } }
      return undefined
    },
    inject(names, callback) {
      if (names.includes('agents')) callback()
      return undefined
    },
    logger: { info() {}, warn: (message) => warns.push(message) },
    async emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) await listener(...args)
    },
  }
  return { ctx, cleanups }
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
