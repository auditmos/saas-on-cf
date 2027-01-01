/**
 * Guardrail: CI builds data-ops before it runs the tests.
 *
 * Type-checking resolves `@repo/data-ops` to its source, but the test runners
 * resolve it to `dist/`, which is gitignored. A local checkout usually has a
 * stale `dist/` lying around, so a workflow that skips the build passes on
 * every laptop and fails only in CI with `Cannot find package
 * '@repo/data-ops/client'`.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");
const workflowsDir = resolve(repoRoot, ".github/workflows");

const TEST_STEP = /^\s*run:\s*pnpm run test(?::coverage)?\s*$/m;
const BUILD_STEP = /^\s*run:\s*pnpm run build:data-ops\s*$/m;

/** One entry per job: jobs run on separate machines, so a build in one is no use to another. */
const jobsThatTest = readdirSync(workflowsDir)
	.filter((file) => /\.ya?ml$/.test(file))
	.flatMap((file) =>
		readFileSync(resolve(workflowsDir, file), "utf8")
			.split(/^(?= {2}[\w-]+:\n)/m)
			.map((text) => ({ job: `${file} ${text.trim().split(":")[0]}`, text })),
	)
	.filter(({ text }) => TEST_STEP.test(text));

describe("jobs that run the tests", () => {
	it("exist, so this guardrail is checking something", () => {
		expect(jobsThatTest.length).toBeGreaterThan(0);
	});

	for (const { job, text } of jobsThatTest) {
		it(`${job}: builds data-ops before the test step`, () => {
			const build = BUILD_STEP.exec(text)?.index;
			const test = TEST_STEP.exec(text)?.index ?? 0;

			expect(build, `${job} runs the tests without \`pnpm run build:data-ops\``).toBeDefined();
			expect(build ?? Number.POSITIVE_INFINITY).toBeLessThan(test);
		});
	}
});
