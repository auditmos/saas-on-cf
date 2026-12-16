import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const BIOME = join(ROOT, "node_modules/.bin/biome");
const MIDDLEWARE = "apps/data-service/src/hono/middleware";

type Report = { diagnostics: { category: string; message: string }[] };

function pluginMessages(relPath: string): string[] {
	const result = spawnSync(BIOME, ["lint", "--reporter=json", relPath], {
		cwd: ROOT,
		encoding: "utf8",
		timeout: 30_000,
		killSignal: "SIGKILL",
	});
	const report = JSON.parse(result.stdout) as Report;
	return report.diagnostics.filter((d) => d.category === "plugin").map((d) => d.message);
}

let probeCount = 0;

// Plugins are scoped by path in biome.json, so the probe has to sit where real middleware sits.
function probeMiddleware(source: string): string[] {
	probeCount += 1;
	const relPath = `${MIDDLEWARE}/zz-plugin-probe-${process.pid}-${probeCount}.ts`;
	writeFileSync(join(ROOT, relPath), source);
	try {
		return pluginMessages(relPath);
	} finally {
		rmSync(join(ROOT, relPath));
	}
}

describe("no-middleware-json-response plugin", () => {
	it("rejects middleware that writes its own JSON response", () => {
		const messages = probeMiddleware(`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (!c.get("requestId")) return c.json({ error: "Unauthorized" }, 401);
	if (c.req.header("x-block")) return c.json({ error: "Blocked" });
	await next();
};
`);
		expect(messages).toHaveLength(2);
		for (const message of messages) expect(message).toMatch(/HTTPException/);
	});

	it("allows middleware to read the request body", () => {
		const messages = probeMiddleware(`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	c.set("body", await c.req.json());
	await next();
};
`);
		expect(messages).toEqual([]);
	});

	it.each([
		[`${MIDDLEWARE}/error-handler.ts`, "writes every error body"],
		[`${MIDDLEWARE}/session-auth.test.ts`, "builds test apps"],
		["apps/data-service/src/hono/handlers/client-handlers.ts", "maps Result to a response"],
	])("leaves %s alone (it %s)", (relPath) => {
		expect(pluginMessages(relPath)).toEqual([]);
	});
});
