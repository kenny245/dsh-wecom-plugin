import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

export type ArchiveRole = 'employee' | 'manager' | 'compliance_admin'

export interface SearchActor {
  id: string
  role: ArchiveRole
}

export interface SearchConversation {
  id: string
  participantIds: readonly string[]
  departmentIds?: readonly string[]
}

export interface ManagerSearchGrant {
  granteeId: string
  subjectIds: readonly string[]
  expiresAt: string
}

export interface ComplianceSearchGrant {
  granteeId: string
  departmentIds: readonly string[]
  expiresAt: string
}

export interface SearchAuthorizationInput {
  actor: SearchActor
  conversations: readonly SearchConversation[]
  managerGrant?: ManagerSearchGrant
  complianceGrant?: ComplianceSearchGrant
  auditReason?: string
}

export interface SearchScope {
  conversationIds: string[]
  requiresAuditReason: boolean
}

export class PolicyError extends Error {
  constructor(code: 'POLICY_REASON_REQUIRED' | 'POLICY_EXTERNAL_CONSENT_REQUIRED') {
    super(code)
    this.name = 'PolicyError'
  }
}

export interface ArchiveEligibilityInput {
  conversationKind: 'internal' | 'group' | 'external'
  externalArchiveConsent: boolean
}

export function assertArchiveEligibility(input: ArchiveEligibilityInput): void {
  if (input.conversationKind === 'external' && !input.externalArchiveConsent) {
    throw new PolicyError('POLICY_EXTERNAL_CONSENT_REQUIRED')
  }
}

export interface EncryptedJson {
  version: 1
  keyId: string
  iv: string
  ciphertext: string
  tag: string
}

export class CryptoError extends Error {
  constructor(code: 'CRYPTO_KEY_INVALID' | 'CRYPTO_CIPHERTEXT_INVALID') {
    super(code)
    this.name = 'CryptoError'
  }
}

function assertDataKey(key: Uint8Array): void {
  if (key.byteLength !== 32) {
    throw new CryptoError('CRYPTO_KEY_INVALID')
  }
}

export function encryptJson(value: unknown, key: Uint8Array, keyId: string): EncryptedJson {
  assertDataKey(key)
  if (!keyId.trim()) {
    throw new CryptoError('CRYPTO_KEY_INVALID')
  }

  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])

  return {
    version: 1,
    keyId,
    iv: iv.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  }
}

export function decryptJson<T>(encrypted: EncryptedJson, key: Uint8Array): T {
  assertDataKey(key)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'))
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
      decipher.final()
    ])
    return JSON.parse(plaintext.toString('utf8')) as T
  } catch {
    throw new CryptoError('CRYPTO_CIPHERTEXT_INVALID')
  }
}

export interface AuditEventInput {
  id: string
  at: string
  actorId: string
  action: 'search' | 'todo_draft' | 'sync' | 'sync_failure'
  outcome: 'allowed' | 'denied' | 'failed'
}

export interface AuditEvent extends AuditEventInput {
  previousHash: string | null
  hash: string
}

function auditPayload(event: Omit<AuditEvent, 'hash'>): string {
  return JSON.stringify({
    id: event.id,
    at: event.at,
    actorId: event.actorId,
    action: event.action,
    outcome: event.outcome,
    previousHash: event.previousHash
  })
}

function auditHash(event: Omit<AuditEvent, 'hash'>, auditKey: Uint8Array): string {
  assertDataKey(auditKey)
  return createHmac('sha256', auditKey).update(auditPayload(event), 'utf8').digest('hex')
}

export function appendAuditEvent(
  previous: AuditEvent | undefined,
  input: AuditEventInput,
  auditKey: Uint8Array
): AuditEvent {
  const eventWithoutHash = { ...input, previousHash: previous?.hash ?? null }
  return { ...eventWithoutHash, hash: auditHash(eventWithoutHash, auditKey) }
}

export function verifyAuditChain(events: readonly AuditEvent[], auditKey: Uint8Array): boolean {
  let previousHash: string | null = null
  for (const event of events) {
    if (event.previousHash !== previousHash) {
      return false
    }
    const { hash: ignoredHash, ...eventWithoutHash } = event
    if (auditHash(eventWithoutHash, auditKey) !== event.hash) {
      return false
    }
    previousHash = event.hash
  }
  return true
}

export interface DraftSourceMessage {
  id: string
  sentAt: string
  content: string
}

export interface TodoDraftItem {
  task: string
  assignee: string | null
  deadline: string | null
  sources: Array<{ messageId: string; sentAt: string }>
  confirmation: 'high' | 'medium' | 'low'
  uncertainties: string[]
}

export interface TodoDraft {
  items: TodoDraftItem[]
}

const explicitTodoPattern = /^([A-Z][A-Za-z .'-]*) will (.+?) by (\d{4}-\d{2}-\d{2})\.?$/

export function draftTodos(messages: readonly DraftSourceMessage[]): TodoDraft {
  const items = messages.flatMap((message): TodoDraftItem[] => {
    const match = explicitTodoPattern.exec(message.content.trim())
    if (!match) {
      return []
    }

    const [, assignee, task, deadline] = match
    if (!assignee || !task || !deadline) {
      return []
    }

    return [{
      task,
      assignee,
      deadline,
      sources: [{ messageId: message.id, sentAt: message.sentAt }],
      confirmation: 'high',
      uncertainties: []
    }]
  })

  return { items }
}

export function authorizeSearch(input: SearchAuthorizationInput): SearchScope {
  if (input.actor.role === 'employee') {
    return {
      conversationIds: input.conversations
        .filter((conversation) => conversation.participantIds.includes(input.actor.id))
        .map((conversation) => conversation.id),
      requiresAuditReason: false
    }
  }

  if (input.actor.role === 'manager') {
    const grant = input.managerGrant
    if (
      !grant ||
      grant.granteeId !== input.actor.id ||
      Number.isNaN(Date.parse(grant.expiresAt)) ||
      Date.parse(grant.expiresAt) <= Date.now()
    ) {
      return { conversationIds: [], requiresAuditReason: false }
    }

    const subjectIds = new Set(grant.subjectIds)
    return {
      conversationIds: input.conversations
        .filter((conversation) => conversation.participantIds.some((id) => subjectIds.has(id)))
        .map((conversation) => conversation.id),
      requiresAuditReason: false
    }
  }

  if (!input.auditReason?.trim()) {
    throw new PolicyError('POLICY_REASON_REQUIRED')
  }

  const grant = input.complianceGrant
  if (
    !grant ||
    grant.granteeId !== input.actor.id ||
    Number.isNaN(Date.parse(grant.expiresAt)) ||
    Date.parse(grant.expiresAt) <= Date.now()
  ) {
    return { conversationIds: [], requiresAuditReason: true }
  }

  const departmentIds = new Set(grant.departmentIds)
  return {
    conversationIds: input.conversations
      .filter((conversation) => conversation.departmentIds?.some((id) => departmentIds.has(id)))
      .map((conversation) => conversation.id),
    requiresAuditReason: true
  }
}
