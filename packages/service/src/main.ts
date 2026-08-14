import { Pool } from 'pg'
import type { SearchActor } from '@omdsh/wecom-domain'
import {
  createArchiveApi,
  createArchiveHttpServer,
  LocalWeComAdapter,
  NodeRsaKeyResolver,
  PostgresArchiveRepository,
  PostgresAuditSink,
  syncArchive,
  type ApiPrincipal
} from './index.js'

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`CONFIG_${name}_REQUIRED`)
  }
  return value
}

function parseDataKey(name: string): Buffer {
  const key = Buffer.from(requiredEnvironment(name), 'base64')
  if (key.byteLength !== 32) {
    throw new Error(`CONFIG_${name}_INVALID`)
  }
  return key
}

function parsePrivateKeys(): Record<number, string> {
  const parsed: unknown = JSON.parse(requiredEnvironment('DSH_ARCHIVE_RSA_PRIVATE_KEYS_JSON'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('CONFIG_DSH_ARCHIVE_RSA_PRIVATE_KEYS_JSON_INVALID')
  }
  const result: Record<number, string> = {}
  for (const [version, privateKey] of Object.entries(parsed)) {
    if (!/^\d+$/.test(version) || typeof privateKey !== 'string' || !privateKey.trim()) {
      throw new Error('CONFIG_DSH_ARCHIVE_RSA_PRIVATE_KEYS_JSON_INVALID')
    }
    result[Number(version)] = privateKey
  }
  return result
}

function parseActorTokens(): Map<string, SearchActor> {
  const parsed: unknown = JSON.parse(requiredEnvironment('DSH_ARCHIVE_ACTOR_TOKENS_JSON'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('CONFIG_DSH_ARCHIVE_ACTOR_TOKENS_JSON_INVALID')
  }
  const tokens = new Map<string, SearchActor>()
  for (const [token, actor] of Object.entries(parsed)) {
    if (
      !token.trim() ||
      !actor ||
      typeof actor !== 'object' ||
      typeof (actor as { id?: unknown }).id !== 'string' ||
      !['employee', 'manager', 'compliance_admin'].includes((actor as { role?: unknown }).role as string)
    ) {
      throw new Error('CONFIG_DSH_ARCHIVE_ACTOR_TOKENS_JSON_INVALID')
    }
    tokens.set(token, actor as SearchActor)
  }
  return tokens
}

function numberEnvironment(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined) {
    return fallback
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`CONFIG_${name}_INVALID`)
  }
  return value
}

export async function main(): Promise<void> {
  const tenantId = requiredEnvironment('DSH_ARCHIVE_TENANT_ID')
  const dataKey = parseDataKey('DSH_ARCHIVE_DATA_KEY_BASE64')
  const auditKey = parseDataKey('DSH_ARCHIVE_AUDIT_KEY_BASE64')
  const actorTokens = parseActorTokens()
  const syncToken = requiredEnvironment('DSH_ARCHIVE_SYNC_TOKEN')
  const pool = new Pool({ connectionString: requiredEnvironment('DATABASE_URL') })
  const repository = new PostgresArchiveRepository(pool, tenantId)
  const audit = new PostgresAuditSink(pool, tenantId, auditKey)
  const adapter = new LocalWeComAdapter(requiredEnvironment('WECOM_ADAPTER_URL'))
  const keyResolver = new NodeRsaKeyResolver(parsePrivateKeys())
  const dataKeyId = requiredEnvironment('DSH_ARCHIVE_DATA_KEY_ID')
  let inFlightSync: Promise<{ processed: number; cursor: number }> | undefined

  const runSync = async (): Promise<{ processed: number; cursor: number }> => {
    if (inFlightSync) {
      throw new Error('SYNC_ALREADY_RUNNING')
    }
    const operation = syncArchive({
      tenantId,
      dataKey,
      dataKeyId,
      adapter,
      keyResolver,
      repository,
      audit,
      consentResolver: repository
    })
    inFlightSync = operation
    try {
      return await operation
    } finally {
      inFlightSync = undefined
    }
  }

  const api = createArchiveApi({
    dataKey,
    authenticate: async (token): Promise<ApiPrincipal | null> => {
      if (token === syncToken) {
        return { kind: 'sync' }
      }
      const actor = token ? actorTokens.get(token) : undefined
      return actor ? { kind: 'actor', actor } : null
    },
    searchRepository: repository,
    todoRepository: repository,
    audit,
    sync: runSync
  })
  const server = createArchiveHttpServer(api)
  const port = numberEnvironment('PORT', 8080)
  const host = process.env.HOST?.trim() || '0.0.0.0'
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })

  const intervalMs = numberEnvironment('WECOM_SYNC_INTERVAL_MS', 0)
  if (intervalMs > 0) {
    setInterval(() => {
      void runSync().catch((error: unknown) => {
        const code = error instanceof Error ? error.message : 'SYNC_UNKNOWN_FAILURE'
        process.stderr.write(`wecom archive sync failed: ${code}\n`)
      })
    }, intervalMs).unref()
  }
}

if (process.argv[1]?.endsWith('/main.js') || process.argv[1]?.endsWith('\\main.js')) {
  void main().catch((error: unknown) => {
    const code = error instanceof Error ? error.message : 'STARTUP_UNKNOWN_FAILURE'
    process.stderr.write(`wecom archive service failed to start: ${code}\n`)
    process.exitCode = 1
  })
}
