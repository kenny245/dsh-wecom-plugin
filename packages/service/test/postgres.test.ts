import assert from 'node:assert/strict'
import test from 'node:test'

const service = await import('../src/index.ts').catch(() => ({}))

test('the PostgreSQL repository reads the tenant-scoped committed cursor', async () => {
  assert.equal(typeof service.PostgresArchiveRepository, 'function')

  const calls = []
  const repository = new service.PostgresArchiveRepository({
    async query(sql, values) {
      calls.push({ sql, values })
      return { rows: [{ last_committed_seq: '42' }] }
    },
    async connect() {
      throw new Error('not needed by getCursor')
    }
  }, 'tenant-a')

  assert.equal(await repository.getCursor(), 42)
  assert.match(calls[0].sql, /sync_cursors/)
  assert.deepEqual(calls[0].values, ['tenant-a'])
})
