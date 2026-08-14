import {
  assertArchiveEligibility,
  appendAuditEvent,
  authorizeSearch,
  decryptJson,
  draftTodos,
  encryptJson,
  type ComplianceSearchGrant,
  type AuditEvent,
  type EncryptedJson,
  type ManagerSearchGrant,
  type SearchActor,
  type SearchAuthorizationInput,
  type SearchConversation,
  type TodoDraft
} from '@omdsh/wecom-domain'
import { constants, createHash, privateDecrypt, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Pool } from 'pg'

export interface EncryptedArchiveRecord {
  seq: number
  msgid: string
  publicKeyVersion: number
  encryptRandomKey: string
  encryptChatMessage: string
  conversationKind: 'internal' | 'group' | 'external'
  externalArchiveConsent: boolean
  externalParticipantIds: string[]
}

export interface WeComArchiveAdapter {
  getChatData(afterSeq: number): Promise<EncryptedArchiveRecord[]>
  decryptData(randomKey: string, encryptedMessage: string): Promise<string>
}

export interface ArchiveKeyResolver {
  unwrapRandomKey(record: EncryptedArchiveRecord): Promise<string> | string
}

export interface ExternalArchiveConsentResolver {
  hasEffectiveConsent(input: {
    tenantId: string
    externalParticipantIds: string[]
    sentAt: string
  }): Promise<boolean>
}

export class NodeRsaKeyResolver implements ArchiveKeyResolver {
  private readonly privateKeys: Record<number, string>

  constructor(privateKeys: Record<number, string>) {
    this.privateKeys = privateKeys
  }

  unwrapRandomKey(record: Pick<EncryptedArchiveRecord, 'publicKeyVersion' | 'encryptRandomKey'>): string {
    const privateKey = this.privateKeys[record.publicKeyVersion]
    if (!privateKey) {
      throw new Error('SYNC_PRIVATE_KEY_VERSION_MISSING')
    }

    return privateDecrypt(
      { key: privateKey, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(record.encryptRandomKey, 'base64')
    ).toString('utf8')
  }
}

export class LocalWeComAdapter implements WeComArchiveAdapter {
  private readonly endpoint: URL

  constructor(endpoint: string) {
    const url = new URL(endpoint)
    if (!['127.0.0.1', '::1', 'localhost'].includes(url.hostname)) {
      throw new Error('SYNC_ADAPTER_MUST_BE_LOCAL')
    }
    this.endpoint = url
  }

  async getChatData(afterSeq: number): Promise<EncryptedArchiveRecord[]> {
    const response = await this.postJson<unknown>('/get_chat_data', { afterSeq, limit: 1000 })
    if (!Array.isArray(response)) {
      throw new Error('SYNC_ADAPTER_INVALID_RESPONSE')
    }
    return response.map((entry) => this.parseEncryptedRecord(entry))
  }

  async decryptData(randomKey: string, encryptedMessage: string): Promise<string> {
    const response = await this.postJson<unknown>('/decrypt_data', { randomKey, encryptedMessage })
    if (!response || typeof response !== 'object' || typeof (response as { message?: unknown }).message !== 'string') {
      throw new Error('SYNC_ADAPTER_INVALID_RESPONSE')
    }
    return (response as { message: string }).message
  }

