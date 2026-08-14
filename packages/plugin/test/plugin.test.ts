import assert from 'node:assert/strict'
import test from 'node:test'

const plugin = await import('../src/index.ts').catch(() => ({}))

test('the native Cordis plugin exports name and apply with a search-only facade', () => {
  assert.equal(plugin.name, 'dsh-wecom-archive')
  assert.equal(typeof plugin.apply, 'function')

  const provided = {}
  plugin.apply({
    provide(name, value) {
      provided[name] = value
    }
  }, {
    serviceUrl: 'https://archive.example.test',
    audience: 'dsh-wecom-archive',
    timeoutMs: 3_000,
    serviceToken: 'injected-at-runtime'
  })

  assert.equal(typeof provided.wecomArchive.search, 'function')
  assert.equal(typeof provided.wecomArchive.draftTodos, 'function')
  assert.equal('sync' in provided.wecomArchive, false)
  assert.equal('decrypt' in provided.wecomArchive, false)
})
