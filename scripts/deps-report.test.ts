/**
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 */

import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findMajors, parseOutdated, renderReport } from "./deps-report-lib";

const ROOT = resolve(import.meta.dirname, "..");

const HONO_5 = JSON.stringify({ hono: { current: "4.2.0", latest: "5.0.0" } });
const HONO_6 = JSON.stringify({ hono: { current: "4.2.0", latest: "6.0.0" } });
/** The issue an earlier run opened for `scan`. */
const issueFor = (scan: string) => ({
	number: 7,
	body: renderReport(findMajors(parseOutdated(scan))).body,
});

const sandboxes: string[] = [];

interface Sandbox {
	/** What `pnpm outdated` prints, and its exit status. */
	scan: string;
	scanStatus?: number;
	issues?: { number: number; body: string }[];
	labels?: string[];
}

/** A directory whose `pnpm` and `gh` answer from files, and where `gh` records every call. */
function sandbox({ scan, scanStatus = 1, issues = [], labels = [] }: Sandbox): string {
	const root = mkdtempSync(join(realpathSync(tmpdir()), "deps-report-"));
	sandboxes.push(root);
	writeFileSync(join(root, "scan"), scan);
	writeFileSync(join(root, "issues.json"), JSON.stringify(issues));
	writeFileSync(join(root, "labels.json"), JSON.stringify(labels.map((name) => ({ name }))));
	mkdirSync(join(root, "bin"));
	writeFileSync(join(root, "bin", "pnpm"), `#!/bin/sh\ncat "${root}/scan"\nexit ${scanStatus}\n`);
	writeFileSync(
		join(root, "bin", "gh"),
		[
			"#!/bin/sh",
			`echo "$@" >> "${root}/gh.log"`,
			'case "$1 $2" in',
			`"label list") cat "${root}/labels.json" ;;`,
			`"issue list") cat "${root}/issues.json" ;;`,
			`"issue create") cat > "${root}/body.md"; echo "https://github.com/o/r/issues/8" ;;`,
			`"issue edit") cat > "${root}/body.md" ;;`,
			"esac",
			"",
		].join("\n"),
	);
	for (const tool of ["pnpm", "gh"]) chmodSync(join(root, "bin", tool), 0o755);
	return root;
}

/** Runs the script in `root` as the workflow does, and returns what it asked of `gh`. */
function runScript(root: string, ...args: string[]) {
	const summary = join(root, "summary");
	const { status, stdout, stderr } = spawnSync(
		join(ROOT, "node_modules/.bin/tsx"),
		[join(ROOT, "scripts/deps-report.ts"), ...args],
		{
			cwd: root,
			encoding: "utf8",
			env: {
				...process.env,
				GITHUB_STEP_SUMMARY: summary,
				PATH: `${join(root, "bin")}:${process.env.PATH}`,
			},
			timeout: 30_000,
			killSignal: "SIGKILL",
		},
	);
	const read = (file: string): string =>
		existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "";
	return {
		status,
		stdout,
		stderr,
		calls: read("gh.log").trim().split("\n").filter(Boolean),
		body: read("body.md"),
		summary: read("summary"),
	};
}