  private async postJson<T>(path: string, body: object): Promise<T> {
    let response: Response
    try {
      response = await fetch(new URL(path, this.endpoint), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
    } catch {
      throw new Error('SYNC_ADAPTER_UNAVAILABLE')
    }
    if (!response.ok) {
      throw new Error('SYNC_ADAPTER_REJECTED')
    }
    return await response.json() as T
  }

  private parseEncryptedRecord(value: unknown): EncryptedArchiveRecord {
    if (!value || typeof value !== 'object') {
      throw new Error('SYNC_ADAPTER_INVALID_RESPONSE')
    }
    const record = value as Record<string, unknown>
    if (
      typeof record.seq !== 'number' ||
      typeof record.msgid !== 'string' ||
      typeof record.publicKeyVersion !== 'number' ||
      typeof record.encryptRandomKey !== 'string' ||
      typeof record.encryptChatMessage !== 'string' ||
      (record.conversationKind !== 'internal' && record.conversationKind !== 'group' && record.conversationKind !== 'external') ||
      typeof record.externalArchiveConsent !== 'boolean' ||
      !Array.isArray(record.externalParticipantIds) ||
      !record.externalParticipantIds.every((id) => typeof id === 'string')
    ) {
      throw new Error('SYNC_ADAPTER_INVALID_RESPONSE')
    }
    return {
      seq: record.seq,
      msgid: record.msgid,
      publicKeyVersion: record.publicKeyVersion,
      encryptRandomKey: record.encryptRandomKey,
      encryptChatMessage: record.encryptChatMessage,
      conversationKind: record.conversationKind,
      externalArchiveConsent: record.externalArchiveConsent,
      externalParticipantIds: record.externalParticipantIds
    }
  }
}

export interface NormalizedArchiveMessage {
  sourceMessageId: string
  conversationId: string
  participantIds: string[]
  sentAt: string
  content: string
}

export interface PersistedArchiveMessage {
  tenantId: string
  seq: number
  messageId: string
  conversationId: string
  conversationKind: 'internal' | 'group' | 'external'
  participantIds: string[]
  sentAt: string
  encryptedPayload: EncryptedJson
}

export interface SyncRepository {
  getCursor(tenantId: string): Promise<number>
  commit(entry: PersistedArchiveMessage): Promise<void>
}

export interface SyncAuditEvent {
  action: 'sync' | 'sync_failure'
  outcome: 'allowed' | 'failed'
  tenantId: string
  count: number
}

export interface SyncAuditSink {
  append(event: SyncAuditEvent): Promise<void> | void
}

export interface SyncDependencies {
  tenantId: string
  dataKey: Uint8Array
  dataKeyId: string
  adapter: WeComArchiveAdapter
  keyResolver: ArchiveKeyResolver
  repository: SyncRepository
  audit: SyncAuditSink
  consentResolver?: ExternalArchiveConsentResolver
}

export type SyncErrorCode =
  | 'SYNC_RSA_UNWRAP_FAILED'
  | 'SYNC_DECRYPT_FAILED'
  | 'SYNC_NORMALIZATION_FAILED'
  | 'SYNC_POLICY_REJECTED'
  | 'SYNC_PERSIST_FAILED'

export class SyncError extends Error {
  public readonly code: SyncErrorCode

