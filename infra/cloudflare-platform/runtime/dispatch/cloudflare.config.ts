import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "aisdkpro-platform-dispatch-staging",
		compatibilityDate: "2026-11-16",
		entrypoint: "../../src/dispatch.js",
		workersDev: false,
		previewUrls: false,
		observability: {
			enabled: true,
			traces: {
				enabled: true,
				headSamplingRate: 0.1,
			},
		},
		env: {
			PROJECT_DOMAIN: bindings.text("ai-sdk.pro"),
			DB: bindings.d1({
				name: "aisdkpro-platform-staging",
				id: "d7f37b95-ed03-4dd1-8756-aa1ae3fa5728",
			}),
			ROUTES: bindings.kv({
				id: "b4859a4c6fa840159184497c35d35dee",
			}),
			TENANTS: bindings.dispatchNamespace({
				namespace: "aisdkpro-platform-staging",
			}),
		},
	},
});
