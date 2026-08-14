# [Plugin] DSH WeCom Archive Search

## Plugin name and repository

- **Plugin name:** `dsh-wecom-archive`
- **Repository:** [github.com/kenny245/dsh-wecom-plugin](https://github.com/kenny245/dsh-wecom-plugin)

## What it is and its relationship to DeepSeek

DSH WeCom Archive Search is a self-hosted TypeScript/Node.js backend and native Cordis plugin for DeepSeek Harness (DSH). It lets authorized users search compliant Enterprise WeChat (WeCom) Conversation Content Archives and create reviewable todo drafts from selected conversations or messages.

It is a community integration project for DeepSeek Harness. It must not be represented as an official DeepSeek AI product without explicit approval.

## Installation and usage

This is a source-install, self-hosted MVP. In a customer-controlled environment:

```sh
git clone https://github.com/kenny245/dsh-wecom-plugin.git
cd dsh-wecom-plugin
corepack enable
pnpm install --frozen-lockfile
psql "$DATABASE_URL" -f infra/postgres/migrations/001_initial.sql
cp .env.example .env
pnpm --filter @omdsh/wecom-archive-service start
```

Configure the native Cordis plugin with the private service URL and client credential:

```ts
import wecomArchive from '@omdsh/dsh-wecom-plugin'

ctx.plugin(wecomArchive, {
  serviceUrl: 'https://archive.internal.example',
  audience: 'dsh-wecom-archive',
  timeoutMs: 3000,
  serviceToken: process.env.DSH_WECOM_PLUGIN_TOKEN!,
})
```

The plugin calls the customer-deployed archive service. It searches only conversations that the server has authorized for the requester and produces a todo draft containing a task, assignee, deadline, source-message citations, and uncertainty. It never sends messages, creates tasks, or changes WeCom.

## License and copyright ownership

- **License:** [MIT](https://github.com/kenny245/dsh-wecom-plugin/blob/codex/dsh-wecom-plugin-mvp/LICENSE)
- **Copyright holder:** `[CONFIRM OR REPLACE: omdsh-dev]`

## Maintenance status and maintainers

- **Status:** Public source repository; MVP foundation.
- **Primary maintainer:** `[REPLACE WITH NAME]`
- **Maintainer contact:** `[REPLACE WITH CONTACT]`

## Known risks, limitations, and compatibility notes

- The product is for compliant WeCom Conversation Content Archive deployments, not unrestricted employee visibility. Employees see only participating archived conversations; managers require team grants; compliance-admin cross-department searches require a grant and an audit reason.
- External conversations are searchable only when a configured consent resolver reports that the external party consented to archive. Consent, archive entitlement, retention, and access policy remain customer responsibilities.
- Plaintext chat content, WeCom credentials, and private decryption keys stay in the customer deployment. The service encrypts stored message payloads, creates hash-chained audit events, returns minimal excerpts/citations, and fails explicitly on authorization, sync, decryption, and index problems.
- Search currently uses a bounded PostgreSQL candidate scan after authorization. It is deliberately conservative but needs additional indexing before use with unbounded archive volumes.
- Attachments/media, automatic task creation, automatic message sending, managed hosting, and MCP are not part of this MVP. Todo drafts require human verification.
- Compatibility target: Node.js `>=22.19.0`, pnpm `>=11.19.0`, a compatible DeepSeek Harness/Cordis host, PostgreSQL, and a customer-supplied compatible WeCom archive SDK sidecar. DSH/Cordis or SDK API changes may require updates.
