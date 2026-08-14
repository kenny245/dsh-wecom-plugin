# DSH WeCom Archive Search MVP — Implementation Plan

## Goal

Create an open-source TypeScript/Node.js monorepo that packages a native Cordis
DSH plugin and a self-hosted, fail-closed WeCom Conversation Content Archive
service. The MVP searches only authorized archived chats and produces todo
drafts; it never sends messages or creates tasks.

## Approved design constraints

- The delegated product brief is the approved design baseline; no UI is in
  scope, so a visual-design review is unnecessary.
- A `pnpm` workspace will contain a plugin package, service package, and shared
  domain package. Node 22+ is the baseline.
- The backend is the only component that sees archive plaintext, private keys,
  or WeCom credentials. The DSH plugin only sends authenticated requests to it.
- PostgreSQL is the durable self-hosted store. The MVP uses a bounded encrypted
  candidate scan after authorization; a provider interface keeps later indexing
  and hosted search possible without changing authorization semantics.
- The WeCom official C SDK is isolated behind a local sidecar adapter contract.
  The service provides polling, per-message RSA unwrap + SDK decrypt orchestration,
  encrypted persistence, cursor advancement, and explicit failures. It will not
  claim to ship the proprietary SDK or accept a plaintext archive import as a
  production fallback.
- A deterministic todo-draft extractor is included for the MVP, with an
  injectable future LLM extractor. It only emits a draft and source citations.

## Phases

### Phase 1 — Research, product boundary, and repository design
Status: complete

1. Inspect the empty workspace and upstream DSH documentation.
2. Record external findings separately from this plan.
3. Produce an architecture and threat-model document covering allowed users,
   data flow, encryption, audit events, error taxonomy, and non-goals.
4. Initialize a local Git repository only after the design files are complete;
   do not publish or configure a GitHub remote.

### Phase 2 — Workspace and executable contract tests
Status: complete

1. Create `pnpm-workspace.yaml`, TypeScript composite configuration, package
   manifests, formatting/linting configuration, and no-secret `.gitignore`.
2. Add Node test-runner tests for the domain contract before production source:
   RBAC scope calculation, search authorization, encrypted-record roundtrip,
   audit-chain tamper detection, sync cursor behavior, and todo citation rules.
3. Run each new test suite and record its expected initial failure (red phase).

### Phase 3 — Shared domain and compliance core
Status: complete

1. Implement typed identities, conversation membership, archival-consent state,
   normalized messages, citations, and RFC 7807-like error codes.
2. Implement explicit roles: employee, manager, and compliance admin. The
   policy accepts membership/team/delegation grants and requires a nonempty
   audit reason for cross-department access.
3. Implement envelope encryption with AES-256-GCM, a key identifier, and
   versioned ciphertext; decryption is impossible without the server key.
4. Implement append-only tamper-evident audit hash chaining and verification.
5. Implement deterministic draft generation with confidence/uncertainty and
   source message IDs; prohibit task creation and send operations in types.

### Phase 4 — Service persistence, ingestion, and HTTP API
Status: complete

1. Add PostgreSQL migrations for users, memberships, conversations,
   participants, encrypted archive messages, sync cursors, grants, and audit
   events. Enforce tenant and message-id uniqueness.
2. Implement a repository layer that decrypts only after authorization and
   returns capped excerpts plus citations.
3. Define a `WeComArchiveAdapter` protocol for a deployment-local sidecar that
   owns the official SDK. Implement incremental polling, key-version lookup,
   RSA PKCS#1 unwrap, decrypt invocation, normalization, deduplication, and
   transactional cursor commit. Any fetch/decrypt/index error stops the job and
   records a typed failure; no cursor advances across it.
4. Implement authenticated HTTP endpoints for health, search, todo draft, and
   admin sync. Bind actor identity from a verified service token, never request
   role declarations from callers. Validate all payloads and redact errors.
5. Add service integration tests using in-memory fakes; no test depends on
   real WeCom data or credentials.

### Phase 5 — Native DSH/Cordis plugin
Status: complete

1. Export `name` and `apply` from the package entry point, with a typed Cordis
   config schema for service URL, audience, request timeout, and client token.
2. Register stateless services/commands that call only search and todo-draft
   endpoints. Keep plugin logs, options, and errors free of plaintext chat
   content and credentials.
3. Test request construction, typed error forwarding, and a guard proving the
   plugin source contains no WeCom ingestion/private-key integration.
4. Document the Cordis config wiring and permission model.

### Phase 6 — Operational documentation and publication readiness
Status: complete (local repository)

