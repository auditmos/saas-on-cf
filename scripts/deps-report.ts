/**
 * Keeps one issue that lists the major upgrades available, for
 * .github/workflows/deps-report.yml. deps-report-lib.ts decides what the issue
 * says and what happens to it; this file asks pnpm and gh.
 *
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 *
 *   pnpm run deps:report             opens, rewrites or closes the issue (needs GH_TOKEN)
 *   pnpm run deps:report --dry-run   prints the report and touches no issue
 */

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
	DepsReportError,
	findMajors,
	isReport,
	type MajorUpgrade,
	type OpenReport,
	parseOutdated,
	planIssueAction,
	renderReport,
	renderTable,
} from "./deps-report-lib";

/** The issue's labels. The job finds its issue again by the first. */
const LABELS = [
	{ name: "deps-report", color: "5319e7", description: "The issue the Deps report job keeps" },
	{ name: "dependencies", color: "0366d6", description: "Dependency updates" },
	{ name: "automated", color: "ededed", description: "Opened by a workflow" },
] as const;
const [TRACKING_LABEL] = LABELS;

function availableMajors(): MajorUpgrade[] {
	// pnpm exits 1 when something is outdated, and prints the same JSON either way.
	const { status, stdout, stderr, error } = spawnSync(
		"pnpm",
		["outdated", "-r", "--format", "json"],
		{ encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
	);
	if (error) throw new DepsReportError(`pnpm outdated: ${error.message}`);
	if (status !== 0 && status !== 1) {
		throw new DepsReportError(`pnpm outdated exited ${status}: ${stderr.trim()}`);
	}
	return findMajors(parseOutdated(stdout));
}

function gh(args: string[], input?: string): string {
	try {
		return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 16 * 1024 * 1024 });
	} catch (error) {
		const { stderr, message } = error as { stderr?: string; message: string };
		throw new DepsReportError(`gh ${args.slice(0, 2).join(" ")}: ${stderr?.trim() || message}`);
	}
}

/** A repository made from the template has none of the labels yet. */
function createMissingLabels(): void {
	const listed = JSON.parse(gh(["label", "list", "--json", "name", "--limit", "500"])) as {
		name: string;
	}[];
	const existing = new Set(listed.map((label) => label.name));
	for (const { name, color, description } of LABELS) {
		if (existing.has(name)) continue;
		gh(["label", "create", name, "--color", color, "--description", description]);
	}
}

function openReports(): OpenReport[] {
	const listed = JSON.parse(
		gh([
			"issue",
			"list",
			"--state",
			"open",
			"--label",
			TRACKING_LABEL.name,
			"--json",
			"number,body",
			"--limit",
			"100",
		]),
	) as OpenReport[];
	return listed.filter((issue) => isReport(issue.body)).sort((a, b) => a.number - b.number);
}

function main(): void {
	const majors = availableMajors();
	const report = renderReport(majors);
	console.log(`deps report: ${report.count} major upgrade(s) available`);

	const { GITHUB_STEP_SUMMARY } = process.env;
	if (GITHUB_STEP_SUMMARY) {
		const table = report.count > 0 ? renderTable(majors) : "None available.";
		appendFileSync(GITHUB_STEP_SUMMARY, `## Major upgrades\n\n${table}\n`);
	}
	if (process.argv.includes("--dry-run")) {
		console.log(`\n${report.title}\n\n${report.body}`);
		return;
	}

	const plan = planIssueAction(openReports(), report);
	switch (plan.action) {
		case "none":
			console.log("No issue is open, and none is needed.");
			return;
		case "skip":
			console.log(`Issue #${plan.issue} already lists exactly these.`);
			return;
		case "create": {
			createMissingLabels();
			const labels = LABELS.flatMap(({ name }) => ["--label", name]);
			const url = gh(
				["issue", "create", "--title", report.title, "--body-file", "-", ...labels],
				report.body,
			);
			console.log(`Opened ${url.trim()}`);
			return;
		}
		case "update":
			gh(["issue", "edit", String(plan.issue), "--body-file", "-"], report.body);
			// An edited body notifies nobody; a comment does.
			gh(["issue", "comment", String(plan.issue), "--body", "The list above changed."]);
			console.log(`Rewrote issue #${plan.issue}.`);
			return;
		case "close":
			gh([
				"issue",
				"close",
				String(plan.issue),
				"--comment",
				"No major upgrade is left. A new issue opens when the next one appears.",
			]);
			console.log(`Closed issue #${plan.issue}.`);
			return;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
