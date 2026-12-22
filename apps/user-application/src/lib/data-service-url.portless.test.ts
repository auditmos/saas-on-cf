import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build, createServer, loadConfigFromFile } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectName } from "../../cloudflare.config";

// #96: under `pnpm dev:portless` the dev server's browser client calls data-service at the URL
// portless gave it, whatever `.env` says. The app's own Vite config decides; Vite serves the module.

const APP = resolve(import.meta.dirname, "../..");
const MODULE = "/src/lib/data-service-url.ts";
const API = `PORTLESS_URL_API_${projectName.toUpperCase().replace(/[-.]/g, "_")}`;
const PORTLESS_URL = `https://api.${projectName}.localhost:1355`;
const FROM_ENV_FILE = "https://from-env-file.example.com";
const FALLBACK = "http://localhost:8788";

const cleanups: (() => unknown)[] = [];

beforeEach(() => {
	// Vite prefers a shell's VITE_ variable to `.env`; the test's `.env` has to be the one read.
	vi.stubEnv("VITE_DATA_SERVICE_URL", undefined);
});

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	vi.unstubAllEnvs();
});

/** What the app's `vite.config.ts` replaces in the source, beside an env folder with this `.env`. */
async function viteOptions(command: "serve" | "build", mode: string, envFile: string) {
	const loaded = await loadConfigFromFile({ command, mode }, join(APP, "vite.config.ts"));
	if (!loaded) throw new Error("user-application has no vite.config.ts");
	const envDir = mkdtempSync(join(tmpdir(), "data-service-url-"));
	cleanups.push(() => rmSync(envDir, { recursive: true, force: true }));
	writeFileSync(join(envDir, ".env"), envFile);
	return {
		configFile: false as const,
		define: loaded.config.define,
		envDir,
		logLevel: "silent" as const,
		mode,
		root: APP,
	};
}

async function devServer(envFile: string) {
	const server = await createServer({
		...(await viteOptions("serve", "development", envFile)),
		optimizeDeps: { noDiscovery: true },
		server: { middlewareMode: true, ws: false },
	});
	cleanups.push(() => server.close());
	return server;
}

const ROWS = [
	{ api: PORTLESS_URL, envFile: "", url: PORTLESS_URL },
	{ api: PORTLESS_URL, envFile: `VITE_DATA_SERVICE_URL=${FROM_ENV_FILE}`, url: PORTLESS_URL },
	{ api: undefined, envFile: `VITE_DATA_SERVICE_URL=${FROM_ENV_FILE}`, url: FROM_ENV_FILE },
	{ api: undefined, envFile: "VITE_DATA_SERVICE_URL=", url: FALLBACK },
	{ api: "", envFile: "", url: FALLBACK },
];

describe("the data-service URL and portless", () => {
	it.each(ROWS)("dev server, API URL $api, .env '$envFile': $url", async (row) => {
		vi.stubEnv(API, row.api);
		const server = await devServer(row.envFile);

		const { dataServiceUrl } = await server.ssrLoadModule(MODULE);
		expect(dataServiceUrl()).toBe(row.url);

		// The browser's copy: Vite writes the values it knows into the module.
		const code = (await server.transformRequest(MODULE))?.code ?? "";
		for (const url of [PORTLESS_URL, FROM_ENV_FILE]) {
			expect(code.includes(url), `the browser's module names ${url}`).toBe(url === row.url);
		}
	});

	it.each(["development", "staging", "production"])(
		"a build in mode %s ignores it",
		async (mode) => {
			vi.stubEnv(API, PORTLESS_URL);
			const output = await build({
				...(await viteOptions("build", mode, `VITE_DATA_SERVICE_URL=${FROM_ENV_FILE}`)),
				build: { lib: { entry: join(APP, MODULE), formats: ["es"] }, write: false },
			});

			const code = JSON.stringify(output);
			expect(code).toContain(FROM_ENV_FILE);
			expect(code).not.toContain(PORTLESS_URL);
		},
	);
});