  constructor(code: SyncErrorCode) {
    super(code)
    this.name = 'SyncError'
    this.code = code
  }
}

function normalizeArchiveMessage(decrypted: string, record: EncryptedArchiveRecord): NormalizedArchiveMessage {
  let parsed: unknown
  try {
    parsed = JSON.parse(decrypted)
  } catch {
    throw new SyncError('SYNC_NORMALIZATION_FAILED')
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new SyncError('SYNC_NORMALIZATION_FAILED')
  }

  const message = parsed as {
    msgid?: unknown
    from?: unknown
    tolist?: unknown
    roomid?: unknown
    msgtime?: unknown
    text?: { content?: unknown }
  }
  if (
    typeof message.msgid !== 'string' ||
    typeof message.from !== 'string' ||
    !Array.isArray(message.tolist) ||
    !message.tolist.every((entry) => typeof entry === 'string') ||
    typeof message.msgtime !== 'number' ||
    typeof message.text?.content !== 'string'
  ) {
    throw new SyncError('SYNC_NORMALIZATION_FAILED')
  }

  const participants = [...new Set([message.from, ...message.tolist])].sort()
  const roomId = typeof message.roomid === 'string' ? message.roomid : ''
  return {
    sourceMessageId: message.msgid,
    conversationId: roomId || participants.join(':'),
    participantIds: participants,
    sentAt: new Date(message.msgtime).toISOString(),
    content: message.text.content
  }
}

function syncFailureCode(error: unknown): SyncErrorCode {
  if (error instanceof SyncError) {
    return error.code
  }
  if (error instanceof Error && error.message.startsWith('POLICY_')) {
    return 'SYNC_POLICY_REJECTED'
  }
  return 'SYNC_PERSIST_FAILED'
}

export async function syncArchive(dependencies: SyncDependencies): Promise<{ processed: number; cursor: number }> {
  let cursor = await dependencies.repository.getCursor(dependencies.tenantId)
  let processed = 0
  const records = await dependencies.adapter.getChatData(cursor)

  for (const record of records) {
    if (record.seq <= cursor) {
      continue
    }

    try {
      let randomKey: string
      try {
        randomKey = await dependencies.keyResolver.unwrapRandomKey(record)
      } catch {
        throw new SyncError('SYNC_RSA_UNWRAP_FAILED')
      }

      let decrypted: string
      try {
        decrypted = await dependencies.adapter.decryptData(randomKey, record.encryptChatMessage)
      } catch {
        throw new SyncError('SYNC_DECRYPT_FAILED')
      }

      const message = normalizeArchiveMessage(decrypted, record)
      const externalArchiveConsent = record.conversationKind === 'external'
        ? await dependencies.consentResolver?.hasEffectiveConsent({
          tenantId: dependencies.tenantId,
          externalParticipantIds: record.externalParticipantIds,
          sentAt: message.sentAt
        }) ?? false
        : false
      assertArchiveEligibility({ conversationKind: record.conversationKind, externalArchiveConsent })
      const encryptedPayload = encryptJson(message, dependencies.dataKey, dependencies.dataKeyId)
      await dependencies.repository.commit({
        tenantId: dependencies.tenantId,
        seq: record.seq,
        messageId: record.msgid,
        conversationId: message.conversationId,
        conversationKind: record.conversationKind,
        participantIds: message.participantIds,
        sentAt: message.sentAt,
        encryptedPayload
      })
      cursor = record.seq
      processed += 1
    } catch (error) {
      const code = syncFailureCode(error)
      await dependencies.audit.append({
        action: 'sync_failure',
        outcome: 'failed',
        tenantId: dependencies.tenantId,
        count: processed
      })
      throw new SyncError(code)
    }
  }

  if (processed > 0) {
    await dependencies.audit.append({
      action: 'sync',
      outcome: 'allowed',
      tenantId: dependencies.tenantId,
      count: processed
    })
  }

  return { processed, cursor }
}

export interface SearchCandidate {
  messageId: string
  conversationId: string
  sentAt: string
  encryptedPayload: EncryptedJson
}

export interface ArchiveSearchRepository {
  listConversations(): Promise<SearchConversation[]>
  searchCandidates(request: {
    conversationIds: string[]
    query: string
  }): Promise<SearchCandidate[]>
}

export interface SearchAuditEvent {
  action: 'search'
  outcome: 'allowed'
  actorId: string
  count: number
  reasonDigest?: string
}

export interface SearchAuditSink {
  append(event: SearchAuditEvent): Promise<void> | void
}

export interface ArchiveSearchDependencies {
  actor: SearchActor
  query: string
  auditReason?: string
  managerGrant?: ManagerSearchGrant
  complianceGrant?: ComplianceSearchGrant
  dataKey: Uint8Array
  repository: ArchiveSearchRepository
  audit: SearchAuditSink
}

export interface SearchResult {
  messageId: string
  conversationId: string
  sentAt: string
  excerpt: string
  citation: {
    messageId: string
    sentAt: string
  }
}

export class SearchError extends Error {
  public readonly code: 'SEARCH_QUERY_REQUIRED' | 'SEARCH_RESULT_INVALID'

