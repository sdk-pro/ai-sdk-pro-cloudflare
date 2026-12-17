# Platform web app

This workspace contains the platform UI, current OpenAuth flow, API routes, and token management. It deploys as the `platform-ai-sdk-pro-next` Cloudflare Worker with this directory's `wrangler.jsonc`.

From the repository root: `pnpm --filter @aisdkpro/web dev` for development, `pnpm run build` for the OpenNext bundle, and `pnpm --filter @aisdkpro/web deploy` for Wrangler deployment. Variables are listed in `.env.example`.
