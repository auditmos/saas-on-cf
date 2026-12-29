/**
 * Workers-runtime test project for this app's SERVER-SIDE code.
 *
 * `vitest.config.ts` is the Node project: fast, but it aliases
 * `cloudflare:workers` to a stub, so anything whose behaviour is the runtime's
 * — bindings, isolate-local module state, platform globals — is asserted
 * against a hand-written double rather than the platform.
 *
 * Files named `*.workers.test.ts` run here instead, inside workerd.
 *
 * Bindings are declared inline rather than read from `cloudflare.config.ts`:
 * the deployed config points `entrypoint` at the TanStack Start server entry,
 * which only builds through the Vite plugin, and points DATA_SERVICE at a
 * Worker that is not deployed during a test run. The compatibility date and
 * flags are read from it: they are the runtime's behaviour, and a copy here
 * would stay behind when the weekly job bumps the date.
 */

import { resolve } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import workerConfig from "./cloudflare.config.ts";

/** The dev Worker, as `cf dev` runs it. */
const { worker } = workerConfig({ mode: "development", isPreview: false });

/** Echoes the request it received so tests can assert what crossed the binding. */
async function echoUpstream(request: Request): Promise<Response> {
	const url = new URL(request.url);
	const body = request.method === "GET" || request.method === "HEAD" ? null : await request.text();

	return new Response(
		JSON.stringify({
			origin: url.origin,
			path: url.pathname,
			search: url.search,
			method: request.method,
			body,
			contentType: request.headers.get("content-type"),
		}),
		{ headers: { "Content-Type": "application/json" } },
	);
}

export default defineConfig({
	plugins: [
		cloudflareTest({
			miniflare: {
				compatibilityDate: worker.compatibilityDate,
				compatibilityFlags: worker.compatibilityFlags,
				bindings: { CLOUDFLARE_ENV: "dev" },
				serviceBindings: { DATA_SERVICE: echoUpstream },
				// Hand-copied from the dev environment's bindings in cloudflare.config.ts.
				// `scripts/rate-limit-policy.test.ts` guards cloudflare.config.ts, not this copy.
				ratelimits: {
					RATE_LIMITER_SERVER_FN: { namespace_id: "2001", simple: { limit: 100, period: 60 } },
					RATE_LIMITER_AUTH: { namespace_id: "2011", simple: { limit: 10, period: 60 } },
				},
			},
		}),
	],
	resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
	test: {
		name: "user-application-workers",
		globals: true,
		include: ["src/**/*.workers.test.ts"],
	},
});