  constructor(code: 'SEARCH_QUERY_REQUIRED' | 'SEARCH_RESULT_INVALID') {
    super(code)
    this.name = 'SearchError'
    this.code = code
  }
}

function authorizeArchiveSearch(input: {
  actor: SearchActor
  conversations: SearchConversation[]
  managerGrant: ManagerSearchGrant | undefined
  complianceGrant: ComplianceSearchGrant | undefined
  auditReason: string | undefined
}) {
  const authorizationInput: SearchAuthorizationInput = {
    actor: input.actor,
    conversations: input.conversations
  }
  if (input.managerGrant) {
    authorizationInput.managerGrant = input.managerGrant
  }
  if (input.complianceGrant) {
    authorizationInput.complianceGrant = input.complianceGrant
  }
  if (input.auditReason !== undefined) {
    authorizationInput.auditReason = input.auditReason
  }
  return authorizeSearch(authorizationInput)
}

export async function searchArchive(dependencies: ArchiveSearchDependencies): Promise<SearchResult[]> {
  const query = dependencies.query.trim()
  if (!query) {
    throw new SearchError('SEARCH_QUERY_REQUIRED')
  }

  const conversations = await dependencies.repository.listConversations()
  const scope = authorizeArchiveSearch({
    actor: dependencies.actor,
    conversations,
    managerGrant: dependencies.managerGrant,
    complianceGrant: dependencies.complianceGrant,
    auditReason: dependencies.auditReason
  })
  const candidates = await dependencies.repository.searchCandidates({
    conversationIds: scope.conversationIds,
    query
  })
  const lowerQuery = query.toLocaleLowerCase()
  const results = candidates.flatMap((candidate): SearchResult[] => {
    const payload = decryptJson<{ content?: unknown }>(candidate.encryptedPayload, dependencies.dataKey)
    if (typeof payload.content !== 'string') {
      throw new SearchError('SEARCH_RESULT_INVALID')
    }
    if (!payload.content.toLocaleLowerCase().includes(lowerQuery)) {
      return []
    }
    return [{
      messageId: candidate.messageId,
      conversationId: candidate.conversationId,
      sentAt: candidate.sentAt,
      excerpt: payload.content.slice(0, 280),
      citation: { messageId: candidate.messageId, sentAt: candidate.sentAt }
    }]
  })

  const auditEvent: SearchAuditEvent = {
    action: 'search',
    outcome: 'allowed',
    actorId: dependencies.actor.id,
    count: results.length
  }
  if (dependencies.auditReason?.trim()) {
    auditEvent.reasonDigest = createHash('sha256').update(dependencies.auditReason, 'utf8').digest('hex')
  }
  await dependencies.audit.append(auditEvent)
  return results
}

export interface TodoDraftRepository {
  listConversations(): Promise<SearchConversation[]>
  getSelectedMessages(messageIds: string[]): Promise<SearchCandidate[]>
}

export interface TodoDraftAuditEvent {
  action: 'todo_draft'
  outcome: 'allowed'
  actorId: string
  count: number
  reasonDigest?: string
}

export interface TodoDraftAuditSink {
  append(event: TodoDraftAuditEvent): Promise<void> | void
}

export interface ArchiveTodoDraftDependencies {
  actor: SearchActor
  selectedMessageIds: string[]
  auditReason?: string
  managerGrant?: ManagerSearchGrant
  complianceGrant?: ComplianceSearchGrant
  dataKey: Uint8Array
  repository: TodoDraftRepository
  audit: TodoDraftAuditSink
}

export class TodoDraftError extends Error {
  public readonly code: 'TODO_SOURCE_FORBIDDEN' | 'TODO_SOURCE_INVALID'

