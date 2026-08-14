# Threat Model and Security Controls

## Assets

- decrypted archived-message content and metadata;
- WeCom archive `corpId`/secret and official SDK session;
- RSA private-key versions and service data-encryption keys;
- actor identities, team/consent grants, and audit event integrity;
- search/todo result data returned to DSH.

## Trust zones

1. **DSH host:** untrusted for archive secrets and authorization decisions;
   receives a scoped response only.
2. **Archive service:** policy enforcement point and plaintext-processing zone.
3. **Local adapter + WeCom SDK:** customer-controlled trusted integration
   process; accessible only privately by the archive service.
4. **PostgreSQL:** storage zone; encrypted archive payloads and protected
   administrative metadata only.
5. **Operator/KMS environment:** injects private/data keys outside Git and
   application configuration files.

## Principal threats and mitigations

| Threat | Control |
| --- | --- |
| DSH plugin is compromised | No archive credentials/private keys in plugin; service authenticates independently; response is minimized. |
| Caller claims a privileged role | Roles and grants resolve server-side from verified identity; requests have no role field. |
| Compliance search is abused | Cross-department scope requires grant and reason; audit event includes scope, reason digest, result count, and actor. |
| External content lacks consent | Ingestion requires an effective consent record for external conversations; service rejects records otherwise. |
| Key rotation breaks old record | Every record carries a key version/key ID; missing version fails sync/read explicitly rather than silently returning partial data. |
| Database exfiltration | Message payloads use authenticated AES-GCM encryption; keys remain outside PostgreSQL. |
| Audit log is changed | Each append records predecessor hash plus canonical digest; verification exposes tampering/gaps. |
| Failed sync skips data | Cursor commits only with the record transaction; failures preserve old cursor. |
| Logs leak content/secrets | Structured log allowlist and redacted error mapping; tests assert common sensitive terms do not appear in plugin output. |
| Search endpoint is abused for bulk export | Policy scope first, bounded result/page limits, capped excerpts, rate-limit hook, and audit for every query. |

## Deployment requirements

- HTTPS/mTLS inside the customer network; loopback or Unix-socket adapter only.
- Separate service and database accounts with least-privilege roles.
- Secrets injected by a secret manager or protected environment; never mounted
  in the repository or logged by process startup.
- Database volume encryption and encrypted backup policy are mandatory.
- Customer retention, legal hold, consent, and access-grant policy must be
  documented before enabling production sync.
- Operators must monitor `SYNC_*`, `CRYPTO_*`, and audit-chain failures; these
  are availability/security incidents, not recoverable warnings.
