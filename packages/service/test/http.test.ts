import assert from 'node:assert/strict'
import test from 'node:test'
import { encryptJson } from '@omdsh/wecom-domain'

const service = await import('../src/index.ts').catch(() => ({}))

test('the API resolves actor identity from its token instead of the request body', async () => {
  assert.equal(typeof service.createArchiveApi, 'function')

  const dataKey = Buffer.alloc(32, 4)
  const api = service.createArchiveApi({
    dataKey,
    authenticate: async (token) => token === 'employee-token'
      ? { kind: 'actor', actor: { id: 'employee-a', role: 'employee' } }
      : null,
    searchRepository: {
      async listConversations() {
        return [{ id: 'employee-chat', participantIds: ['employee-a', 'employee-b'] }]
      },
      async searchCandidates(request) {
        assert.deepEqual(request.conversationIds, ['employee-chat'])
        return [{
          messageId: 'message-1',
          conversationId: 'employee-chat',
          sentAt: '2026-08-14T09:30:00.000Z',
          encryptedPayload: encryptJson({ content: 'The contract is ready.' }, dataKey, 'dek-1')
        }]
      }
    },
    todoRepository: {
      async listConversations() {
        return []
      },
      async getSelectedMessages() {
        return []
      }
    },
    audit: { append() {} }
  })

  const response = await api.handle({
    method: 'POST',
    path: '/v1/search',
    token: 'employee-token',
    body: { query: 'contract', actor: { id: 'attacker', role: 'compliance_admin' } }
  })

  assert.equal(response.status, 200)
  assert.equal(response.body.results.length, 1)
})

test('the API returns an explicit unauthorized error for a missing token', async () => {
  const api = service.createArchiveApi({
    dataKey: Buffer.alloc(32, 4),
    authenticate: async () => null,
    searchRepository: { async listConversations() { return [] }, async searchCandidates() { return [] } },
    todoRepository: { async listConversations() { return [] }, async getSelectedMessages() { return [] } },
    audit: { append() {} }
  })

  const response = await api.handle({ method: 'POST', path: '/v1/search', body: { query: 'contract' } })
  assert.deepEqual(response, {
    status: 401,
    body: { error: { code: 'AUTH_INVALID_TOKEN' } }
  })
})

test('the HTTP server exposes the health endpoint without archive data', async () => {
  assert.equal(typeof service.createArchiveHttpServer, 'function')

  const api = { async handle() { return { status: 200, body: { status: 'ok' } } } }
  const server = service.createArchiveHttpServer(api)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.notEqual(typeof address, 'string')
    const response = await fetch(`http://127.0.0.1:${address.port}/healthz`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { status: 'ok' })
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})
