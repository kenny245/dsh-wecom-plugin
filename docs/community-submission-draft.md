# [Plugin] DSH WeCom Archive Search

> Before posting this GitHub Discussion, replace every remaining all-caps maintainer/contact placeholder. Do not post this draft until the primary maintainer has been confirmed.

## Plugin name and repository

- **Plugin name:** `dsh-wecom-archive`
- **Repository:** [github.com/kenny245/dsh-wecom-plugin](https://github.com/kenny245/dsh-wecom-plugin)

## What it is and its relationship to DeepSeek

DSH WeCom Archive Search is a self-hosted TypeScript/Node.js backend and native Cordis plugin for DeepSeek Harness (DSH). It lets authorized users search compliant Enterprise WeChat (WeCom) Conversation Content Archives and create reviewable todo drafts from selected conversations or messages.

It is a community integration project for DeepSeek Harness. It must not be represented as an official DeepSeek AI product without explicit approval.

## Installation and usage

This is currently a source-install, self-hosted MVP. In a customer-controlled environment:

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

The project is released under the [MIT License](https://github.com/kenny245/dsh-wecom-plugin/blob/codex/dsh-wecom-plugin-mvp/LICENSE). The current LICENSE names `omdsh-dev`; confirm the legal copyright holder before publication.

## Maintenance status and maintainers

- **Status:** MVP foundation; pre-publication. No primary maintainer has been confirmed yet.
- **Primary maintainer:** `PRIMARY_MAINTAINER_NAME_TO_BE_CONFIRMED`
- **Maintainer contact:** `PRIMARY_MAINTAINER_CONTACT_TO_BE_CONFIRMED`

## Known risks, limitations, and compatibility notes

- The product is for compliant WeCom Conversation Content Archive deployments, not unrestricted employee visibility. Employees see only participating archived conversations; managers require team grants; compliance-admin cross-department searches require a grant and an audit reason.
- External conversations are searchable only when a configured consent resolver reports that the external party consented to archive. Consent, archive entitlement, retention, and access policy remain customer responsibilities.
- Plaintext chat content, WeCom credentials, and private decryption keys stay in the customer deployment. The service encrypts stored message payloads, creates hash-chained audit events, returns minimal excerpts/citations, and fails explicitly on authorization, sync, decryption, and index problems.
- Search currently uses a bounded PostgreSQL candidate scan after authorization. It is deliberately conservative but needs additional indexing before use with unbounded archive volumes.
- Attachments/media, automatic task creation, automatic message sending, managed hosting, and MCP are not part of this MVP. Todo drafts require human verification.
- Compatibility target: Node.js `>=22.19.0`, pnpm `>=11.19.0`, a compatible DeepSeek Harness/Cordis host, PostgreSQL, and a customer-supplied compatible WeCom archive SDK sidecar. DSH/Cordis or SDK API changes may require updates.

## Posting checklist

- [x] Repository URL set to [github.com/kenny245/dsh-wecom-plugin](https://github.com/kenny245/dsh-wecom-plugin).
- [ ] Replace the maintainer name and contact placeholders.
- [ ] Confirm the copyright holder named in `LICENSE`.
- [ ] Re-run `pnpm run check` and `pnpm run build` from the release commit.
- [ ] Verify that no customer data, keys, credentials, or private SDK artifacts are present in the public repository.
