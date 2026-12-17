# ai-sdk.pro build and deploy plan

Updated: 2026-12-17
Source of truth: `z-ey3eiei/ai-sdk-pro` (`main`)
Scope: preserve a temporary VPS/Coolify build option while making the durable customer build path independent of that VPS.

## Decision

Keep this repository as the only product source of truth. The existing manual workflow builds the platform image on a GitHub-hosted runner, pushes it to GHCR, and can ask Coolify to deploy it. Coolify/VPS may run the platform container while that machine is paid for, but they must not be required to retrieve source, store the only copy of a build artifact, process customer deploy jobs, or operate the Cloudflare control plane. Commit application code, deployment configuration, migrations, and customer/operator docs here.

There are two different build targets and they must stay distinct:

| Target | Current source | Output | Intended executor | Current evidence |
| --- | --- | --- | --- | --- |
| ai-sdk.pro platform web/control app | Root `Dockerfile`, `apps/web`, `apps/docs` | Next.js standalone container | GitHub-hosted Actions runner builds; GHCR stores image; Coolify/VPS is the current optional runtime | `.github/workflows/coolify-staging.yml` does this on manual dispatch; no Cloudflare OpenNext output is configured here |
| Customer project deployments | `infra/cloudflare-platform/src/api.js`, `src/pipeline.js`, `src/assets.js`, `wrangler.jsonc` | Static asset bundle, then immutable Workers for Platforms script | Intended: Cloudflare Queue + Workflow + Sandbox, in resources provisioned in the current account | Code path exists but no current-account Worker/build binding has been verified; checked-in account/resource IDs are historical; deploy flags are off |
| Standalone `@aisdkpro/build` prototype | Separate `/root/ai-sdk-pro-deploy` checkout | OCI/Docker image on its remote builder | Prototype's Docker daemon | Its image output has no adapter to the customer WfP asset/script contract; do not connect it as-is |

The Dockerfile is not a Cloudflare Worker bundle. Publishing an OCI image to GHCR also does not make it a Workers for Platforms deployment. No OCI registry is needed for the current customer WfP path. Use a container registry only if a separately selected runtime actually runs OCI images.

## Durable flow when the VPS is gone

1. GitHub remains the source of code and configuration. `.github/workflows/platform-validation.yml` validates on GitHub-hosted runners. `.github/workflows/coolify-staging.yml` manually builds and smoke-checks the root image, publishes it to GHCR under an immutable SHA tag, and optionally calls Coolify. These build steps do not require the VPS; the Coolify deployment step does.
2. A customer GitHub event reaches the Cloudflare platform API, which validates the signature and delivery, records the job, and queues it.
3. The existing Queue consumer starts `DeploymentWorkflow`.
4. The workflow reads the pinned repository commit using a short-lived GitHub App installation token. Static source is packaged directly; supported framework source is built in the Cloudflare Sandbox with restricted npm egress.
5. The normalized asset bundle and build log are stored under deployment-specific keys in `BUILD_DATA` (R2 binding).
6. The workflow publishes an immutable user Worker to the configured dispatch namespace, records status in D1, and promotes routing in D1/KV only after publish completes.

The VPS is not in this customer deployment flow. **The Cloudflare Workers/resources inspected earlier belonged to a different account and are not in use. Do not reuse their Worker names, account ID, resource IDs, bindings, queues, dispatch namespace, routes, or dashboard URL.** The checked-in Wrangler IDs and assembly notes are historical values until each is recreated or deliberately mapped in the current account. The source pipeline is code only; it is not currently connected to a verified build-capable Worker in the current account. Provision and verify current-account resources independently before treating any path as operational. Keep all deploy/routing flags closed until staging gates below pass.

## What Coolify is for during the transition

- The existing workflow already builds the root platform container on GitHub-hosted Actions, smoke-checks it, and pushes an immutable `sha-<commit>` image to GHCR. The optional `coolify-staging` job asks the configured Coolify instance to deploy.
- GHCR and the committed source survive VPS shutdown; the Coolify runtime does not. The container image is not itself a replacement host.
- Do not rely on Coolify's local image cache or VPS filesystem as the only artifact copy. This platform image workflow is separate from publishing customer apps to WfP.
- Do not point customer-supplied code at the VPS's existing privileged BuildKit containers or host Docker socket. The current host inventory showed both BuildKit containers privileged; that is not an acceptable isolation boundary for public builds.

## Production app and builder Worker mapping (verified 2026-12-17)

