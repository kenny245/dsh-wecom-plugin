# Progress Log

## 2026-08-14

- Created the persistent plan, research log, and progress log before project
  scaffolding.
- Inspected the otherwise empty project directory (`outputs/`, `work/` only).
- Confirmed DSH's Cordis plugin-first architecture and Node/pnpm baseline from
  upstream documentation.
- Researched the archive SDK flow: sequence cursor, `msgid` deduplication,
  RSA-encrypted per-message key, and SDK decryption.
- Next: write the concrete architecture/design document and initialize the
  local repository after confirming the plan's scope against the approved
  delegated brief.
- Wrote `docs/architecture.md` and `docs/threat-model.md`. The selected
  adapter boundary keeps the official SDK, private key, and plaintext inside
  the customer deployment while retaining real incremental ingestion.
- The initial combined documentation patch had an invalid line prefix; it was
  corrected by creating `docs/` and applying smaller patches.
- Phase 1 is complete. Next: initialize the local repository and add failing
  executable contract tests before production source.
- Initialized the local repository. The requested `codex/dsh-wecom-plugin-mvp`
  branch could not be selected because Git could not create `HEAD.lock`; no
  branch has been created yet, so the switch will be retried safely after the
  first commit.
- Node 24.11.0 is available. PowerShell's execution policy blocks `npm.ps1`,
  so all package commands will use their `.cmd` shims.
- Browser safety checks rejected the GitHub tree API URL. The existing upstream
  documentation and approved `name`/`apply` requirement are sufficient for the
  independent package; installation/typechecking will verify the Cordis types.
- Added pnpm/TypeScript workspace configuration and the initial domain package
  test harness.
- TDD red/green evidence: the employee-scope test failed because
  `authorizeSearch` was absent, then passed; the manager and compliance grant
  tests each failed with an empty scope, then passed after the minimal policy
  branch; the required compliance-reason test failed with a missing exception,
  then passed. The encrypted-record test failed because encrypt/decrypt APIs
  were absent, then passed after AES-256-GCM envelope implementation.
- Next: add audit-chain and consent/todo contracts, then move to service
  ingestion and search orchestration.
- Implemented the service composition: local SDK adapter contract, RSA key
  resolver, PostgreSQL encrypted repository and consent lookup, HMAC audit sink,
  authenticated HTTP API, scheduled/admin incremental sync, and Cordis plugin.
- Added migration, container/deployment assets, CI, license, contributor and
  security documentation.
- Final validation passed: frozen install, typecheck, 20 tests, build, staged
  whitespace check, and credential-pattern scan. Committed the local result as
  `2fb0276` on `codex/dsh-wecom-plugin-mvp`; no remote exists.
- GitHub CLI is authenticated as `kenny245` with `repo`/`workflow` scopes, but
  `omdsh-dev` membership verification requires unavailable `admin:org` scope.
  Publication awaits an organization owner confirming or granting repository-
  creation permission.

## 2026-08-14 — Community submission package (complete)

- Applying the required omdsh-dev/community submission fields to the README and
  a GitHub Discussion draft.
- Repository URL and maintainer identity are intentionally represented by
  explicit replacement placeholders until the organization confirms them.
- Added `docs/community-submission-draft.md` with the post title `[Plugin] DSH
  WeCom Archive Search`, source-install/usage guidance, license/copyright,
  maintenance, risk, and compatibility sections.
- Re-ran `pnpm run check` (typecheck plus 20 tests) and `pnpm run build`; both
  passed.
- Created and published the public personal repository
  `kenny245/dsh-wecom-plugin`; `codex/dsh-wecom-plugin-mvp` is the default
  branch. The repository URL is now recorded in the community submission draft
  and README. Remote branch head, public visibility, origin URL, and local
  worktree were verified after the documentation push.

## 2026-08-14 — Copy-ready community submission artifact (complete)

- Added `docs/community-submission-copy-ready.md`, containing only the GitHub
  Discussion title/body Markdown with public repository and LICENSE links.
- Retained only concise, editable maintainer, contact, and copyright-confirmation
  placeholders; excluded draft checklist and posting instructions.
- Updated the README to link the copy-ready artifact and to state that source is
  public while package-registry publication has not occurred.
- Static documentation validation confirmed required links/placeholders and the
  absence of draft-only text; `git diff --check` passed.
