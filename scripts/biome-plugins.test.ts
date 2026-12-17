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

const MIDDLEWARE_RESPONSE = /`AppError` or `HTTPException`/;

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
		for (const message of messages) expect(message).toMatch(MIDDLEWARE_RESPONSE);
	});

	it.each([
		'c.json({ error: "Blocked" }, 403)',
		'c.text("Blocked", 403)',
		"c.body(null, 403)",
		'c.html("<p>Blocked</p>", 403)',
		"c.newResponse(null, 403)",
	])("rejects a response written through the context: %s", (call) => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	if (c.req.header("x-block")) return ${call};
	await next();
};
`,
		);
		expect(messages).toEqual([expect.stringMatching(MIDDLEWARE_RESPONSE)]);
	});

	// 2026-12-17: whatever the context is named, and a Response the middleware returns itself.
	it.each([
		[
			"ctx.json in an arrow named (ctx, next)",
			'export const probe = async (ctx: Context, next: Next) => {\n\tif (ctx.req.header("x-block")) return ctx.json({ error: "Blocked" }, 403);\n\tawait next();\n};',
		],
		[
			"context.text in a function declaration",
			'export async function probe(context: Context, next: Next) {\n\tif (context.req.header("x-block")) return context.text("Blocked", 403);\n\tawait next();\n}',
		],
		[
			"c.json in an arrow with typed parameters",
			'export const probe = async (c: Context, next: Next) => {\n\tif (c.req.header("x-block")) return c.json({ error: "Blocked" }, 403);\n\tawait next();\n};',
		],
		[
			"c.json in a one-parameter arrow",
			'export const probe = async (c: Context) => c.json({ error: "Blocked" }, 403);',
		],
		[
			"c.text in a one-parameter helper",
			'export const probe = (c: Context) => {\n\treturn c.text("Blocked", 403);\n};',
		],
		[
			"a returned new Response",
			'export const probe: MiddlewareHandler = async (c, next) => {\n\tif (c.req.header("x-block")) return new Response("Blocked", { status: 403 });\n\tawait next();\n};',
		],
		[
			"a returned Response.json",
			'export const probe: MiddlewareHandler = async (c, next) => {\n\tif (c.req.header("x-block")) return Response.json({ error: "Blocked" }, { status: 403 });\n\tawait next();\n};',
		],
	])("rejects %s", (_case, middleware) => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { Context, MiddlewareHandler, Next } from "hono";\n\n${middleware}\n`,
		);
		expect(messages).toEqual([expect.stringMatching(MIDDLEWARE_RESPONSE)]);
	});

	it.each([
		[
			"ctx.req.json() and a fetched response's json()",
			'export const probe = async (ctx: Context, next: Next) => {\n\tctx.set("body", await ctx.req.json());\n\tconst r = await fetch("https://example.com");\n\tctx.set("upstream", await r.json());\n\tawait next();\n};',
		],
		[
			"c.header and c.res.headers.set",
			'export const probe: MiddlewareHandler = async (c, next) => {\n\tc.header("X-Probe", "1");\n\tawait next();\n\tc.res.headers.set("X-After", "1");\n};',
		],
		[
			"a Response.json built as an HTTPException's res in a two-parameter factory",
			'export const probe = (limit: number, window: number): MiddlewareHandler => async (c, next) => {\n\tif (c.req.header("x-block")) throw new HTTPException(429, { res: Response.json({ limit, window }, { status: 429 }) });\n\tawait next();\n};',
		],
	])("allows %s", (_case, middleware) => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { Context, MiddlewareHandler, Next } from "hono";\nimport { HTTPException } from "hono/http-exception";\n\n${middleware}\n`,
		);
		expect(messages).toEqual([]);
	});

	it("allows middleware to read the request body", () => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { MiddlewareHandler } from "hono";

export const probe: MiddlewareHandler = async (c, next) => {
	c.set("body", await c.req.json());
	c.set("text", await c.req.text());
	c.header("X-Probe", "1");
	await next();
};
`,
		);
		expect(messages).toEqual([]);
	});

	it("allows a prepared Response thrown as an HTTPException's res", () => {
		const messages = probeAt(
			MIDDLEWARE,
			`import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

function rateLimited(retryAfter: number): Response {
	return Response.json(
		{ error: "Too many requests", code: "RATE_LIMITED", retryAfter },
		{ status: 429, headers: { "Retry-After": String(retryAfter) } },
	);
}

export const probe: MiddlewareHandler = async (c, next) => {
	if (c.req.header("x-block")) throw new HTTPException(429, { res: rateLimited(60) });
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

const RAW_THROW_MESSAGE = /instead of `Error` or one of its built-in subclasses/;

describe("no-raw-throw plugin", () => {
	it.each([
		"apps/data-service/src",
		MIDDLEWARE,
		"apps/user-application/src/components",
		"packages/data-ops/src",
		"packages/data-ops/config",
	])("rejects a bare Error thrown in %s", (dir) => {
		expect(probeAt(dir, RAW_THROW)).toEqual([expect.stringMatching(RAW_THROW_MESSAGE)]);
	});

	it.each([
		'throw new Error("x")',
		"throw new Error()",
		"throw new Error",
		'throw new Error("x", { cause })',
		'throw Error("x")',
		"throw Error()",
		'throw new TypeError("x")',
		'throw new RangeError("x")',
		'throw new SyntaxError("x")',
		'throw new ReferenceError("x")',
		'throw new EvalError("x")',
		'throw new URIError("x")',
		'throw new AggregateError([cause], "x")',
		// 2026-12-17: the class reached through globalThis, self or window.
		'throw new globalThis.Error("x")',
		'throw globalThis.TypeError("x")',
		"throw new self.RangeError()",
		"throw new globalThis.Error",
		'throw new window.AggregateError([cause], "x")',
	])("rejects %s", (statement) => {
		const source = `export function probe(cause: unknown): never {\n\t${statement};\n}\n`;
		expect(probeAt("apps/data-service/src", source)).toEqual([
			expect.stringMatching(RAW_THROW_MESSAGE),
		]);
	});

	it.each([
		'throw new AppError("Client not found", "NOT_FOUND", 404)',
		'throw new InvariantError("Database not initialized")',
		"throw new HTTPException(429)",
		"throw err",
		'throw new foo.Error("x")',
		'throw new globalThis.Other("x")',
	])("allows %s", (statement) => {
		const source = `import { HTTPException } from "hono/http-exception";
import { AppError, InvariantError } from "@repo/data-ops/errors";

declare const foo: { Error: new (message: string) => unknown };

export function probe(err: unknown): never {
	${statement};
}
`;
		expect(probeAt("apps/data-service/src", source)).toEqual([]);
	});

	it("leaves scripts/ alone", () => {
		expect(probeAt("scripts", RAW_THROW)).toEqual([]);
	});

	it("leaves the test helpers in apps/*/src/test alone", () => {
		expect(probeAt("apps/user-application/src/test", RAW_THROW)).toEqual([]);
		const helper = "apps/user-application/src/test/form-page.ts";
		expect(readFileSync(join(ROOT, helper), "utf8")).toContain("throw new TypeError(");
		expect(pluginMessages(helper)).toEqual([]);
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

const SUBCLASS_MESSAGE = /Don't declare an error class/;

describe("no-error-subclass plugin", () => {
	it.each([
		"class Probe extends Error {}",
		"export class Probe extends Error {}",
		"class Probe extends TypeError {}",
		"class Probe extends RangeError {}",
		"class Probe extends AggregateError {}",
		"class Probe extends AppError {}",
		"class Probe extends InvariantError {}",
		"class Probe extends ApiError {}",
		"class Probe extends HTTPException {}",
		"export const Probe = class extends Error {}",
		"export default class extends Error {}",
		'class Probe extends Error {\n\tconstructor() {\n\t\tsuper("x");\n\t\tthis.name = "Probe";\n\t}\n}',
		// 2026-12-17: the class reached through globalThis, self or window.
		"class Probe extends globalThis.Error {}",
		"class Probe extends self.TypeError {}",
		"export class Probe extends window.RangeError {}",
		"export abstract class Probe<T> extends globalThis.Error {\n\tabstract value: T;\n}",
		"export const Probe = class extends self.Error {}",
	])("rejects %s", (declaration) => {
		expect(probeAt("packages/data-ops/src", `${declaration}\n`)).toEqual([
			expect.stringMatching(SUBCLASS_MESSAGE),
		]);
	});

	it.each([
		"apps/data-service/src",
		MIDDLEWARE,
		"apps/user-application/src/core",
		"packages/data-ops/src",
		"packages/data-ops/config",
	])("rejects an error class declared in %s", (dir) => {
		expect(probeAt(dir, "export class Probe extends Error {}\n")).toEqual([
			expect.stringMatching(SUBCLASS_MESSAGE),
		]);
	});

	it("allows a class that extends no error class", () => {
		const source = `import { WorkerEntrypoint } from "cloudflare:workers";

declare const ns: { Error: new () => object };

export class Plain {}
export class Child extends Plain {}
export class Namespaced extends ns.Error {}
export default class Entry extends WorkerEntrypoint<Env> {}
`;
		expect(probeAt("apps/data-service/src", source)).toEqual([]);
	});

	it.each([
		["packages/data-ops/src/errors.ts", "AppError and InvariantError"],
		["apps/user-application/src/core/errors.ts", "ApiError"],
	])("leaves the errors module %s alone (it declares %s)", (relPath) => {
		expect(readFileSync(join(ROOT, relPath), "utf8")).toContain("extends Error {");
		expect(pluginMessages(relPath)).toEqual([]);
	});

	it.each([
		["apps/user-application/src/test/server-fn-harness.ts", "a test helper"],
		["apps/user-application/src/test/cloudflare-workers.ts", "a test helper"],
		["packages/data-ops/src/auth/setup.test.ts", "a test"],
	])("leaves %s alone (it is %s)", (relPath) => {
		expect(readFileSync(join(ROOT, relPath), "utf8")).toContain("extends Error {");
		expect(pluginMessages(relPath)).toEqual([]);
	});

	it("leaves scripts/ alone", () => {
		expect(probeAt("scripts", "export class Probe extends Error {}\n")).toEqual([]);
	});
});

const NO_CONSOLE = "lint/suspicious/noConsole";

describe("noConsole rule", () => {
	it.each([
		["apps/data-service/src", ".ts"],
		[MIDDLEWARE, ".ts"],
		["apps/user-application/src/components", ".tsx"],
		["apps/user-application/src/routes", ".tsx"],
		["packages/data-ops/src", ".ts"],
	])("fails a console call in %s/*%s", (dir, ending) => {
		const diagnostics = probeDiagnostics(
			dir,
			"export const probe = () => console.error(1);\n",
			ending,
		);
		expect(diagnostics).toEqual([
			expect.objectContaining({ category: NO_CONSOLE, severity: "error" }),
		]);
	});

	it.each([
		["scripts", ".ts"],
		["apps/data-service/src", ".test.ts"],
		["apps/user-application/src", ".test.tsx"],
	])("allows a console call in %s/*%s", (dir, ending) => {
		const diagnostics = probeDiagnostics(
			dir,
			"export const probe = () => console.error(1);\n",
			ending,
		);
		expect(diagnostics.map((d) => d.category)).not.toContain(NO_CONSOLE);
	});

	it("allows a console call that carries a biome-ignore with its reason", () => {
		const source =
			"export const probe = () => {\n\t// biome-ignore lint/suspicious/noConsole: the log pipeline\n\tconsole.error(1);\n};\n";
		expect(probeDiagnostics("packages/data-ops/src", source)).toEqual([]);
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
