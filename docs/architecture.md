# Architecture: DSH WeCom Archive Search MVP

## Purpose and scope

DSH WeCom Archive Search is a self-hosted compliance tool for searching an
Enterprise WeChat (WeCom) Conversation Content Archive and producing a *draft*
of follow-up work. It is not a chat client, surveillance shortcut, outbound
automation tool, task tracker, or general-purpose archive export service.

The deployment owner must independently enable WeCom Conversation Content
Archive and configure it according to applicable law, contracts, employee
notice, and external-party consent. The project does not bypass WeCom archive
controls or manufacture consent.

## Chosen approach

Three integrations were considered:

1. A DSH plugin that calls the WeCom SDK directly. This would place archive
   credentials and decrypted chat content in the agent process, making RBAC,
   audit, and data minimization difficult to enforce. Rejected.
2. A service that distributes a Node-native binding for the official WeCom C
   SDK. This increases support and licensing risk across customer platforms.
   Rejected for the first open-source release.
3. A stateless DSH plugin plus a self-hosted service, with a customer-local
   sidecar that owns the official SDK. Selected. It establishes a testable
   compliance boundary and permits a later in-process native adapter without
   changing the search API.

## System boundary

```text
DSH / Cordis process                Customer deployment boundary
-------------------                ---------------------------------------
Cordis plugin -- mTLS/service token -> Archive service
  no plaintext                        |-- RBAC, search, todo drafts, audit
  no WeCom secrets                    |-- PostgreSQL (encrypted messages)
                                     |-- local adapter --> WeCom Finance SDK
                                     |                         |-- WeCom API
                                     |-- master data key + RSA private keys
```

The plugin receives only the minimal search/draft result. It does not retain a
conversation cache. The service must reject plugin requests that do not carry a
verified actor identity. The service never accepts a caller-declared role.

## Components

### `@omdsh/wecom-domain`

Shared types and pure business rules:

- identities, roles, team relationships, and cross-department grants;
- conversation participants and external-archive-consent eligibility;
- message normalization, source citations, limited excerpts, and error codes;
- AES-GCM envelope records and append-only audit-chain records;
- a `SearchProvider` interface with a PostgreSQL provider in the MVP;
- deterministic todo-draft extraction interface and default implementation.

It deliberately has no HTTP, database driver, Cordis, or WeCom SDK dependency.

### `@omdsh/wecom-archive-service`

The server owns all sensitive operations.

- **Authentication:** validates an operator/service token and resolves it to an
  actor server-side.
- **Authorization:** calculates the actor's permitted conversations before any
  database text predicate or decryption. An employee needs participant status;
  a manager needs an active team grant; a compliance administrator needs an
  active, scoped grant plus a nonblank reason for a cross-department request.
- **Ingestion:** polls a local WeCom adapter from the committed sequence
  cursor. Every source message is deduplicated by `(tenant_id, msgid)`.
- **Cryptography:** resolves the SDK message key via the customer-local RSA
  private key, invokes the adapter's SDK decrypt function, normalizes the
  plaintext, encrypts it with an AES-256-GCM data key, then writes it in a
  transaction. The data-key material comes only from process secret injection.
- **Search:** filters using the already-authorized conversation set, retrieves
  a bounded candidate set, decrypts only those candidates, caps/masks excerpts,
  returns citations, and emits an audit event. A provider interface supports a
  separately assessed protected index later.
- **Todo draft:** accepts selected message IDs already visible to the actor,
  generates a non-persistent draft, and emits its own audit event. It exposes
  task, assignee, deadline, sources, confidence, and uncertainties only.

### `@omdsh/dsh-wecom-plugin`

The native DSH plugin exports `name` and `apply`. `apply` installs a narrow
typed service that calls the backend's `search` and `todo-draft` routes over
the configured service URL. It forwards a caller context asserted by the DSH
host to a service-issued token exchange; it does not choose roles, run archive
sync, decrypt records, persist results, or call WeCom.

The supported configuration contains endpoint address, audience, timeout, and
the credential-provider reference. It does **not** contain `corpId`, archive
secret, or RSA private key.

### Customer-local WeCom adapter

The adapter wraps the official Finance SDK without redistributing it. Its
versioned loopback-only protocol supplies two operations:

- `getChatData({ afterSeq, limit, timeoutMs })` returns encrypted page records
  and the upstream response error verbatim as a typed adapter error;
- `decryptData({ randomKey, encryptedMessage })` returns exactly one JSON
  archive message or a typed decrypt error.

The service itself obtains the random key by loading the private key for the
record's `publickey_ver` from an in-memory key resolver and doing RSA PKCS#1
v1.5 decrypt. The adapter never exposes the raw long-lived private key. In a
real deployment, run the adapter over a Unix domain socket or private loopback
network with owner-only filesystem/network permissions.

