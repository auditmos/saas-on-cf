/**
 * Guardrail: `pnpm types` checks this folder too (#99). Its scripts run in CI and
 * before every deploy, and until 2026-12-22 nothing type-checked them.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./worker-config";

function tsc(...args: string[]) {
	const { status, stdout } = spawnSync("pnpm", ["exec", "tsc", ...args], {
		cwd: repoRoot,
		encoding: "utf8",
	});
	return { status, stdout };
}

describe("pnpm types and scripts/", () => {
	it("the root script type-checks the folder, after the packages", () => {
		const { scripts } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
			scripts: Record<string, string>;
		};
		expect(scripts.types).toMatch(/ types && tsc -p scripts$/);
	});

	it("covers every .ts and .mts file git tracks there", () => {
		const tracked = execFileSync("git", ["ls-files", "-z", "scripts/*.ts", "scripts/*.mts"], {
			cwd: repoRoot,
			encoding: "utf8",
		})
			.split("\0")
			.filter(Boolean);
		expect(tracked.length).toBeGreaterThan(0);

		const { stdout } = tsc("-p", "scripts", "--listFilesOnly");
		const checked = new Set(stdout.split("\n"));
		expect(tracked.filter((file) => !checked.has(join(repoRoot, file)))).toEqual([]);
	});

	// In a folder of its own: other tests read `scripts/` while this one runs.
	it.each([".ts", ".mts"])("fails on a type error in a %s file", (ending) => {
		const dir = mkdtempSync(join(tmpdir(), "scripts-types-"));
		const project = join(dir, "tsconfig.json");
		const probe = `probe${ending}`;
		const check = (source: string) => {
			writeFileSync(join(dir, probe), source);
			return tsc("-p", project);
		};
		writeFileSync(
			project,
			JSON.stringify({
				extends: join(repoRoot, "scripts/tsconfig.json"),
				compilerOptions: { typeRoots: [join(repoRoot, "node_modules/@types")] },
				include: ["*.ts", "*.mts"],
			}),
		);
		try {
			expect(check("export const probe: number = 1;\n")).toEqual({ status: 0, stdout: "" });
			const failed = check('export const probe: number = "x";\n');
			expect(failed.status).not.toBe(0);
			expect(failed.stdout).toContain(probe);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
