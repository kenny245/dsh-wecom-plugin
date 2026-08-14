# DSH WeCom Archive Search

Self-hosted TypeScript service plus native Cordis plugin for compliant WeCom
Conversation Content Archive search and cited todo drafts.

## Scope

- Authorized search and todo drafts only; no messages, task creation, media
  download, MCP adapter, hosted control plane, or archive export.
- The DSH plugin exports native `name` / `apply` and exposes only `search` and
  `draftTodos`. It never ingests, decrypts, or stores WeCom archives.
- The customer deployment keeps all WeCom credentials, RSA private keys,
  plaintext, and encryption keys. The official Finance SDK is a local sidecar
  dependency and is not redistributed here.

## Controls

- Employee: participating archived conversations only.
- Manager: active permitted-team grant only.
- Compliance admin: active departmental grant and an audit reason.
- External conversation: server-side effective-consent lookup required.
- AES-256-GCM encrypted message payloads, versioned data keys, cursor-safe sync,
  and HMAC-linked audit events.

Read [architecture](docs/architecture.md), [threat model](docs/threat-model.md),
and [deployment](docs/deployment.md) before deploying.

## Development

Requires Node 22.19+, Corepack/pnpm, PostgreSQL, and a customer-local WeCom SDK
sidecar.

```sh
corepack enable
pnpm install
psql "$DATABASE_URL" -f infra/postgres/migrations/001_initial.sql
cp .env.example .env
pnpm run check
pnpm --filter @omdsh/wecom-archive-service start
```

Never put real secrets in `.env.example`, Docker Compose, committed config, or
issues. The intended publication target is `omdsh-dev/dsh-wecom-plugin`.

## Cordis wiring

```ts
import wecomArchive from '@omdsh/dsh-wecom-plugin'

ctx.plugin(wecomArchive, {
  serviceUrl: 'https://archive.internal.example',
  audience: 'dsh-wecom-archive',
  timeoutMs: 3000,
  serviceToken: process.env.DSH_WECOM_PLUGIN_TOKEN!
})
```

The backend resolves the actor identity from the token; request payloads cannot
select a role.

## Checks

```sh
pnpm run typecheck
pnpm run test
pnpm run build
```

MIT. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
