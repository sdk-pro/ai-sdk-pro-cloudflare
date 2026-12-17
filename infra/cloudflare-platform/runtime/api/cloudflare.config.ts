import { bindings, defineConfig, defineContainer, exports, triggers } from "cf/config";

const buildSandbox = defineContainer({
	name: "aisdkpro-platform-staging-build-sandbox",
	image: { reference: "docker.io/cloudflare/sandbox:0.12.14" },
	instanceType: "standard-1",
	maxInstances: 2,
});

export default defineConfig({
	worker: {
		name: "aisdkpro-platform-api-staging",
		compatibilityDate: "2026-11-16",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "../../src/api.js",
		workersDev: false,
		previewUrls: false,
		placement: { mode: "smart" },
		observability: {
			enabled: true,
			traces: {
				enabled: true,
				headSamplingRate: 0.1,
			},
		},
		assets: {
			runWorkerFirst: true,
		},
		domains: [
			"deploy-staging.ai-sdk.pro",
		],
		triggers: [
			triggers.scheduled({
				schedule: "*/5 * * * *",
			}),
			triggers.queue({
				deadLetterQueue: "aisdkpro-platform-staging-dead",
				maxBatchSize: 5,
				maxRetries: 5,
				name: "aisdkpro-platform-staging-deploy",
			}),
		],
		env: {
			API_ORIGIN: bindings.text("https://deploy-staging.ai-sdk.pro"),
			PROJECT_DOMAIN: bindings.text("ai-sdk.pro"),
			CLOUDFLARE_ACCOUNT_ID: bindings.text("81586cba2b970316c2e48877328f9e0d"),
			DISPATCH_NAMESPACE: bindings.text("aisdkpro-platform-staging"),
			GITHUB_APP_SLUG: bindings.text("ai-sdk-pro"),
			GITHUB_CLIENT_ID: bindings.text("Iv23liL0Mb8HQeuqbTgE"),
			FRAMEWORK_BUILDS: bindings.text("disabled"),
			PLATFORM_BRIDGE_ENABLED: bindings.text("false"),
			PROJECT_ROUTING_READY: bindings.text("false"),
			PUBLIC_DEPLOY_ENABLED: bindings.text("false"),
			BETA_GITHUB_IDS: bindings.text("312459747"),
			SAAS_ZONE_ID: bindings.text(""),
			SAAS_CNAME_TARGET: bindings.text(""),
			DB: bindings.d1({
				name: "aisdkpro-platform-staging",
				id: "d7f37b95-ed03-4dd1-8756-aa1ae3fa5728",
			}),
			ROUTES: bindings.kv({
				id: "b4859a4c6fa840159184497c35d35dee",
			}),
			BUILD_DATA: bindings.r2({
				name: "aisdkpro-platform-staging-builds",
			}),
			DEPLOY_QUEUE: bindings.queue({
				name: "aisdkpro-platform-staging-deploy",
			}),
			BUILD_SANDBOX: bindings.durableObject({
				/**
				 * cf migrate: `BUILD_SANDBOX` binds to `BuildSandbox`, which this Worker exports. Use `exports.BuildSandbox` from `cloudflare:workers` (or `ctx.exports.BuildSandbox`) instead: it's typed, and in a Preview it stays inside the Preview. Then remove `BUILD_SANDBOX` from `worker.env`.
				 * @see https://developers.cloudflare.com/workers/runtime-apis/context/#exports
				 */
				worker: "aisdkpro-platform-api-staging",
				exportName: "BuildSandbox",
			}),
			DEPLOYMENT: bindings.workflow({
				name: "aisdkpro-platform-staging-deployment",
				/**
				 * cf migrate: `DEPLOYMENT` binds to `DeploymentWorkflow`, which this Worker exports. Use `exports.DeploymentWorkflow` from `cloudflare:workers` (or `ctx.exports.DeploymentWorkflow`) instead: it's typed. Then remove `DEPLOYMENT` from `worker.env`.
				 * @see https://developers.cloudflare.com/workers/runtime-apis/context/#exports
				 */
				worker: "aisdkpro-platform-api-staging",
				exportName: "DeploymentWorkflow",
			}),
			DASHBOARD: bindings.assets(),
		},
		exports: {
			BuildSandbox: exports.durableObject({
				storage: "sqlite",
				container: buildSandbox,
			}),
			DeploymentWorkflow: exports.workflow({
				name: "aisdkpro-platform-staging-deployment",
			}),
		},
	},
	containers: [buildSandbox],
});