The current Cloudflare account's Worker-domain inventory confirms these separate roles:

| Hostname | Worker | Role |
| --- | --- | --- |
| `ai-sdk.pro`, `www.ai-sdk.pro`, `www.platform.ai-sdk.pro`, and `platform.ai-sdk.pro` routes | `platform-ai-sdk-pro-next` | Production platform web app/control plane |
| `login.ai-sdk.pro` | `ai-sdk-pro-auth` | Authentication service |
| `myplatform.ai-sdk.pro` and `*.myplatform.ai-sdk.pro` routes | `workers` | Customer static-asset builder and Workers for Platforms dispatcher |

`build-platform` is a separate Worker. Its plain-text `CUSTOM_DOMAIN` is `app.ai-sdk.pro`, while the active custom-domain inventory does not attach `app.ai-sdk.pro`; its `DISPATCH_NAMESPACE_NAME` says `platform-ai-sdk-pro` while its actual `dispatcher` binding points to `workers-for-platforms-template`. Do not treat it as the production app or the verified wildcard builder until this mismatch is deliberately resolved.

## Current-account builder route (verified 2026-12-17)

The currently authorized Cloudflare account was inspected directly. Zone `ai-sdk.pro` is active. Do not confuse this inventory with the previous account's Workers/config IDs.

- Worker `workers` is the current static site builder. Its code serves the builder UI and `POST /projects`, accepts `script_content` or compiled `assets`, stores project records in D1, uploads immutable scripts/assets to its dispatch namespace, and dispatches project traffic by hostname.
- Its `CUSTOM_DOMAIN` is `myplatform.ai-sdk.pro`. Its `DISPATCH_NAMESPACE_NAME` and `dispatcher` binding both resolve to `workers-for-platforms-template`; this is the matching binding.
- DNS A records now exist for `myplatform.ai-sdk.pro` and `*.myplatform.ai-sdk.pro`, both proxied to Cloudflare (`192.0.2.1` origin placeholder). Worker routes now map `myplatform.ai-sdk.pro/*` and `*.myplatform.ai-sdk.pro/*` to `workers`.
- Read-after-write confirmed both routes and DNS records. `https://myplatform.ai-sdk.pro/` returned HTTP 200 and a probe child hostname resolved to Cloudflare.
- The dispatch namespace had zero scripts during inspection. The `workers` Worker has no Queue/Workflow binding; its current builder accepts an already-built static asset bundle and uploads it synchronously. This does not prove a GitHub-source build or automatic repository build is connected.
- The more broadly scoped `*.ai-sdk.pro/*` route was not added. Dedicated `myplatform.ai-sdk.pro` routing avoids changing existing apex, `www`, `login`, and `platform` Worker domains/routes.

**Current result:** the builder domain and wildcard dispatch route are configured in the current account. GitHub clone → build → publish automation remains a separate unfinished integration.

## Execution order and completion gates

### 0. Baseline and source alignment

- Keep `z-ey3eiei/ai-sdk-pro` as the canonical source; map each runtime to its config and entrypoint.
- Preserve the current Dockerfile/Coolify path as an optional temporary platform build route.
- Treat the standalone build repo as a prototype; copy only pieces that pass an output-contract and security review.
- Treat the old account inventory as invalid for this migration. Create a new-account resource map and replace stale account/resource IDs only after the owner confirms the intended resources.

**Gate:** source tree, deployment target, and current-account resources are separately labeled as verified, configured, or unverified. No resource from the previous account is assumed available. No secrets are committed.

### 1. Preserve and verify portable platform builds

- `.github/workflows/platform-validation.yml` already performs typecheck, security/unit checks, monorepo build, and a Cloudflare Worker dry-run on GitHub-hosted Actions.
- `.github/workflows/coolify-staging.yml` already builds and smoke-checks the root Docker image, pushes `sha-<commit>` to GHCR, and optionally asks Coolify to deploy. It is manual; it is not a Cloudflare deployment workflow.
- Keep source build and image publication independent from a VPS. Do not make the Coolify webhook a prerequisite for a green image build.
- Never treat the platform OCI image as a WfP customer artifact.

**Gate:** a clean hosted runner can reproduce the platform image/build using committed source and GitHub permissions; no VPS address or remote Docker daemon is required. After the VPS shuts down, GHCR still stores the image, but the platform needs another runtime host.

### 2. Prove customer WfP build in staging