## Data model

The PostgreSQL schema holds tenant-scoped rows:

- `actors` and `actor_team_memberships` identify employees and organization
  structure;
- `conversations` and `conversation_participants` identify internal, room, and
  external archive conversations and their eligible participants;
- `external_archive_consents` stores consent state, source, effective time,
  and revocation time; an external record is indexable only while eligible;
- `archive_messages` stores source sequence, source ID, type/time metadata,
  encrypted JSON, an encrypted search projection, content hash, and key ID;
- `sync_cursors` stores the last fully committed archive sequence;
- `access_grants` records manager/compliance scopes and validity;
- `audit_events` stores canonical event data, predecessor hash, and current
  HMAC/hash-chain digest.

Archive message text is never stored in clear columns, logs, migration samples,
or test fixtures. The MVP PostgreSQL provider stores encrypted payloads and
performs a bounded, authorization-filtered candidate scan before decrypting and
matching them. It is deliberately conservative; a searchable-encryption or
protected-index provider can replace it after separate assessment.

## Ingestion and cursor transaction

1. Acquire a tenant-scoped sync lock and load `last_committed_seq`.
2. Ask the adapter for up to the configured page size after that cursor.
3. For each record in sequence order, validate fields and external eligibility,
   resolve the matching private-key version, unwrap the random key, and invoke
   adapter decryption.
4. Normalize the accepted message. In a single database transaction, insert it
   idempotently, update its search projection, append an audit event, and move
   the cursor to the record's sequence.
5. If any record fails validation, consent, decryption, encryption, or index
   persistence, roll back that record transaction, emit a redacted failure
   audit event, return `SYNC_*` failure, and leave the cursor before it.

No “best effort” record skipping exists. Operators can diagnose and retry after
repairing the key, adapter, consent, or index configuration.

## RBAC rules

| Actor | Allowed scope | Additional condition |
| --- | --- | --- |
| Employee | Conversations in which the actor is an archived participant | No delegated visibility. |
| Manager | Conversations of granted direct/recursive team members | Grant contains organization scope and expiry. |
| Compliance admin | Granted departments/conversations | Cross-department request supplies a nonblank reason; reason is audited. |

All rules are tenant-scoped. A service account can perform sync but cannot use
search endpoints. Authorization executes before content selection, decryption,
draft generation, and response serialization. Search endpoints return minimal
capped excerpts, not whole-conversation dumps.

## Error contract

Errors use stable codes and a safe message; source data and secrets remain
server-side. Important categories include:

- `AUTH_INVALID_TOKEN`, `AUTH_ACTOR_NOT_FOUND`, `AUTH_FORBIDDEN`;
- `POLICY_REASON_REQUIRED`, `POLICY_EXTERNAL_CONSENT_REQUIRED`;
- `SYNC_ADAPTER_UNAVAILABLE`, `SYNC_UPSTREAM_REJECTED`,
  `SYNC_PRIVATE_KEY_VERSION_MISSING`, `SYNC_RSA_UNWRAP_FAILED`,
  `SYNC_DECRYPT_FAILED`, `SYNC_INDEX_FAILED`;
- `SEARCH_PROVIDER_UNAVAILABLE`, `CRYPTO_KEY_MISSING`,
  `CRYPTO_CIPHERTEXT_INVALID`.

The public error maps contain a correlation ID and remediation category but no
message content, token value, private-key material, upstream ciphertext, or
stack trace.

## Todo drafting

The draft generator is deliberately narrow. It accepts an ordered selected
message set after authorization. It detects explicit task phrases, assigns an
assignee only when directly stated, detects only unambiguous deadlines, and
reports lower confidence plus uncertainty when text is incomplete or
conflicting. Every item includes message citations. It does not invoke WeCom,
call a task system, or persist a work item. A future model-backed extractor
must implement the same interface and use an approved customer-local model
endpoint or explicit data-processing configuration.

## Non-goals and extension points

- No MCP server in the MVP; the search service is designed so a future MCP
  adapter can be a thin authenticated client.
- No hosted control plane, multi-tenant SaaS, or managed key custody in the
  MVP. The `SearchProvider` and identity/token interfaces are deliberately
  swappable to support a separately designed hosted offering later.
- No media-file download/indexing, automatic task creation, message sending,
  or UI beyond DSH-native interaction.
- No recovery that weakens RBAC, encryption, consent checks, or auditing.

## Test-first implementation order

The implementation starts with failing tests for the pure domain contract, then
adds minimal production code. Service components use adapter and repository
fakes for tests; actual WeCom SDK access is verified in a customer deployment
smoke procedure, never with production credentials in CI.
