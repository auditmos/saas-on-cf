import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const BIOME = join(ROOT, "node_modules/.bin/biome");
const MIDDLEWARE = "apps/data-service/src/hono/middleware";

type Diagnostic = { category: string; severity: string; message: string };
type Report = { diagnostics: Diagnostic[] };

function lintReport(relPath: string, cwd: string): Diagnostic[] {
	const result = spawnSync(BIOME, ["lint", "--reporter=json", relPath], {
		cwd,
		encoding: "utf8",
		timeout: 30_000,
		killSignal: "SIGKILL",
	});
	return (JSON.parse(result.stdout) as Report).diagnostics;
}

function pluginOnly(diagnostics: Diagnostic[]): string[] {
	return diagnostics.filter((d) => d.category === "plugin").map((d) => d.message);
}

function pluginMessages(relPath: string): string[] {
	return pluginOnly(lintReport(relPath, ROOT));
}

// Plugins and rule overrides are scoped by path in biome.json, so each probe sits where real code
// of its kind sits: at the same relative path under a copy of the config, outside the repository,
// because other tests list the real source folders and read each file. Biome reports nothing for
// stdin input.
const PROBE_ROOT = mkdtempSync(join(tmpdir(), "biome-plugin-probe-"));
cpSync(join(ROOT, "biome.json"), join(PROBE_ROOT, "biome.json"));
cpSync(join(ROOT, ".biome-plugins"), join(PROBE_ROOT, ".biome-plugins"), { recursive: true });
afterAll(() => rmSync(PROBE_ROOT, { recursive: true, force: true }));

let probeCount = 0;

// `ending` puts a probe under an override that matches file names: `.test.ts`, `.tsx`.
function probeDiagnostics(dir: string, source: string, ending = ".ts"): Diagnostic[] {
	probeCount += 1;
	const relPath = `${dir}/zz-plugin-probe-${process.pid}-${probeCount}${ending}`;
	mkdirSync(join(PROBE_ROOT, dir), { recursive: true });
	writeFileSync(join(PROBE_ROOT, relPath), source);
	try {
		return lintReport(relPath, PROBE_ROOT);
	} finally {
		rmSync(join(PROBE_ROOT, relPath));
	}
}

function probeAt(dir: string, source: string): string[] {
	return pluginOnly(probeDiagnostics(dir, source));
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
		for (const message of messages) expect(message).toMatch(/`AppError` or `HTTPException`/);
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

const NO_TS_IGNORE = "lint/suspicious/noTsIgnore";

type BiomeConfig = {
	linter: { rules: { suspicious: Record<string, unknown> } };
	overrides: unknown[];
};

describe("noTsIgnore rule", () => {
	it("is an error at the top level, and no override changes it", () => {
		const config = JSON.parse(readFileSync(join(ROOT, "biome.json"), "utf8")) as BiomeConfig;
		expect(config.linter.rules.suspicious.noTsIgnore).toBe("error");
		for (const override of config.overrides) {
			expect(JSON.stringify(override)).not.toContain("noTsIgnore");
		}
	});

	// The test-file and scripts/ rows sit under the overrides that turn noConsole off.
	it.each([
		["// @ts-ignore", "apps/data-service/src", ".ts"],
		["/* @ts-ignore */", "apps/data-service/src", ".ts"],
		["// @ts-ignore", "apps/data-service/src", ".test.ts"],
		["// @ts-ignore", "scripts", ".ts"],
		["// @ts-ignore", "apps/user-application/src", ".tsx"],
	])("fails %s in %s/*%s", (comment, dir, ending) => {
		const diagnostics = probeDiagnostics(dir, `${comment}\nexport const probe = 1;\n`, ending);
		expect(diagnostics).toEqual([
			expect.objectContaining({ category: NO_TS_IGNORE, severity: "error" }),
		]);
	});

	it("allows @ts-expect-error", () => {
		const diagnostics = probeDiagnostics(
			"apps/data-service/src",
			'// @ts-expect-error\nexport const probe: number = "x";\n',
		);
		expect(diagnostics.map((d) => d.category)).not.toContain(NO_TS_IGNORE);
	});
});
