import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// #83: the browser API client and the dev server's CSP read the data-service URL
// and its fallback from one definition, so the origin the client calls is the one
// connect-src allows.

const SRC = resolve(import.meta.dirname, "..");

const sourceFiles = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(full);
		return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
	});

const connectSources = (response: Response): string[] => {
	const directive = response.headers
		.get("Content-Security-Policy")
		?.split("; ")
		.find((d) => d.startsWith("connect-src "));
	return directive?.split(" ").slice(1) ?? [];
};

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe("the data-service URL", () => {
	it.each([undefined, "", "http://127.0.0.1:9000", "http://localhost:9000/api/"])(
		"VITE_DATA_SERVICE_URL=%s: the dev server's connect-src allows the origin the API client calls",
		async (url) => {
			vi.stubEnv("DEV", true);
			vi.stubEnv("VITE_DATA_SERVICE_URL", url);
			vi.resetModules();
			const { fetchClients } = await import("./api-client");
			const { applySecurityHeaders } = await import("./security-headers");
			const fetchSpy = vi.fn(async (_input: string) =>
				Response.json({ data: [], pagination: { limit: 10, offset: 0, total: 0 } }),
			);
			vi.stubGlobal("fetch", fetchSpy);

			await fetchClients({ limit: 10, offset: 0 });

			const called = fetchSpy.mock.calls[0]?.[0];
			expect(called).toBeDefined();
			const origin = new URL(String(called)).origin;
			expect(connectSources(applySecurityHeaders(new Response("ok")))).toContain(origin);
		},
	);

	it("is read, with its fallback, only in lib/data-service-url.ts", () => {
		const readers = sourceFiles(SRC)
			.filter((file) => {
				const text = readFileSync(file, "utf-8");
				return (
					text.includes("import.meta.env.VITE_DATA_SERVICE_URL") ||
					text.includes('"http://localhost:8788"')
				);
			})
			.map((file) => relative(SRC, file));

		expect(readers).toEqual(["lib/data-service-url.ts"]);
	});
});
