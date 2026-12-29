/**
 * Moves a stale `compatibilityDate` as far as every installed workerd supports,
 * for .github/workflows/compat-date.yml. compat-date-lib.ts makes the decision;
 * this file reads, writes and reports it.
 *
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 *
 *   pnpm exec tsx scripts/compat-date.ts            edits nothing while the date is fresh
 *   pnpm exec tsx scripts/compat-date.ts --check    never edits; exits 1 when a bump is due
 *
 * It exits 1 too when the date is stale and no installed workerd supports a
 * newer one: the run goes red until the package that pins workerd is updated.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	CompatDateError,
	type CompatDatePlan,
	planCompatibilityDate,
	type Runtime,
	readCompatibilityDate,
	replaceCompatibilityDate,
	workerdPackages,
} from "./compat-date-lib";

const CONFIG = "cloudflare.config.ts";
/** Where a monorepo keeps its Workers. */
const WORKSPACE_DIRS = ["apps", "packages"];
const DEFAULT_STALE_THRESHOLD_DAYS = "60";

const load = createRequire(import.meta.url);

/** Every cloudflare.config.ts of the repository at `root`, relative to it. */
export function configFiles(root: string): string[] {
	const packages = WORKSPACE_DIRS.filter((dir) => existsSync(join(root, dir))).flatMap((dir) =>
		readdirSync(join(root, dir), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => join(dir, entry.name)),
	);
	const files = ["", ...packages]
		.map((dir) => join(dir, CONFIG))
		.filter((file) => existsSync(join(root, file)));
	if (files.length === 0) {
		throw new CompatDateError(`No ${CONFIG} at the root or under ${WORKSPACE_DIRS.join("/, ")}/`);
	}
	return files.sort();
}

/** Every installed workerd and the newest date it supports, as its package exports it. */
export function installedRuntimes(root: string): Runtime[] {
	const json = execFileSync("pnpm", ["ls", "workerd", "-r", "--depth", "99", "--json"], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 256 * 1024 * 1024,
	});
	return workerdPackages(json).map(({ version, path }) => ({
		version,
		compatibilityDate: String((load(path) as { compatibilityDate?: unknown }).compatibilityDate),
	}));
}

/** The decision in words, and the annotation it deserves on the run, if any. */
function describePlan(plan: CompatDatePlan): { decision: string; annotation?: string } {
	const update = "Update the package that pins it (`pnpm why workerd -r`)";
	switch (plan.kind) {
		case "fresh":
			return { decision: `${plan.current} is ${plan.ageDays} days old: nothing to do` };
		case "bump":
			return {
				decision: `${plan.current} (${plan.ageDays} days old) → ${plan.target}, limited by ${plan.limitedBy}`,
				annotation: plan.stillStale
					? `::warning title=compatibilityDate still stale::${plan.target} is as far as ${plan.limitedBy} goes. ${update}`
					: undefined,
			};
		case "blocked": {
			const decision = `${plan.current} is ${plan.ageDays} days old, but ${plan.limitedBy} supports nothing past ${plan.newestSupported}. ${update}`;
			return { decision, annotation: `::error title=compatibilityDate cannot move::${decision}` };
		}
	}
}

interface Report {
	plan: CompatDatePlan;
	decision: string;
	configs: readonly { file: string; date: string }[];
	runtimes: readonly Runtime[];
}

/** For the workflow: the step outputs and the job summary. */
function reportToActions({ plan, decision, configs, runtimes }: Report): void {
	const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
	if (GITHUB_OUTPUT) {
		const outputs = {
			bump: plan.kind === "bump",
			current: plan.current,
			age_days: plan.ageDays,
			...(plan.kind === "bump" ? { target: plan.target, limited_by: plan.limitedBy } : {}),
		};
		const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`);
		appendFileSync(GITHUB_OUTPUT, lines.join(""));
	}
	if (GITHUB_STEP_SUMMARY) {
		const table = [
			"| | Date |",
			"| --- | --- |",
			...configs.map(({ file, date }) => `| ${file} | \`${date}\` |`),
			...runtimes.map(
				(r) => `| workerd ${r.version} supports up to | \`${r.compatibilityDate}\` |`,
			),
		];
		appendFileSync(
			GITHUB_STEP_SUMMARY,
			`## compatibilityDate\n\n${decision}\n\n${table.join("\n")}\n`,
		);
	}
}

function main(): void {
	const root = process.cwd();
	const checkOnly = process.argv.includes("--check");
	// Every file is read and checked before any is written: all move, or none.
	const configs = configFiles(root).map((file) => {
		const source = readFileSync(join(root, file), "utf8");
		return { file, source, date: readCompatibilityDate(source, file) };
	});
	const runtimes = installedRuntimes(root);
	const plan = planCompatibilityDate({
		dates: configs.map((config) => config.date),
		today: new Date().toISOString().slice(0, 10),
		runtimes,
		staleThresholdDays: Number(process.env.STALE_THRESHOLD_DAYS || DEFAULT_STALE_THRESHOLD_DAYS),
	});

	if (plan.kind === "bump" && !checkOnly) {
		for (const { file, source, date } of configs) {
			if (date >= plan.target) continue;
			writeFileSync(join(root, file), replaceCompatibilityDate(source, plan.target, file));
		}
	}

	const { decision, annotation } = describePlan(plan);
	console.log(`compatibilityDate: ${decision}`);
	// A workflow command: GitHub shows it on the run.
	if (annotation) console.log(annotation);
	reportToActions({ plan, decision, configs, runtimes });

	if (plan.kind === "blocked" || (checkOnly && plan.kind === "bump")) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
