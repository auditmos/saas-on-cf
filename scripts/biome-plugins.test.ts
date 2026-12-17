import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const BIOME = join(ROOT, "node_modules/.bin/biome");
const MIDDLEWARE = "apps/data-service/src/hono/middleware";

type Report = { diagnostics: { category: string; message: string }[] };

function pluginMessages(relPath: string, cwd = ROOT): string[] {
	const result = spawnSync(BIOME, ["lint", "--reporter=json", relPath], {
		cwd,
		encoding: "utf8",
		timeout: 30_000,
		killSignal: "SIGKILL",
	});
	const report = JSON.parse(result.stdout) as Report;
	return report.diagnostics.filter((d) => d.category === "plugin").map((d) => d.message);
}

// Plugins are scoped by path in biome.json, so each probe sits where real code of its kind sits:
// at the same relative path under a copy of the config, outside the repository, because other
// tests list the real source folders and read each file. Biome reports nothing for stdin input.
const PROBE_ROOT = mkdtempSync(join(tmpdir(), "biome-plugin-probe-"));
cpSync(join(ROOT, "biome.json"), join(PROBE_ROOT, "biome.json"));
cpSync(join(ROOT, ".biome-plugins"), join(PROBE_ROOT, ".biome-plugins"), { recursive: true });
afterAll(() => rmSync(PROBE_ROOT, { recursive: true, force: true }));

let probeCount = 0;

function probeAt(dir: string, source: string): string[] {
	probeCount += 1;
	const relPath = `${dir}/zz-plugin-probe-${process.pid}-${probeCount}.ts`;
	mkdirSync(join(PROBE_ROOT, dir), { recursive: true });
	writeFileSync(join(PROBE_ROOT, relPath), source);
	try {
		return pluginMessages(relPath, PROBE_ROOT);
	} finally {
		rmSync(join(PROBE_ROOT, relPath));
	}
}

describe("no-middleware-json-response plugin", () => {
	it("rejects middleware that writes its own JSON response", () => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (!c.get("requestId")) return c.json({ error: "Unauthorized" }, 401);
	if (c.req.header("x-block")) return c.json({ error: "Blocked" });
	await next();
};
`,
		);
		expect(messages).toHaveLength(2);
		for (const message of messages) expect(message).toMatch(/HTTPException/);
	});

	it("allows middleware to read the request body", () => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	c.set("body", await c.req.json());
	await next();
};
`,
		);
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

const RAW_THROW = `export function probe(): never {
	throw new Error("boom");
}
`;

describe("no-raw-throw plugin", () => {
	it.each([
		"apps/data-service/src",
		MIDDLEWARE,
		"apps/user-application/src/components",
		"packages/data-ops/src",
		"packages/data-ops/config",
	])("rejects a bare Error thrown in %s", (dir) => {
		expect(probeAt(dir, RAW_THROW)).toEqual([expect.stringMatching(/typed error class/)]);
	});

	it("allows a typed error class", () => {
		const messages = probeAt(
			"packages/data-ops/src",
			`class ProbeError extends Error {}

export function probe(): never {
	throw new ProbeError("boom");
}
`,
		);
		expect(messages).toEqual([]);
	});

	it("leaves scripts/ alone", () => {
		expect(probeAt("scripts", RAW_THROW)).toEqual([]);
	});

	it.each([
		["apps/user-application/src/lib/auth-route.test.ts", "a test"],
		["packages/data-ops/src/rate-limit/policy.test.ts", "a test"],
	])("leaves %s alone (the throw is %s)", (relPath) => {
		expect(readFileSync(join(ROOT, relPath), "utf8")).toContain("throw new Error(");
		expect(pluginMessages(relPath)).toEqual([]);
	});

	// The dashboard pages print code samples in template literals.
	it("leaves a throw inside a code sample alone", () => {
		const sample = "export const SNIPPET = `if (!ok) throw new Error('Failed');`;\n";
		expect(probeAt("apps/user-application/src", sample)).toEqual([]);
	});
});

describe("no-then-chains plugin", () => {
	it.each(["apps/user-application/src", "packages/data-ops/src", "scripts"])(
		"rejects a .then() chain in %s",
		(dir) => {
			const messages = probeAt(
				dir,
				"export const probe = Promise.resolve(1).then((n) => n + 1);\n",
			);
			expect(messages).toEqual([expect.stringMatching(/`await`/)]);
		},
	);

	it("allows await", () => {
		const messages = probeAt(
			"apps/user-application/src",
			"export async function probe(): Promise<number> {\n\treturn (await Promise.resolve(1)) + 1;\n}\n",
		);
		expect(messages).toEqual([]);
	});
});