afterEach(() => {
	for (const root of sandboxes.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("deps-report script", () => {
	it("opens one labelled issue for the majors, and creates the labels the repository lacks", () => {
		const run = runScript(sandbox({ scan: HONO_5, labels: ["dependencies"] }));

		expect(run.stderr).toBe("");
		expect(run.status).toBe(0);
		expect(run.calls.filter((call) => call.startsWith("label create"))).toEqual([
			expect.stringMatching(/^label create deps-report /),
			expect.stringMatching(/^label create automated /),
		]);
		expect(run.calls.at(-1)).toBe(
			"issue create --title chore(deps): major upgrades available --body-file - --label deps-report --label dependencies --label automated",
		);
		expect(run.body).toContain("| `hono` | `4.2.0` | `5.0.0` |");
		expect(run.summary).toContain("| `hono` | `4.2.0` | `5.0.0` |");
	}, 40_000);

	it("leaves an issue that already lists exactly these", () => {
		const run = runScript(sandbox({ scan: HONO_5, issues: [issueFor(HONO_5)] }));

		expect(run.status).toBe(0);
		expect(run.calls).toEqual([expect.stringMatching(/^issue list /)]);
	}, 40_000);

	it("rewrites the issue when the list changed, and says so in a comment", () => {
		const run = runScript(sandbox({ scan: HONO_6, issues: [issueFor(HONO_5)] }));

		expect(run.status).toBe(0);
		expect(run.calls.slice(1)).toEqual([
			"issue edit 7 --body-file -",
			expect.stringMatching(/^issue comment 7 --body /),
		]);
		expect(run.body).toContain("`6.0.0`");
	}, 40_000);

	it("closes the issue once no major is left", () => {
		const run = runScript(sandbox({ scan: "{}", scanStatus: 0, issues: [issueFor(HONO_5)] }));

		expect(run.status).toBe(0);
		expect(run.calls.slice(1)).toEqual([expect.stringMatching(/^issue close 7 --comment /)]);
		expect(run.summary).toContain("None available.");
	}, 40_000);

	it("opens its own issue beside one that only shares the label", () => {
		const issues = [{ number: 3, body: "Written by a person, labelled by hand." }];
		const run = runScript(sandbox({ scan: HONO_5, issues, labels: ["deps-report"] }));

		expect(run.status).toBe(0);
		expect(run.calls.some((call) => call.startsWith("issue create "))).toBe(true);
		expect(run.calls.some((call) => /^issue (edit|close) /.test(call))).toBe(false);
	}, 40_000);

	// A scan that failed is not a scan that found nothing: the issue stays as it is.
	it.each([
		["prints an error", "ERR_PNPM_FETCH_500 registry is down", 1],
		["exits with a status of its own", "{}", 2],
	])(
		"fails and touches no issue when pnpm outdated %s",
		(_case, scan, scanStatus) => {
			const run = runScript(sandbox({ scan, scanStatus, issues: [issueFor(HONO_5)] }));

			expect(run.status).not.toBe(0);
			expect(run.stderr).toContain("pnpm outdated");
			expect(run.calls).toEqual([]);
		},
		40_000,
	);

	it("prints the report and asks nothing of gh with --dry-run", () => {
		const run = runScript(sandbox({ scan: HONO_5 }), "--dry-run");

		expect(run.status).toBe(0);
		expect(run.stdout).toContain("| `hono` | `4.2.0` | `5.0.0` |");
		expect(run.calls).toEqual([]);
	}, 40_000);
});

describe("deps-report workflow", () => {
	const body = readFileSync(join(ROOT, ".github/workflows/deps-report.yml"), "utf8");
	const steps = body.split(/\n(?= *- name:)/).slice(1);
	const indexOf = (pattern: RegExp): number => steps.findIndex((step) => pattern.test(step));
	const report = indexOf(/^\s*run: pnpm exec tsx scripts\/deps-report\.ts$/m);

	it("runs monthly, off the top of the hour, and on request", () => {
		const [, minute, dayOfMonth] = /cron: "(\d+) \d+ (\S+) \* \*"/.exec(body) ?? [];
		expect(Number(minute)).toBeGreaterThan(0);
		expect(dayOfMonth).toBe("1");
		expect(body).toMatch(/^ {2}workflow_dispatch:/m);
	});

	it("may write issues and nothing else", () => {
		const permissions = /^permissions:\n((?: {2}.*\n)+)/m.exec(body)?.[1];
		expect(permissions).toBe("  contents: read\n  issues: write\n");
	});

	it("installs, then runs the script with a token for gh", () => {
		expect(indexOf(/^\s*run: pnpm install --frozen-lockfile$/m)).toBeLessThan(report);
		expect(steps[report]).toMatch(/^\s*GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}$/m);
		expect(steps[report]).toMatch(/^\s*GH_REPO: \$\{\{ github\.repository \}\}$/m);
	});

	it("is the script `pnpm run deps:report` runs", () => {
		const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
			scripts: Record<string, string>;
		};
		expect(scripts["deps:report"]).toBe("tsx scripts/deps-report.ts");
	});
});
