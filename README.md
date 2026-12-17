# ai-sdk.pro — Cloudflare monorepo

This private repository combines the platform application and OpenAuth flow from `platform.ai-sdk.pro-next` with the SDK, runtime entrypoints, and Cloudflare infrastructure from `ai-sdk-pro`. Each API route has one implementation under `apps/web/app/api`; the older Better Auth login route is removed in favor of the platform OpenAuth flow.

## Project map

| Path | Role | Wrangler config |
| --- | --- | --- |
| `apps/web` | Platform UI, OpenAuth, token management, and app APIs | `apps/web/wrangler.jsonc` → `platform-ai-sdk-pro-next` |
| `apps/agent-worker` | Keyless agent Worker | `apps/agent-worker/wrangler.jsonc` |
| `infra/cloudflare-platform` | Platform API, build queue/workflow, container sandbox, and dispatch Worker | `wrangler.jsonc` and `wrangler.dispatch.jsonc` |
| `packages/sdk` | Client SDK | package-specific build |
| `apps/docs` | Documentation app | app-specific deployment |

Wrangler files are separate because each describes a different Worker and its bindings. The web Worker build does not deploy the platform API or dispatch Workers.

## Cloudflare build

Root `pnpm run build` builds the OpenNext bundle for the platform Worker. GitHub Actions validates the bundle and deploys from `main` only when `CLOUDFLARE_API_TOKEN` is configured in this repository.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter @aisdkpro/web exec wrangler deploy --dry-run --config wrangler.jsonc
```

For the full monorepo build use `pnpm run build:all`; for local app development use `pnpm --filter @aisdkpro/web dev`.

## Auth and data

The web app uses the OpenAuth issuer configured by `OPENAUTH_ISSUER` and `OPENAUTH_CLIENT_ID`. `/login` and `/signup` keep the redirect-based platform flow. Environment variable names are listed in `apps/web/.env.example`; the Neon schema/bootstrap file is `apps/web/db/neon-init.sql`. Never commit `.env` files or credentials.

The staging configs in `infra/cloudflare-platform` remain separate entrypoints; review their account and resource IDs before deploying those Workers.
