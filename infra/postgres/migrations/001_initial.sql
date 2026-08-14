BEGIN;

CREATE TABLE IF NOT EXISTS actors (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee', 'manager', 'compliance_admin')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, actor_id)
);

CREATE TABLE IF NOT EXISTS actor_team_memberships (
  tenant_id TEXT NOT NULL,
  manager_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, manager_id, member_id, valid_from),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES actors (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES actors (tenant_id, actor_id)
);

CREATE TABLE IF NOT EXISTS conversations (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('internal', 'group', 'external')),
  department_ids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id)
);

CREATE TABLE IF NOT EXISTS conversation_participants (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, conversation_id, actor_id),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, conversation_id)
);

CREATE TABLE IF NOT EXISTS external_archive_consents (
  tenant_id TEXT NOT NULL,
  external_user_id TEXT NOT NULL,
  consent_source TEXT NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, external_user_id, effective_at),
  CHECK (revoked_at IS NULL OR revoked_at > effective_at)
);

CREATE TABLE IF NOT EXISTS archive_messages (
  tenant_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  source_seq BIGINT NOT NULL CHECK (source_seq >= 0),
  conversation_id TEXT NOT NULL,
  participant_ids TEXT[] NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL,
  encrypted_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_message_id),
  UNIQUE (tenant_id, source_seq),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS archive_messages_authorized_lookup
  ON archive_messages (tenant_id, conversation_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS sync_cursors (
  tenant_id TEXT PRIMARY KEY,
  last_committed_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_committed_seq >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS access_grants (
  grant_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  grantee_id TEXT NOT NULL,
  grant_kind TEXT NOT NULL CHECK (grant_kind IN ('manager_team', 'compliance_department')),
  subject_ids TEXT[] NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  issued_by TEXT NOT NULL,
  CHECK (expires_at > issued_at),
  FOREIGN KEY (tenant_id, grantee_id) REFERENCES actors (tenant_id, actor_id)
);

CREATE INDEX IF NOT EXISTS access_grants_authorization_lookup
  ON access_grants (tenant_id, grantee_id, grant_kind, expires_at);

CREATE TABLE IF NOT EXISTS audit_chain_heads (
  tenant_id TEXT PRIMARY KEY,
  last_hash TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  tenant_id TEXT NOT NULL,
  event_id UUID PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'failed')),
  result_count INTEGER NOT NULL DEFAULT 0 CHECK (result_count >= 0),
  reason_digest TEXT,
  previous_hash TEXT,
  event_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_tenant_time
  ON audit_events (tenant_id, occurred_at DESC);

COMMIT;
