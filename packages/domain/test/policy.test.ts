import assert from 'node:assert/strict'
import test from 'node:test'

const domain = await import('../src/index.ts').catch(() => ({}))

test('an employee search scope contains only participating conversations', () => {
  assert.equal(typeof domain.authorizeSearch, 'function')

  const result = domain.authorizeSearch({
    actor: { id: 'employee-a', role: 'employee' },
    conversations: [
      { id: 'direct-a', participantIds: ['employee-a', 'employee-b'] },
      { id: 'direct-b', participantIds: ['employee-b', 'employee-c'] }
    ]
  })

  assert.deepEqual(result.conversationIds, ['direct-a'])
  assert.equal(result.requiresAuditReason, false)
})

test('a manager scope includes only conversations containing granted team members', () => {
  const result = domain.authorizeSearch({
    actor: { id: 'manager-a', role: 'manager' },
    managerGrant: {
      granteeId: 'manager-a',
      subjectIds: ['employee-b'],
      expiresAt: '2099-01-01T00:00:00.000Z'
    },
    conversations: [
      { id: 'team-chat', participantIds: ['employee-b', 'employee-c'] },
      { id: 'ungranted-chat', participantIds: ['employee-d', 'employee-e'] }
    ]
  })

  assert.deepEqual(result.conversationIds, ['team-chat'])
  assert.equal(result.requiresAuditReason, false)
})

test('a cross-department compliance search requires an audit reason', () => {
  assert.throws(
    () =>
      domain.authorizeSearch({
        actor: { id: 'compliance-a', role: 'compliance_admin' },
        complianceGrant: {
          granteeId: 'compliance-a',
          departmentIds: ['sales'],
          expiresAt: '2099-01-01T00:00:00.000Z'
        },
        conversations: [
          { id: 'sales-chat', participantIds: ['employee-b'], departmentIds: ['sales'] }
        ]
      }),
    (error) => error instanceof Error && error.message === 'POLICY_REASON_REQUIRED'
  )
})

test('a compliance grant limits a reasoned search to its departments', () => {
  const result = domain.authorizeSearch({
    actor: { id: 'compliance-a', role: 'compliance_admin' },
    complianceGrant: {
      granteeId: 'compliance-a',
      departmentIds: ['sales'],
      expiresAt: '2099-01-01T00:00:00.000Z'
    },
    auditReason: 'Investigating a documented customer complaint',
    conversations: [
      { id: 'sales-chat', participantIds: ['employee-b'], departmentIds: ['sales'] },
      { id: 'engineering-chat', participantIds: ['employee-c'], departmentIds: ['engineering'] }
    ]
  })

  assert.deepEqual(result.conversationIds, ['sales-chat'])
  assert.equal(result.requiresAuditReason, true)
})

test('an encrypted archive record round-trips only through its data key', () => {
  assert.equal(typeof domain.encryptJson, 'function')
  assert.equal(typeof domain.decryptJson, 'function')

  const key = Buffer.alloc(32, 7)
  const sealed = domain.encryptJson({ content: 'Send the contract today.' }, key, 'dek-2026-01')

  assert.equal(JSON.stringify(sealed).includes('Send the contract today.'), false)
  assert.deepEqual(domain.decryptJson(sealed, key), { content: 'Send the contract today.' })
})

test('an audit chain verifies an untampered sequence of access events', () => {
  assert.equal(typeof domain.appendAuditEvent, 'function')
  assert.equal(typeof domain.verifyAuditChain, 'function')

  const auditKey = Buffer.alloc(32, 3)
  const first = domain.appendAuditEvent(undefined, {
    id: 'audit-1',
    at: '2026-08-14T00:00:00.000Z',
    actorId: 'employee-a',
    action: 'search',
    outcome: 'allowed'
  }, auditKey)
  const second = domain.appendAuditEvent(first, {
    id: 'audit-2',
    at: '2026-08-14T00:01:00.000Z',
    actorId: 'employee-a',
    action: 'todo_draft',
    outcome: 'allowed'
  }, auditKey)

  assert.equal(domain.verifyAuditChain([first, second], auditKey), true)
})

test('an external archive message without effective consent is rejected', () => {
  assert.equal(typeof domain.assertArchiveEligibility, 'function')

  assert.throws(
    () =>
      domain.assertArchiveEligibility({
        conversationKind: 'external',
        externalArchiveConsent: false
      }),
    (error) => error instanceof Error && error.message === 'POLICY_EXTERNAL_CONSENT_REQUIRED'
  )
})

test('a todo draft cites the selected message and preserves explicit task details', () => {
  assert.equal(typeof domain.draftTodos, 'function')

  const draft = domain.draftTodos([
    {
      id: 'message-1',
      sentAt: '2026-08-14T09:30:00.000Z',
      content: 'Alice will send the contract by 2026-09-01.'
    }
  ])

  assert.deepEqual(draft.items, [
    {
      task: 'send the contract',
      assignee: 'Alice',
      deadline: '2026-09-01',
      sources: [{ messageId: 'message-1', sentAt: '2026-08-14T09:30:00.000Z' }],
      confirmation: 'high',
      uncertainties: []
    }
  ])
})