  constructor(code: 'TODO_SOURCE_FORBIDDEN' | 'TODO_SOURCE_INVALID') {
    super(code)
    this.name = 'TodoDraftError'
    this.code = code
  }
}

export async function draftArchiveTodos(
  dependencies: ArchiveTodoDraftDependencies
): Promise<TodoDraft> {
  const conversations = await dependencies.repository.listConversations()
  const scope = authorizeArchiveSearch({
    actor: dependencies.actor,
    conversations,
    managerGrant: dependencies.managerGrant,
    complianceGrant: dependencies.complianceGrant,
    auditReason: dependencies.auditReason
  })
  const permittedConversationIds = new Set(scope.conversationIds)
  const selected = await dependencies.repository.getSelectedMessages(dependencies.selectedMessageIds)

  if (
    selected.length !== dependencies.selectedMessageIds.length ||
    selected.some((message) => !permittedConversationIds.has(message.conversationId))
  ) {
    throw new TodoDraftError('TODO_SOURCE_FORBIDDEN')
  }

  const messages = selected.map((message) => {
    const payload = decryptJson<{ content?: unknown }>(message.encryptedPayload, dependencies.dataKey)
    if (typeof payload.content !== 'string') {
      throw new TodoDraftError('TODO_SOURCE_INVALID')
    }
    return { id: message.messageId, sentAt: message.sentAt, content: payload.content }
  })
  const draft = draftTodos(messages)

  const auditEvent: TodoDraftAuditEvent = {
    action: 'todo_draft',
    outcome: 'allowed',
    actorId: dependencies.actor.id,
    count: draft.items.length
  }
  if (dependencies.auditReason?.trim()) {
    auditEvent.reasonDigest = createHash('sha256').update(dependencies.auditReason, 'utf8').digest('hex')
  }
  await dependencies.audit.append(auditEvent)
  return draft
}

export type ApiPrincipal =
  | { kind: 'actor'; actor: SearchActor }
  | { kind: 'sync' }

export interface ArchiveApiRequest {
  method: 'POST' | 'GET'
  path: string
  token?: string
  body?: Record<string, unknown>
}

export interface ArchiveApiResponse {
  status: number
  body: Record<string, unknown>
}

export interface ArchiveApiDependencies {
  dataKey: Uint8Array
  authenticate(token: string | undefined): Promise<ApiPrincipal | null>
  searchRepository: ArchiveSearchRepository
  todoRepository: TodoDraftRepository
  audit: {
    append(event: SearchAuditEvent | TodoDraftAuditEvent): Promise<void> | void
  }
  sync?: () => Promise<{ processed: number; cursor: number }>
}

function apiError(status: number, code: string): ArchiveApiResponse {
  return { status, body: { error: { code } } }
}

function optionalAuditReason(body: Record<string, unknown> | undefined): string | undefined {
  return typeof body?.auditReason === 'string' ? body.auditReason : undefined
}

export function createArchiveApi(dependencies: ArchiveApiDependencies): {
  handle(request: ArchiveApiRequest): Promise<ArchiveApiResponse>
} {
  return {
    async handle(request): Promise<ArchiveApiResponse> {
      if (request.method === 'GET' && request.path === '/healthz') {
        return { status: 200, body: { status: 'ok' } }
      }

      const principal = await dependencies.authenticate(request.token)
      if (!principal) {
        return apiError(401, 'AUTH_INVALID_TOKEN')
      }
      if (principal.kind === 'sync') {
        if (request.method === 'POST' && request.path === '/v1/admin/sync' && dependencies.sync) {
          const result = await dependencies.sync()
          return { status: 200, body: { sync: result } }
        }
        return apiError(403, 'AUTH_FORBIDDEN')
      }
      if (principal.kind !== 'actor') {
        return apiError(403, 'AUTH_FORBIDDEN')
      }

      try {
        if (request.method === 'POST' && request.path === '/v1/search') {
          if (typeof request.body?.query !== 'string') {
            return apiError(400, 'REQUEST_INVALID')
          }
          const input: ArchiveSearchDependencies = {
            actor: principal.actor,
            query: request.body.query,
            dataKey: dependencies.dataKey,
            repository: dependencies.searchRepository,
            audit: dependencies.audit
          }
          const auditReason = optionalAuditReason(request.body)
          if (auditReason !== undefined) {
            input.auditReason = auditReason
          }
          const results = await searchArchive(input)
          return { status: 200, body: { results } }
        }

        if (request.method === 'POST' && request.path === '/v1/todo-drafts') {
          if (!Array.isArray(request.body?.selectedMessageIds) || !request.body.selectedMessageIds.every((id) => typeof id === 'string')) {
            return apiError(400, 'REQUEST_INVALID')
          }
          const input: ArchiveTodoDraftDependencies = {
            actor: principal.actor,
            selectedMessageIds: request.body.selectedMessageIds,
            dataKey: dependencies.dataKey,
            repository: dependencies.todoRepository,
            audit: dependencies.audit
          }
          const auditReason = optionalAuditReason(request.body)
          if (auditReason !== undefined) {
            input.auditReason = auditReason
          }
          const draft = await draftArchiveTodos(input)
          return { status: 200, body: { draft } }
        }

        return apiError(404, 'ROUTE_NOT_FOUND')
      } catch (error) {
        if (error instanceof Error && error.message === 'POLICY_REASON_REQUIRED') {
          return apiError(400, 'POLICY_REASON_REQUIRED')
        }
        if (error instanceof Error && error.message === 'TODO_SOURCE_FORBIDDEN') {
          return apiError(403, 'AUTH_FORBIDDEN')
        }
        return apiError(503, 'ARCHIVE_SERVICE_UNAVAILABLE')
      }
    }
  }
}

interface ArchiveApiHandler {
  handle(request: ArchiveApiRequest): Promise<ArchiveApiResponse>
}

function bearerToken(request: IncomingMessage): string | undefined {
  const authorization = request.headers.authorization
  if (!authorization?.startsWith('Bearer ')) {
    return undefined
  }
  const token = authorization.slice('Bearer '.length).trim()
  return token || undefined
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.byteLength
    if (size > 64 * 1024) {
      throw new Error('REQUEST_BODY_TOO_LARGE')
    }
    chunks.push(buffer)
  }
  if (chunks.length === 0) {
    return undefined
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('REQUEST_INVALID')
  }
  return parsed as Record<string, unknown>
}

function sendJson(response: ServerResponse, apiResponse: ArchiveApiResponse): void {
  response.writeHead(apiResponse.status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  })
  response.end(JSON.stringify(apiResponse.body))
}