- Confirm that the intended staging API Worker owns the D1, `DEPLOY_QUEUE`, `BUILD_DATA`, `BUILD_SANDBOX`, Workflow, and dispatch namespace bindings.
- Confirm Queue producer and consumer agree, Workflow is bound, and the dispatch namespace is the intended staging namespace.
- Exercise a static fixture first. Then validate npm lockfile policy, sandbox egress, build time/memory/output limits, and an Astro/Next static-export fixture before enabling framework builds.
- Confirm immutable publish, commit marker, deployment status/log, route promotion, and rollback behavior.

**Gate:** end-to-end staging deployment and rollback are demonstrated from a pinned SHA; all tests and operator checks are recorded. Keep production flags off until approved.

### 3. Decide how the platform web app itself runs without this VPS

- The existing root Dockerfile creates a Node/Next standalone container. It does not deploy the control app to Workers for Platforms.
- Select a durable host for the platform control app (Cloudflare OpenNext/Workers, another managed host, or a paid VPS) as a separate architecture decision. Do not route the platform's own domain into the customer dispatch namespace.
- If choosing Cloudflare Workers for the control app, first adapt and verify Next.js/OpenNext compatibility, runtime APIs, database access, auth callbacks, and bindings. Do not infer compatibility from the customer static-asset workflow.

**Gate:** platform login, project settings, webhook ingress, and health/readiness work on the chosen host without any dependency on this VPS.

### 4. Customer docs and controlled rollout

- Keep customer instructions distinct from operator secrets/runbooks.
- Explain which framework/output formats are supported, build limits, environment-variable timing, logs, deployment history, custom-domain/TLS prerequisites, and rollback.
- Clearly mark any feature whose flag or live resource is not yet enabled.
- Enable one staging project first; production change requires explicit owner approval.

**Gate:** a customer can connect a repo, understand the supported build target and limits, and diagnose a failed build without access to the VPS.

## Immediate blockers from source inspection

1. The checked-in Cloudflare config has customer/public deploy and routing flags off; framework builds are disabled. Its account and resource IDs are historical and may target the previous account.
2. Previous-account Workers, bindings, queues, namespace, and dashboard are not in use. `infra/cloudflare-platform/README.md` and `ASSEMBLY-STATE.md` retain a historical assembly snapshot; do not follow its old deploy steps or use its IDs. The current account has the `workers` builder route documented above; use only that verified current-account mapping.
3. `apps/web/app/api/github/webhook/route.ts` writes deployment intake through Neon. The project policy reserves Neon for authentication, so settle that path against the existing Cloudflare webhook/Queue before wiring customer jobs.
4. The separate `@aisdkpro/build` prototype returns OCI images and is not wired to the Cloudflare workflow's normalized assets/WfP publication.
5. The static builder route is live, but its dispatch namespace has no deployed project scripts and its current Worker does not build from GitHub source. The platform web app's own durable host is not solved by the customer deployment pipeline.

## Resource map

| Responsibility | Source of truth | Do not confuse with |
| --- | --- | --- |
| User-facing platform | `apps/web`, `apps/docs`, root `Dockerfile` | Customer's deployed Worker |
| GitHub deploy intake | `infra/cloudflare-platform/src/api.js` webhook and queue consumer | Next.js webhook's Neon intake table |
| Build orchestration | `DeploymentWorkflow` in `infra/cloudflare-platform/src/pipeline.js` | Coolify deployment lifecycle |
| Build execution | `BuildSandbox` / Cloudflare Sandbox in `pipeline.js` | Privileged host BuildKit |
| Artifact/log storage | `BUILD_DATA` binding in `wrangler.jsonc` | Container registry |
| Customer runtime | WfP dispatch namespace and `src/dispatch.js` | Platform web app hosting |
| Job/project metadata | D1 binding and migrations in `infra/cloudflare-platform` | Neon authentication database |
| Temporary platform container build | Root `Dockerfile` via Coolify or hosted CI | WfP user script upload |

## References

- [Cloudflare Workers for Platforms](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/)
- [Cloudflare Queues](https://developers.cloudflare.com/queues/)
- [Cloudflare Workflows](https://developers.cloudflare.com/workflows/)
- [Cloudflare Sandbox](https://developers.cloudflare.com/sandbox/)
- [Cloudflare Containers](https://developers.cloudflare.com/containers/)
- [Vercel Platforms](https://vercel.com/docs/platforms)
- [Vercel Connectors](https://vercel.com/docs/rest-api/sdk/connect/create-a-connector)
- [Vercel Container Registry](https://vercel.com/docs/container-registry)
