import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");
const SOURCE_ROOT = "apps/data-service/src";

function sourceFiles(): string[] {
	return readdirSync(resolve(repoRoot, SOURCE_ROOT), { recursive: true, encoding: "utf8" })
		.filter((path) => path.endsWith(".ts"))
		.map((path) => `${SOURCE_ROOT}/${path}`);
}

/**
 * A raw `zValidator` answers Zod's parse result as its 400 body. `validate` in
 * `hono/validation.ts` throws `validationError` instead, so every validation
 * failure answers the contract body (#74). Tests included: they exercise the
 * same entry point the handlers use.
 */
describe("data-service validates requests only through validate", () => {
	it("finds data-service source to scan", () => {
		expect(sourceFiles().length).toBeGreaterThan(0);
	});

	it("names @hono/zod-validator only in hono/validation.ts", () => {
		const importers = sourceFiles().filter((path) =>
			readFileSync(resolve(repoRoot, path), "utf8").includes("@hono/zod-validator"),
		);

		expect(importers).toEqual(["apps/data-service/src/hono/validation.ts"]);
	});
});