export function createArchiveHttpServer(api: ArchiveApiHandler): Server {
  return createServer(async (request, response) => {
    try {
      const method = request.method === 'GET' ? 'GET' : 'POST'
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      const body = method === 'POST' ? await readJsonBody(request) : undefined
      const apiRequest: ArchiveApiRequest = { method, path }
      const token = bearerToken(request)
      if (token !== undefined) {
        apiRequest.token = token
      }
      if (body !== undefined) {
        apiRequest.body = body
      }
      const apiResponse = await api.handle(apiRequest)
      sendJson(response, apiResponse)
    } catch (error) {
      const code = error instanceof Error && error.message === 'REQUEST_BODY_TOO_LARGE'
        ? 'REQUEST_BODY_TOO_LARGE'
        : 'REQUEST_INVALID'
      sendJson(response, apiError(400, code))
    }
  })
}

type PostgresPool = Pick<Pool, 'query' | 'connect'>

function parseEncryptedPayload(value: unknown): EncryptedJson {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as { version?: unknown }).version !== 1 ||
    typeof (parsed as { keyId?: unknown }).keyId !== 'string' ||
    typeof (parsed as { iv?: unknown }).iv !== 'string' ||
    typeof (parsed as { ciphertext?: unknown }).ciphertext !== 'string' ||
    typeof (parsed as { tag?: unknown }).tag !== 'string'
  ) {
    throw new Error('CRYPTO_CIPHERTEXT_INVALID')
  }
  return parsed as EncryptedJson
}

