/**
 * Guardrail: ci.yml runs every check once and leaves none out, and names the
 * tree it tested only after the tests have passed.
 *
 * A push to main skips its checks on the word of a pull request's run
 * (scripts/tested-tree.ts), so a check missing from that run is missing twice.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ci = readFileSync(resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");

describe("ci.yml", () => {
	it("runs each check once, and no job or step conditionally", () => {
		const commands = [...ci.matchAll(/^ +run: pnpm (.+)$/gm)].map((m) => m[1] ?? "");
		expect(commands.filter((command) => !/^(install|run build:data-ops)/.test(command))).toEqual([
			"peers check",
			"run lint:ci",
			"run types",
			"run knip",
			"run bundle:check",
			"run test:coverage",
		]);
		expect(ci).not.toMatch(/^ +(- )?(if|continue-on-error):/m);
	});

	it("names the tree it tested at the end of the job that runs the tests", () => {
		const tests = ci.split(/^ {2}tests:\n/m)[1] ?? "";
		const steps = [...tests.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
		expect(steps.slice(-3)).toEqual([
			"Test",
			"Read the tested tree",
			`Tested tree \${{ steps.tree.outputs.sha }}`,
		]);
		expect(tests).toContain(
			`id: tree\n        run: echo "sha=$(git rev-parse 'HEAD^{tree}')" >> "$GITHUB_OUTPUT"`,
		);
	});
});
