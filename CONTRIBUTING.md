# Contributing

Use Node 22.19+ and the pinned pnpm version. Before submitting a change, run:

```sh
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```

New behavior needs a failing test before implementation. Never add customer
messages, private keys, credentials, or proprietary WeCom SDK files.
