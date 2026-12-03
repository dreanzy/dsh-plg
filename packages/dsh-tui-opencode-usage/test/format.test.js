import test from 'node:test'
import assert from 'node:assert/strict'
import { detailText, peakTone, usageText, usageTone } from '../lib/format.js'

const cells = (text) => [...text].reduce((total, char) => total + ((char.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1), 0)

const snapshot = {
  rolling: { percent: 42, resetsAt: '2026-12-04T06:20:00.000Z', status: 'ok' },
  weekly: { percent: 13, resetsAt: '2026-12-07T00:00:00.000Z', status: 'ok' },
  monthly: { percent: 3, resetsAt: '2027-01-01T00:00:00.000Z', status: 'ok' },
  fetchedAt: Date.parse('2026-12-04T04:03:00.000Z'),
}

test('底栏只放纯数值，用竖线分隔；≥80% 打标记', () => {
  assert.equal(usageText(snapshot), '42%|13%|3%')
  assert.equal(usageText({ ...snapshot, monthly: { ...snapshot.monthly, percent: 80 } }), '42%|13%|80%!')
})

test('百分比 tone 按最高用量分三档', () => {
  assert.equal(usageTone(snapshot), 'dim')
  assert.equal(usageTone({ ...snapshot, weekly: { ...snapshot.weekly, percent: 80 } }), 'warning')
  assert.equal(usageTone({ ...snapshot, monthly: { ...snapshot.monthly, percent: 95 } }), 'error')
})

test('峰谷 tone：off 绿、on 红', () => {
  assert.equal(peakTone('off'), 'success')
  assert.equal(peakTone('on'), 'error')
})

test('详情写清三个窗口、峰谷档与更新时间，且在 160 cells 内', () => {
  const detail = detailText({ snapshot, tier: 'off', failed: false })
  assert.match(detail, /5h 42% 重置/)
  assert.match(detail, /周 13% 重置 周/)
  assert.match(detail, /月 3% 重置 /)
  assert.match(detail, /峰谷 off 低价/)
  assert.match(detail, /更新 /)
  assert.ok(cells(detail) <= 160, 'detail 超长：' + String(cells(detail)))

  const limited = detailText({ snapshot: { ...snapshot, weekly: { ...snapshot.weekly, status: 'rate-limited' } }, tier: 'on', failed: true })
  assert.match(limited, /^已限流/)
  assert.match(limited, /峰谷 on 高价/)
  assert.match(limited, /取数失败/)
  assert.ok(cells(limited) <= 160, 'detail 超长：' + String(cells(limited)))
})