1. Write README, architecture/security/deployment docs, environment template,
   Docker Compose for PostgreSQL and the service, licensing, contribution,
   security-reporting, and release checklist.
2. Add GitHub Actions for lockfile install, typecheck, test, build, and secret
   scan. Repository metadata will name `omdsh-dev/dsh-wecom-plugin` as the
   intended publication target, but no GitHub repository, remote, or push is
   created.
3. Run clean install, typecheck, tests, build, and static checks. Inspect the
   git diff and scan tracked files for credential-like values.
4. Commit only after validation succeeds, on `codex/dsh-wecom-plugin-mvp`.

### Phase 7 — Community submission package
Status: complete

1. [x] Record the required submission metadata in the README without inventing a
   repository URL or maintainer identity.
2. [x] Add a ready-to-post GitHub Discussion draft titled `[Plugin] DSH WeCom
   Archive Search`.
3. [x] Validate documentation references and the completed local build, then commit
   documentation only.

### Phase 8 — Authorized personal-repository publication
Status: complete

1. [x] Create the public `kenny245/dsh-wecom-plugin` repository and add it as
   the local `origin`.
2. [x] Push `codex/dsh-wecom-plugin-mvp` and make it the repository default
   branch; no initial PR is created.
3. [x] Replace the community-draft repository URL placeholder, commit/push it,
   and verify remote visibility, branch head, and clean worktree.

### Phase 9 — Copy-ready community submission artifact
Status: complete

1. [x] Add a clean, title-and-body-only Markdown artifact with public repository
   and LICENSE URLs.
2. [x] Link the copy-ready artifact from the README and correct stale publication
   wording.
3. [x] Validate, commit, push, and report the public file URL.

## Verification matrix

| Area | Required evidence |
| --- | --- |
| RBAC | Employees cannot retrieve non-participant chats; managers require a team grant; compliance searches require a reason and audit event. |
| Consent | External messages without archive-consent status are rejected during ingestion and absent from search. |
| Crypto | Plaintext records encrypt/decrypt only with the expected key; altered ciphertext fails closed. |
| Ingestion | Duplicate message IDs are idempotent; a decrypt failure retains the old cursor. |
| Audit | Altering any prior event makes chain verification fail. |
| Todo | Each draft cites selected source messages and exposes uncertainty; no writeback capability exists. |
| Plugin | It exports Cordis `name` / `apply`, does not persist plaintext, and forwards only authorized service calls. |
| Quality | Typecheck, unit tests, package build, and tracked-file secret scan all pass. |

## Known external dependency boundary

The official WeCom Finance SDK and the customer’s RSA private key are installed
and configured only by the customer. The project exposes a documented adapter
contract and intentionally fails startup/sync if that contract or its keys are
missing. This protects the stated compliance requirement while still allowing a
fully self-hosted deployment.

## Errors encountered

| Error | Attempt | Resolution |
| --- | ---: | --- |
| Upstream raw GitHub fetch cache miss | 1 | Used the rendered upstream repository/development guide and will record the convention confirmed there. |
| Initial design-doc patch malformed | 1 | Created the directory and reapplied a corrected, smaller patch. |
| `git switch -c` could not create `HEAD.lock` | 1 | Repository initialized successfully; branch switch deferred while work proceeds, then will be retried after the initial commit. |
| PowerShell blocks `npm.ps1` | 1 | Use `npm.cmd`, `pnpm.cmd`, and `corepack.cmd` for workspace commands. |
| GitHub tree API URL rejected by browser safety checks | 1 | The upstream README/development guide already established the required Cordis/plugin convention; use the approved public API surface from the brief and verify against the installed package typecheck. |
| Sandboxed Git could not write `HEAD.lock` | 2 | Used an elevated, one-command `safe.directory` override to create the requested local `codex/` branch. |
| GitHub org membership check returned 404 | 1 | The active token lacks `admin:org`; local validation is complete, but an `omdsh-dev` owner must confirm/create-repository permission before publication. |

## Final local validation

- `pnpm install --frozen-lockfile` passed.
- `pnpm run check` passed: TypeScript typecheck plus 20 Node tests.
- `pnpm run build` passed.
- Staged whitespace check passed after excluding generated `*.tsbuildinfo` files.
- Credential-pattern scan found no private-key, GitHub token, or AWS access-key
  patterns outside the intentionally non-secret placeholders.
- Local root commit: `2fb0276 feat: add compliant WeCom archive search MVP` on
  `codex/dsh-wecom-plugin-mvp`; no Git remote was created.
