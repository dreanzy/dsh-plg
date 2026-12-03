import test from 'node:test'
import assert from 'node:assert/strict'
import { isRateLimited, parseUsage } from '../lib/usage.js'

const okBody = {
  usage: {
    rolling: { status: 'ok', percent: 42, resetsAt: '2026-12-04T06:20:00.000Z' },
    weekly: { status: 'ok', percent: 13, resetsAt: '2026-12-07T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 3, resetsAt: '2027-01-01T00:00:00.000Z' },
  },
}

test('解析三个窗口', () => {
  const snapshot = parseUsage(okBody, 1000)
  assert.equal(snapshot?.rolling.percent, 42)
  assert.equal(snapshot?.weekly.percent, 13)
  assert.equal(snapshot?.monthly.percent, 3)
  assert.equal(snapshot?.fetchedAt, 1000)
  assert.equal(isRateLimited(snapshot), false)
})

test('percent 取整，status 只认 rate-limited', () => {
  const body = structuredClone(okBody)
  body.usage.rolling.percent = 42.6
  body.usage.weekly.status = 'rate-limited'
  const snapshot = parseUsage(body, 0)
  assert.equal(snapshot?.rolling.percent, 43)
  assert.equal(isRateLimited(snapshot), true)
})

test('缺窗口、超界 percent、坏 resetsAt 都整份丢弃', () => {
  const missing = structuredClone(okBody)
  delete missing.usage.weekly
  assert.equal(parseUsage(missing, 0), undefined)

  const over = structuredClone(okBody)
  over.usage.monthly.percent = 103
  assert.equal(parseUsage(over, 0), undefined)

  const noReset = structuredClone(okBody)
  noReset.usage.rolling.resetsAt = ''
  assert.equal(parseUsage(noReset, 0), undefined)

  assert.equal(parseUsage(null, 0), undefined)
  assert.equal(parseUsage({}, 0), undefined)
})
