import test from 'node:test'
import assert from 'node:assert/strict'
import { findCredential, refsCredential } from '../lib/credentials.js'

const yaml = [
  'version: 1',
  'records:',
  '  some/thing:',
  '    kind: secret',
  'refs:',
  '  DEEPSEEK_API_KEY: dk_other',
  '  DSH_OPENCODE_GO_ACCOUNT_ABC123: oc_sk_target',
  '  DSH_TELEGRAM_BOT_TOKEN_X: tg_token',
].join('\n')

test('只取平台前缀的 key', () => {
  assert.equal(refsCredential(yaml), 'oc_sk_target')
  assert.equal(refsCredential('refs:\n  DEEPSEEK_API_KEY: dk\n'), undefined)
  assert.equal(refsCredential(''), undefined)
})

test('环境变量优先于凭据文件', () => {
  const read = () => yaml
  assert.deepEqual(findCredential({ OPENCODE_API_KEY: 'from_env' }, read, '/x'), { key: 'from_env', source: 'env' })
})

test('环境变量缺席时读凭据文件；文件读不到就是没有', () => {
  const read = () => yaml
  assert.deepEqual(findCredential({}, read, '/x'), { key: 'oc_sk_target', source: 'dsh' })
  assert.equal(findCredential({}, () => undefined, '/x'), undefined)
  assert.equal(findCredential({}, () => 'refs:\n  OTHER: v\n', '/x'), undefined)
})
