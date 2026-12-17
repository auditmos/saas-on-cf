import { resolve } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.jsonc", environment: "dev" },
			// The entry refuses to start without these; tests never read a real .dev.vars value.
			miniflare: {
				bindings: {
					BETTER_AUTH_SECRET: "data-service-test-secret-0123456789abcdef",
					BETTER_AUTH_BASE_URL: "http://localhost",
				},
			},
		}),
	],
	resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
	test: {
		globals: true,
		include: ["src/**/*.test.ts"],
	},
});
