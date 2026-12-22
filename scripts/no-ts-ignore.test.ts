/**
 * Guardrail: no `@ts-ignore` in app or package source (#99). Biome's `noTsIgnore`
 * reports `//` and block comments, but not a JSX comment above a child, which
 * TypeScript obeys all the same. This looks for the plain text, so no form of
 * comment slips past.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

const GUARDED = [
	":(glob)apps/*/src/**/*.ts",
	":(glob)apps/*/src/**/*.tsx",
	":(glob)packages/**/*.ts",
	":(glob)packages/**/*.tsx",
];

const git = (root: string, ...args: string[]) =>
	execFileSync("git", args, { cwd: root, encoding: "utf8" });

function guardedFiles(root: string): string[] {
	return git(root, "ls-files", "-z", "--", ...GUARDED)
		.split("\0")
		.filter((file) => file !== "" && existsSync(join(root, file)));
}

/** `file:line` of every `@ts-ignore` in the guarded files git tracks under `root`. */
function findTsIgnore(root: string): string[] {
	return guardedFiles(root).flatMap((file) =>
		readFileSync(join(root, file), "utf8")
			.split("\n")
			.flatMap((line, index) => (line.includes("@ts-ignore") ? [`${file}:${index + 1}`] : [])),
	);
}

describe("no @ts-ignore in app or package source", () => {
	it("finds files to scan in both apps and the package", () => {
		const files = guardedFiles(repoRoot);
		for (const dir of ["apps/data-service/src/", "apps/user-application/src/", "packages/"]) {
			expect(files.some((file) => file.startsWith(dir))).toBe(true);
		}
	});

	it("contains none", () => {
		const found = findTsIgnore(repoRoot);
		expect(
			found,
			`Use \`@ts-expect-error\` with a reason instead of \`@ts-ignore\`:\n${found.join("\n")}`,
		).toEqual([]);
	});
});

describe("what the guard finds", () => {
	let root: string;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "no-ts-ignore-"));
		git(root, "init", "--quiet");
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	function found(file: string, line: string, { tracked = true } = {}): string[] {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), `export const first = 1;\n${line}\n`);
		if (tracked) git(root, "add", "--force", file);
		return findTsIgnore(root);
	}

	it.each([
		["{/* @ts-ignore */}", "apps/user-application/src/page.tsx"],
		["{/* @ts-ignore */}", "apps/user-application/src/routes/_auth/page.tsx"],
		["// @ts-ignore", "apps/data-service/src/index.ts"],
		["// @ts-ignore", "apps/data-service/src/hono/app.test.ts"],
		["// @ts-ignore", "packages/data-ops/src/errors.ts"],
		["// @ts-ignore", "packages/data-ops/config/auth.ts"],
		["/* @ts-ignore */", "apps/user-application/src/page.tsx"],
		["/* @ts-ignore */", "packages/data-ops/src/view.tsx"],
	])("%s in %s: fails, naming the file", (line, file) => {
		expect(found(file, line)).toEqual([`${file}:2`]);
	});

	it.each([
		["// @ts-expect-error the types lag behind", "apps/data-service/src/index.ts"],
		["{/* @ts-expect-error the types lag behind */}", "apps/user-application/src/page.tsx"],
		["// @ts-ignore", "scripts/probe.ts"],
		["Never `// @ts-ignore`.", "packages/data-ops/README.md"],
		["Never `// @ts-ignore`.", "apps/data-service/src/README.md"],
	])("%s in %s: passes", (line, file) => {
		expect(found(file, line)).toEqual([]);
	});

	it("a file git does not track: passes", () => {
		expect(found("packages/data-ops/dist/index.ts", "// @ts-ignore", { tracked: false })).toEqual(
			[],
		);
	});
});
