import assert from 'node:assert/strict'
import test from 'node:test'
import { encryptJson } from '@omdsh/wecom-domain'

const service = await import('../src/index.ts').catch(() => ({}))

test('search decrypts and returns only messages from the employee participant scope', async () => {
  assert.equal(typeof service.searchArchive, 'function')

  const dataKey = Buffer.alloc(32, 8)
  const audits = []
  const result = await service.searchArchive({
    actor: { id: 'employee-a', role: 'employee' },
    query: 'contract',
    dataKey,
    repository: {
      async listConversations() {
        return [
          { id: 'allowed', participantIds: ['employee-a', 'employee-b'] },
          { id: 'forbidden', participantIds: ['employee-b', 'employee-c'] }
        ]
      },
      async searchCandidates(request) {
        assert.deepEqual(request.conversationIds, ['allowed'])
        assert.equal(request.query, 'contract')
        return [{
          messageId: 'message-1',
          conversationId: 'allowed',
          sentAt: '2026-08-14T09:30:00.000Z',
          encryptedPayload: encryptJson({ content: 'The contract is ready.' }, dataKey, 'dek-1')
        }]
      }
    },
    audit: { append(event) { audits.push(event) } }
  })

  assert.deepEqual(result, [{
    messageId: 'message-1',
    conversationId: 'allowed',
    sentAt: '2026-08-14T09:30:00.000Z',
    excerpt: 'The contract is ready.',
    citation: { messageId: 'message-1', sentAt: '2026-08-14T09:30:00.000Z' }
  }])
  assert.deepEqual(audits, [{ action: 'search', outcome: 'allowed', actorId: 'employee-a', count: 1 }])
})

test('todo drafting accepts selected authorized messages and produces citations without writeback', async () => {
  assert.equal(typeof service.draftArchiveTodos, 'function')

  const dataKey = Buffer.alloc(32, 8)
  const audits = []
  const result = await service.draftArchiveTodos({
    actor: { id: 'employee-a', role: 'employee' },
    selectedMessageIds: ['message-1'],
    dataKey,
    repository: {
      async listConversations() {
        return [{ id: 'allowed', participantIds: ['employee-a', 'employee-b'] }]
      },
      async getSelectedMessages(ids) {
        assert.deepEqual(ids, ['message-1'])
        return [{
          messageId: 'message-1',
          conversationId: 'allowed',
          sentAt: '2026-08-14T09:30:00.000Z',
          encryptedPayload: encryptJson({ content: 'Alice will send the contract by 2026-09-01.' }, dataKey, 'dek-1')
        }]
      }
    },
    audit: { append(event) { audits.push(event) } }
  })

  assert.deepEqual(result.items, [{
    task: 'send the contract',
    assignee: 'Alice',
    deadline: '2026-09-01',
    sources: [{ messageId: 'message-1', sentAt: '2026-08-14T09:30:00.000Z' }],
    confirmation: 'high',
    uncertainties: []
  }])
  assert.deepEqual(audits, [{ action: 'todo_draft', outcome: 'allowed', actorId: 'employee-a', count: 1 }])
})

test('a compliance search audits a digest of its required reason instead of the reason text', async () => {
  const dataKey = Buffer.alloc(32, 8)
  const audits = []
  await service.searchArchive({
    actor: { id: 'compliance-a', role: 'compliance_admin' },
    complianceGrant: {
      granteeId: 'compliance-a',
      departmentIds: ['sales'],
      expiresAt: '2099-01-01T00:00:00.000Z'
    },
    auditReason: 'Investigating documented customer complaint C-17',
    query: 'contract',
    dataKey,
    repository: {
      async listConversations() {
        return [{ id: 'sales-chat', participantIds: ['employee-a'], departmentIds: ['sales'] }]
      },
      async searchCandidates() {
        return [{
          messageId: 'message-1',
          conversationId: 'sales-chat',
          sentAt: '2026-08-14T09:30:00.000Z',
          encryptedPayload: encryptJson({ content: 'The contract is ready.' }, dataKey, 'dek-1')
        }]
      }
    },
    audit: { append(event) { audits.push(event) } }
  })

  assert.equal(typeof audits[0].reasonDigest, 'string')
  assert.equal(audits[0].reasonDigest.includes('customer complaint'), false)
})
