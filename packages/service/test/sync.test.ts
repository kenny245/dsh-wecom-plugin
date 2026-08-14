import assert from 'node:assert/strict'
import { constants, generateKeyPairSync, publicEncrypt } from 'node:crypto'
import test from 'node:test'

const service = await import('../src/index.ts').catch(() => ({}))

test('sync persists a decrypted archive message encrypted and then advances its cursor', async () => {
  assert.equal(typeof service.syncArchive, 'function')

  let cursor = 0
  const persisted = []
  const auditEvents = []
  const result = await service.syncArchive({
    tenantId: 'tenant-a',
    dataKey: Buffer.alloc(32, 9),
    dataKeyId: 'dek-2026-01',
    adapter: {
      async getChatData(afterSeq) {
        assert.equal(afterSeq, 0)
        return [{
          seq: 1,
          msgid: 'source-message-1',
          publicKeyVersion: 3,
          encryptRandomKey: 'wrapped-key',
          encryptChatMessage: 'opaque-ciphertext',
          conversationKind: 'internal',
          externalArchiveConsent: false,
          externalParticipantIds: []
        }]
      },
      async decryptData(randomKey, encryptedMessage) {
        assert.equal(randomKey, 'unwrapped-key')
        assert.equal(encryptedMessage, 'opaque-ciphertext')
        return JSON.stringify({
          msgid: 'source-message-1',
          from: 'alice',
          tolist: ['bob'],
          roomid: '',
          msgtime: 1786699800000,
          msgtype: 'text',
          text: { content: 'Alice will send the contract by 2026-09-01.' }
        })
      }
    },
    keyResolver: {
      unwrapRandomKey(record) {
        assert.equal(record.publicKeyVersion, 3)
        return 'unwrapped-key'
      }
    },
    repository: {
      async getCursor() {
        return cursor
      },
      async commit(entry) {
        persisted.push(entry)
        cursor = entry.seq
      }
    },
    audit: {
      append(event) {
        auditEvents.push(event)
      }
    }
  })

  assert.deepEqual(result, { processed: 1, cursor: 1 })
  assert.equal(cursor, 1)
  assert.equal(persisted.length, 1)
  assert.equal(JSON.stringify(persisted[0]).includes('send the contract'), false)
  assert.deepEqual(auditEvents, [{ action: 'sync', outcome: 'allowed', tenantId: 'tenant-a', count: 1 }])
})

test('a decryption failure leaves the existing sync cursor unchanged', async () => {
  let cursor = 3
  const auditEvents = []

  await assert.rejects(
    service.syncArchive({
      tenantId: 'tenant-a',
      dataKey: Buffer.alloc(32, 9),
      dataKeyId: 'dek-2026-01',
      adapter: {
        async getChatData(afterSeq) {
          assert.equal(afterSeq, 3)
          return [{
            seq: 4,
            msgid: 'source-message-4',
            publicKeyVersion: 3,
            encryptRandomKey: 'wrapped-key',
            encryptChatMessage: 'opaque-ciphertext',
            conversationKind: 'internal',
            externalArchiveConsent: false,
            externalParticipantIds: []
          }]
        },
        async decryptData() {
          throw new Error('SDK decryption unavailable')
        }
      },
      keyResolver: { unwrapRandomKey: () => 'unwrapped-key' },
      repository: {
        async getCursor() {
          return cursor
        },
        async commit(entry) {
          cursor = entry.seq
        }
      },
      audit: { append(event) { auditEvents.push(event) } }
    }),
    (error) => error instanceof Error && error.message === 'SYNC_DECRYPT_FAILED'
  )

  assert.equal(cursor, 3)
  assert.deepEqual(auditEvents, [{ action: 'sync_failure', outcome: 'failed', tenantId: 'tenant-a', count: 0 }])
})

test('the customer-local RSA resolver unwraps a record using its declared key version', () => {
  assert.equal(typeof service.NodeRsaKeyResolver, 'function')

  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const wrapped = publicEncrypt(
    { key: publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from('per-message-sdk-key', 'utf8')
  ).toString('base64')
  const resolver = new service.NodeRsaKeyResolver({ 7: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() })

  assert.equal(resolver.unwrapRandomKey({ publicKeyVersion: 7, encryptRandomKey: wrapped }), 'per-message-sdk-key')
})

test('an external record is rejected when the server-side consent resolver cannot confirm consent', async () => {
  let committed = false
  await assert.rejects(
    service.syncArchive({
      tenantId: 'tenant-a',
      dataKey: Buffer.alloc(32, 9),
      dataKeyId: 'dek-2026-01',
      adapter: {
        async getChatData() {
          return [{
            seq: 1,
            msgid: 'external-message-1',
            publicKeyVersion: 3,
            encryptRandomKey: 'wrapped-key',
            encryptChatMessage: 'opaque-ciphertext',
            conversationKind: 'external',
            externalArchiveConsent: true,
            externalParticipantIds: ['external-user-1']
          }]
        },
        async decryptData() {
          return JSON.stringify({
            msgid: 'external-message-1', from: 'employee-a', tolist: ['external-user-1'], roomid: '',
            msgtime: 1786699800000, msgtype: 'text', text: { content: 'External customer message' }
          })
        }
      },
      keyResolver: { unwrapRandomKey: () => 'unwrapped-key' },
      consentResolver: { async hasEffectiveConsent() { return false } },
      repository: {
        async getCursor() { return 0 },
        async commit() { committed = true }
      },
      audit: { append() {} }
    }),
    (error) => error instanceof Error && error.message === 'SYNC_POLICY_REJECTED'
  )
  assert.equal(committed, false)
})
