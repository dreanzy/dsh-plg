import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePeakCatalog, peakTier, peakWindows } from '../lib/peak.js'

const catalogBody = {
  object: 'list',
  data: [
    {
      id: 'deepseek-v4.1-flash',
      cost: {
        multipliers: [
          {
            when: {
              utc_days: { in: ['mon', 'tue', 'wed', 'thu', 'fri'] },
              any: [
                { all: [{ utc_hours: { gte: '01:00' } }, { utc_hours: { lt: '04:00' } }] },
                { all: [{ utc_hours: { gte: '06:00' } }, { utc_hours: { lt: '10:00' } }] },
              ],
            },
            factor: 2,
          },
        ],
      },
    },
    { id: 'glm-5.4', cost: { text: { input: { price: 1 } } } },
  ],
}

const catalog = parsePeakCatalog(catalogBody)

test('目录解析：有倍率与无倍率都收录', () => {
  assert.ok(catalog instanceof Map)
  assert.equal(catalog.size, 2)
  assert.equal(catalog.get('deepseek-v4.1-flash')?.length, 1)
  assert.deepEqual(catalog.get('glm-5.4'), [])
  assert.equal(parsePeakCatalog({ data: 'nope' }), undefined)
})

test('无 multipliers 的模型没有峰谷档', () => {
  assert.equal(peakTier(catalog?.get('glm-5.4'), new Date('2026-12-07T02:00:00Z')), undefined)
  assert.equal(peakTier(undefined, new Date('2026-12-07T02:00:00Z')), undefined)
})

test('高价时段命中 on，避开边界', () => {
  const multipliers = catalog.get('deepseek-v4.1-flash')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T01:00:00Z')), 'on')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T03:59:00Z')), 'on')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T04:00:00Z')), 'off')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T05:30:00Z')), 'off')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T06:00:00Z')), 'on')
  assert.equal(peakTier(multipliers, new Date('2026-12-07T10:00:00Z')), 'off')
})

test('周末整段是低价', () => {
  const multipliers = catalog.get('deepseek-v4.1-flash')
  assert.equal(peakTier(multipliers, new Date('2026-12-05T02:00:00Z')), 'off')
})

test('时段表可回读给详情', () => {
  const windows = peakWindows(catalog.get('deepseek-v4.1-flash') ?? [])
  assert.deepEqual(windows.map((w) => [w.from, w.to, w.factor]), [['01:00', '04:00', 2], ['06:00', '10:00', 2]])
})