export class PostgresArchiveRepository implements SyncRepository, ArchiveSearchRepository, TodoDraftRepository {
  private readonly pool: PostgresPool
  private readonly tenantId: string

  constructor(pool: PostgresPool, tenantId: string) {
    this.pool = pool
    this.tenantId = tenantId
  }

  async getCursor(): Promise<number> {
    const result = await this.pool.query<{ last_committed_seq: string | number }>(
      'SELECT last_committed_seq FROM sync_cursors WHERE tenant_id = $1',
      [this.tenantId]
    )
    return Number(result.rows[0]?.last_committed_seq ?? 0)
  }

  async commit(entry: PersistedArchiveMessage): Promise<void> {
    if (entry.tenantId !== this.tenantId) {
      throw new Error('TENANT_MISMATCH')
    }
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO conversations (tenant_id, conversation_id, kind)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, conversation_id) DO NOTHING`,
        [entry.tenantId, entry.conversationId, entry.conversationKind]
      )
      await client.query(
        `INSERT INTO conversation_participants (tenant_id, conversation_id, actor_id)
         SELECT $1, $2, participant_id
         FROM unnest($3::text[]) AS participant_id
         ON CONFLICT (tenant_id, conversation_id, actor_id) DO NOTHING`,
        [entry.tenantId, entry.conversationId, entry.participantIds]
      )
      await client.query(
        `INSERT INTO archive_messages
          (tenant_id, source_message_id, source_seq, conversation_id, participant_ids, sent_at, encrypted_payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (tenant_id, source_message_id) DO NOTHING`,
        [
          entry.tenantId,
          entry.messageId,
          entry.seq,
          entry.conversationId,
          entry.participantIds,
          entry.sentAt,
          JSON.stringify(entry.encryptedPayload)
        ]
      )
      await client.query(
        `INSERT INTO sync_cursors (tenant_id, last_committed_seq, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE
         SET last_committed_seq = GREATEST(sync_cursors.last_committed_seq, EXCLUDED.last_committed_seq),
             updated_at = now()`,
        [entry.tenantId, entry.seq]
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async listConversations(): Promise<SearchConversation[]> {
    const result = await this.pool.query<{
      id: string
      participant_ids: string[]
      department_ids: string[] | null
    }>(
      `SELECT c.conversation_id AS id,
              COALESCE(array_agg(p.actor_id) FILTER (WHERE p.actor_id IS NOT NULL), '{}') AS participant_ids,
              c.department_ids
       FROM conversations c
       LEFT JOIN conversation_participants p
         ON p.tenant_id = c.tenant_id AND p.conversation_id = c.conversation_id
       WHERE c.tenant_id = $1
       GROUP BY c.conversation_id, c.department_ids`,
      [this.tenantId]
    )
    return result.rows.map((row) => {
      const conversation: SearchConversation = { id: row.id, participantIds: row.participant_ids }
      if (row.department_ids) {
        conversation.departmentIds = row.department_ids
      }
      return conversation
    })
  }

  async searchCandidates(request: { conversationIds: string[]; query: string }): Promise<SearchCandidate[]> {
    if (request.conversationIds.length === 0) {
      return []
    }
    const result = await this.pool.query<{
      source_message_id: string
      conversation_id: string
      sent_at: string
      encrypted_payload: unknown
    }>(
      `SELECT source_message_id, conversation_id, sent_at, encrypted_payload
       FROM archive_messages
       WHERE tenant_id = $1 AND conversation_id = ANY($2::text[])
       ORDER BY sent_at DESC
       LIMIT 200`,
      [this.tenantId, request.conversationIds]
    )
    return result.rows.map((row) => ({
      messageId: row.source_message_id,
      conversationId: row.conversation_id,
      sentAt: new Date(row.sent_at).toISOString(),
      encryptedPayload: parseEncryptedPayload(row.encrypted_payload)
    }))
  }

  async getSelectedMessages(messageIds: string[]): Promise<SearchCandidate[]> {
    if (messageIds.length === 0) {
      return []
    }
    const result = await this.pool.query<{
      source_message_id: string
      conversation_id: string
      sent_at: string
      encrypted_payload: unknown
    }>(
      `SELECT source_message_id, conversation_id, sent_at, encrypted_payload
       FROM archive_messages
       WHERE tenant_id = $1 AND source_message_id = ANY($2::text[])`,
      [this.tenantId, messageIds]
    )
    return result.rows.map((row) => ({
      messageId: row.source_message_id,
      conversationId: row.conversation_id,
      sentAt: new Date(row.sent_at).toISOString(),
      encryptedPayload: parseEncryptedPayload(row.encrypted_payload)
    }))
  }

  async hasEffectiveConsent(input: {
    tenantId: string
    externalParticipantIds: string[]
    sentAt: string
  }): Promise<boolean> {
    if (input.tenantId !== this.tenantId || input.externalParticipantIds.length === 0) {
      return false
    }
    const result = await this.pool.query<{ consent_count: string | number }>(
      `SELECT COUNT(DISTINCT external_user_id) AS consent_count
       FROM external_archive_consents
       WHERE tenant_id = $1
         AND external_user_id = ANY($2::text[])
         AND effective_at <= $3::timestamptz
         AND (revoked_at IS NULL OR revoked_at > $3::timestamptz)`,
      [this.tenantId, input.externalParticipantIds, input.sentAt]
    )
    return Number(result.rows[0]?.consent_count ?? 0) === input.externalParticipantIds.length
  }
}

type PersistedAuditInput = SyncAuditEvent | SearchAuditEvent | TodoDraftAuditEvent

export class PostgresAuditSink implements SyncAuditSink, SearchAuditSink, TodoDraftAuditSink {
  private readonly pool: PostgresPool
  private readonly tenantId: string
  private readonly auditKey: Uint8Array

  constructor(pool: PostgresPool, tenantId: string, auditKey: Uint8Array) {
    this.pool = pool
    this.tenantId = tenantId
    this.auditKey = auditKey
  }

  async append(event: PersistedAuditInput): Promise<void> {
    const actorId = 'actorId' in event ? event.actorId : 'sync-service'
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        'INSERT INTO audit_chain_heads (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING',
        [this.tenantId]
      )
      const head = await client.query<{ last_hash: string | null }>(
        'SELECT last_hash FROM audit_chain_heads WHERE tenant_id = $1 FOR UPDATE',
        [this.tenantId]
      )
      const previousHash = head.rows[0]?.last_hash ?? null
      const previous = previousHash ? ({ hash: previousHash } as AuditEvent) : undefined
      const auditEvent = appendAuditEvent(previous, {
        id: randomUUID(),
        at: new Date().toISOString(),
        actorId,
        action: event.action,
        outcome: event.outcome
      }, this.auditKey)
      const reasonDigest = 'reasonDigest' in event ? event.reasonDigest ?? null : null
      await client.query(
        `INSERT INTO audit_events
          (tenant_id, event_id, occurred_at, actor_id, action, outcome, result_count, reason_digest, previous_hash, event_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          this.tenantId,
          auditEvent.id,
          auditEvent.at,
          auditEvent.actorId,
          auditEvent.action,
          auditEvent.outcome,
          event.count,
          reasonDigest,
          auditEvent.previousHash,
          auditEvent.hash
        ]
      )
      await client.query(
        'UPDATE audit_chain_heads SET last_hash = $2, updated_at = now() WHERE tenant_id = $1',
        [this.tenantId, auditEvent.hash]
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
}
