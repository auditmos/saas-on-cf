/**
 * Guardrail: the two dependency lanes stay separate.
 *
 * The weekly bot updates and opens a PR, and it runs in minor mode so a pre-1.0
 * minor — breaking under semver — is never merged unread. The report lane
 * exists because that policy leaves those updates invisible, not because the
 * policy is wrong. Loosening the weekly bot to cover them would auto-merge
 * breaking changes, so the report opens an issue and stops there.
 *
 * Both halves are easy to erode with a one-line edit, in opposite directions:
 * widening taze's mode, or letting the report lane start opening PRs.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

function read(relativePath: string): string {
	return readFileSync(resolve(repoRoot, relativePath), "utf8");
}

describe("weekly minor-and-patch lane", () => {
	it("keeps taze in minor mode, so pre-1.0 minors are never auto-merged", () => {
		expect(
			read("taze.config.ts"),
			'taze must stay in minor mode — "latest"/"major" would auto-merge breaking changes',
		).toMatch(/mode:\s*"minor"/);
	});

	it("still opens a pull request", () => {
		expect(read(".github/workflows/deps-update.yml")).toContain("peter-evans/create-pull-request");
	});
});

// The weekly job checks nothing itself. A check that failed there ended the job
// before the pull request existed, so the bump reached nobody. The pull request
// always opens, and CI runs on its branch, where a failure is a red check on a
// diff. The same job runs in all five templates.
describe("weekly job", () => {
	const workflow = read(".github/workflows/deps-update.yml");
	const commands = workflow
		.split("\n")
		.map((line) => /^\s*run:\s+(.+?)\s*$/.exec(line)?.[1])
		.filter((command): command is string => command !== undefined);
	const openPr = workflow.indexOf("uses: peter-evans/create-pull-request@");

	it("bumps, resolves the lockfile, then syncs what follows the bumped packages", () => {
		expect(commands.slice(0, 4)).toEqual([
			"pnpm install --frozen-lockfile",
			"pnpm run deps:update",
			"pnpm install --no-frozen-lockfile",
			"pnpm run --if-present deps:sync",
		]);
	});

	// The bump installs releases nobody has reviewed, and their install scripts run.
	it("gives the job that installs packages no token that can write", () => {
		const [bump = "", openPr = ""] = workflow.split(/^ {2}open-pr:$/m);
		expect(bump).toMatch(/^permissions:\n {2}contents: read$/m);
		expect(bump).toContain("persist-credentials: false");
		expect(bump).not.toMatch(/^\s*[\w-]+:\s*write/m);
		expect(bump).not.toContain("secrets.");
		expect(openPr).toMatch(/^ {6}contents: write$/m);
		expect(openPr).not.toMatch(/uses: (pnpm\/|actions\/setup-node)|run: (pnpm|npm|npx|node)\b/);
	});

	it("runs no check that could stop the pull request from opening", () => {
		expect(openPr).toBeGreaterThan(0);
		expect(workflow.slice(0, openPr)).not.toMatch(
			/run:\s*pnpm run (lint:ci|types|build:data-ops|bundle:check|test|test:coverage|knip)\s*$/m,
		);
	});

	it("opens the pull request as github-actions[bot], so CODEOWNERS requests the review", () => {
		// A personal token would make its owner the author, and GitHub requests
		// no review from the author: that request is the email.
		expect(workflow).toMatch(/^\s*token: \$\{\{ secrets\.GITHUB_TOKEN \}\}\s*$/m);
		expect(workflow).not.toMatch(/secrets\.(?!GITHUB_TOKEN\b)\w+/);
		expect(read(".github/CODEOWNERS")).toMatch(/^\*\s+@\S+/m);
	});

	it("starts CI on its branch once the pull request is open", () => {
		// GitHub parks the `pull_request` run of a GITHUB_TOKEN pull request
		// until someone approves it. A dispatched run needs no approval.
		expect(workflow.indexOf("gh workflow run ci.yml --ref chore/deps-update")).toBeGreaterThan(
			openPr,
		);
		expect(workflow).toMatch(/^\s*actions:\s*write/m);
		expect(read(".github/workflows/ci.yml")).toMatch(/^\s*workflow_dispatch:/m);
	});

	it("comments on a pull request it updated, so the owner hears of it again", () => {
		expect(workflow).toMatch(
			/if: steps\.pr\.outputs\.pull-request-operation == 'updated'\n(?:.*\n)*?\s*run: gh pr comment "\$PR_NUMBER"/,
		);
	});

	it("is scheduled weekly, off the top of the hour", () => {
		// GitHub delays scheduled runs the most at minute 0.
		const cron = /- cron: "(\S+) \S+ \* \* 1"/.exec(workflow);
		expect(cron).not.toBeNull();
		expect(cron?.[1]).not.toBe("0");
	});
});

// Majors only: an update outside the caret range of the installed version, so
// a pre-1.0 minor counts. The same job runs in all five templates.
describe("monthly major report lane", () => {
	const workflow = read(".github/workflows/deps-report.yml");

	it("is scheduled monthly, off the top of the hour", () => {
		// GitHub delays scheduled runs the most at minute 0.
		const cron = /- cron: "(\S+) \S+ (\d+) \* \*"/.exec(workflow);
		expect(cron, "one day of the month, every month").not.toBeNull();
		expect(cron?.[1]).not.toBe("0");
	});

	it("runs the report script, the one `pnpm deps:report` runs", () => {
		expect(workflow).toMatch(/^\s*run:\s*pnpm exec tsx scripts\/deps-report\.ts\s*$/m);

		const { scripts = {} } = JSON.parse(read("package.json")) as {
			scripts?: Record<string, string>;
		};
		expect(scripts["deps:report"]).toBe("tsx scripts/deps-report.ts");
	});

	it("can write issues", () => {
		expect(workflow).toMatch(/^\s*issues:\s*write/m);
	});

	it("opens no pull request — the upgrade decision stays human", () => {
		expect(workflow).not.toContain("create-pull-request");
		expect(workflow).not.toMatch(/pull-requests:\s*write/);
	});

	it("never runs an updating taze mode, which would write bumps into the tree", () => {
		expect(workflow).not.toMatch(/deps:(update|major:update)/);
	});
});
