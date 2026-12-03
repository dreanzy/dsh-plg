import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePeakCatalog } from '../lib/peak.js'
import { isOpencodeGoProvider, planFields } from '../lib/plan.js'

const snapshot = {
  rolling: { percent: 10, resetsAt: '2026-12-04T06:20:00.000Z', status: 'ok' },
  weekly: { percent: 20, resetsAt: '2026-12-07T00:00:00.000Z', status: 'ok' },
  monthly: { percent: 30, resetsAt: '2027-01-01T00:00:00.000Z', status: 'ok' },
  fetchedAt: Date.parse('2026-12-04T04:03:00.000Z'),
}

const catalog = parsePeakCatalog({
  data: [
    {
      id: 'deepseek-v4.1-flash',
      cost: { multipliers: [{ when: { utc_days: { in: ['mon'] }, utc_hours: { gte: '01:00', lt: '04:00' } }, factor: 2 }] },
    },
    { id: 'glm-5.4' },
  ],
})

const now = new Date('2026-12-07T02:00:00Z')
const base = { selection: { provider: 'dsh-opencode-go', model: 'glm-5.4' }, snapshot, multipliers: [], now, failed: false }

test('provider 判据：包含 opencode-go 或 opencodego', () => {
  for (const provider of ['opencode-go', 'opencodego', 'dsh-opencode-go', 'DSH-OpenCode-Go', 'opencode-go-plus']) {
    assert.equal(isOpencodeGoProvider(provider), true, provider)
  }
  for (const provider of ['opencode', 'opencode-zen', 'opencode-zen-go', 'dsh-opencode', 'anthropic', '']) {
    assert.equal(isOpencodeGoProvider(provider), false, provider)
  }
})

test('只有 opencode-go 的模型才显示', () => {
  assert.equal(planFields({ ...base, selection: { provider: 'deepseek', model: 'glm-5.4' } }).visible, false)
  assert.equal(planFields({ ...base, selection: undefined }).visible, false)
  assert.equal(planFields({ ...base, snapshot: undefined }).visible, false)
})

test('无峰谷倍率的模型只有三段百分比', () => {
  const plan = planFields(base)
  assert.equal(plan.visible, true)
  assert.equal(plan.text, '10%|20%|30%')
  assert.equal(plan.tone, 'dim')
})

test('峰谷段与用量连成一段：on|… 红、off|… 绿', () => {
  const high = planFields({ ...base, model: undefined, selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' }, multipliers: catalog.get('deepseek-v4.1-flash') })
  assert.equal(high.text, 'on|10%|20%|30%')
  assert.equal(high.tone, 'error')

  const low = planFields({ ...base, selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' }, multipliers: catalog.get('deepseek-v4.1-flash'), now: new Date('2026-12-07T05:00:00Z') })
  assert.equal(low.text, 'off|10%|20%|30%')
  assert.equal(low.tone, 'success')
})

test('峰谷档独占颜色，用量靠标记', () => {
  const high = planFields({ ...base, selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' }, multipliers: catalog.get('deepseek-v4.1-flash'), snapshot: { ...snapshot, monthly: { ...snapshot.monthly, percent: 85 } } })
  assert.equal(high.tone, 'error')
  assert.equal(high.text, 'on|10%|20%|85%!')

  const low = planFields({ ...base, selection: { provider: 'dsh-opencode-go', model: 'deepseek-v4.1-flash' }, multipliers: catalog.get('deepseek-v4.1-flash'), now: new Date('2026-12-07T05:00:00Z'), snapshot: { ...snapshot, monthly: { ...snapshot.monthly, percent: 85 } } })
  assert.equal(low.tone, 'success')
  assert.equal(low.text, 'off|10%|20%|85%!')

  // 不参与峰谷计价：没有冲突，继续按用量阈值着色
  const plain = planFields({ ...base, snapshot: { ...snapshot, monthly: { ...snapshot.monthly, percent: 85 } } })
  assert.equal(plain.tone, 'warning')
  assert.equal(plain.text, '10%|20%|85%!')
})

test('取数失败只改详情', () => {
  const plan = planFields({ ...base, failed: true })
  assert.equal(plan.tone, 'dim')
  assert.match(plan.detail, /取数失败/)
})