/**
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 *
 * Nothing here depends on today's date. How old the committed date may get is
 * the weekly job's business; a test that failed on the calendar alone would turn
 * every project made from the template red without a change to it.
 */

import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configFiles, installedRuntimes } from "./compat-date";
import { readCompatibilityDate } from "./compat-date-lib";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIGS = configFiles(ROOT);
const STALE = "2025-01-01";
const TODAY = new Date().toISOString().slice(0, 10);

/** Tools that start a Worker locally, each through its own miniflare. */
const LOCAL_TOOLS = ["cf", "@cloudflare/vite-plugin", "@cloudflare/vitest-plugin"];

/**
 * The newest date each local tool of the package in `dir` accepts, read from the
 * workerd its miniflare launches. Resolving `workerd` from the tool itself is
 * wrong: under pnpm that finds the hoisted copy, which can be another version
 * than the one that starts.
 */
function launchedRuntimeDates(dir: string): [tool: string, date: string][] {
	const from = (path: string) => createRequire(join(realpathSync(path), "package.json"));
	const dates: [string, string][] = [];
	for (const tool of LOCAL_TOOLS) {
		const toolDir = join(ROOT, dir, "node_modules", tool);
		if (!existsSync(toolDir)) continue;
		const entry = realpathSync(from(toolDir).resolve("miniflare"));
		const marker = "/node_modules/miniflare/";
		const miniflare = entry.slice(0, entry.lastIndexOf(marker) + marker.length - 1);
		const workerd = from(miniflare)("workerd") as { compatibilityDate?: unknown };
		dates.push([join(dir, "node_modules", tool), String(workerd.compatibilityDate)]);
	}
	return dates;
}

/** Source files and READMEs under `dir`, skipping what is installed, built or hidden. */
function sourceFiles(dir: string, found: string[] = []): string[] {
	for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			const skipped = entry.name.startsWith(".") || ["node_modules", "dist"].includes(entry.name);
			if (!skipped) sourceFiles(path, found);
		} else if (/\.(m?[jt]sx?|jsonc?|toml)$|^README\.md$/.test(entry.name)) {
			found.push(path);
		}
	}
	return found;
}

describe("the committed compatibilityDate", () => {
	const supported = installedRuntimes(ROOT).map((runtime) => runtime.compatibilityDate);
	const launched = CONFIGS.flatMap((file) => launchedRuntimeDates(dirname(file)));

	it("is capped by a list of runtimes that has the one each local tool launches", () => {
		expect(launched.length).toBeGreaterThan(0);
		expect(launched.filter(([, date]) => !supported.includes(date))).toEqual([]);
	});

	// workerd refuses to start on a date past its own, so a hand bump too far
	// breaks the dev server and the worker tests. The bot caps only its own bumps.
	it.each(CONFIGS)("in %s is one every installed runtime supports", (file) => {
		const current = readCompatibilityDate(readFileSync(join(ROOT, file), "utf8"), file);
		expect(supported.filter((date) => date < current)).toEqual([]);
	});

	// The bot moves the date in cloudflare.config.ts and nowhere else: a copy in a
	// test runtime's config or a README stays behind and says something else.
	it("is written in cloudflare.config.ts only", () => {
		const dated = /\bcompatibility(Date|_date)\b["']?\s*[:=]\s*["']\d{4}-\d{2}-\d{2}["']/;
		const copies = sourceFiles("")
			.filter((file) => !CONFIGS.includes(file) && !/\.test\.[cm]?[jt]sx?$/.test(file))
			.filter((file) => dated.test(readFileSync(join(ROOT, file), "utf8")));
		expect(copies).toEqual([]);
	});
});

const checkouts: string[] = [];

/** A checkout with a config dated `date` in each of `dirs`, and a `pnpm` that lists one workerd. */
function checkoutAt(dates: Record<string, string>, workerdDate?: string): string {
	const root = mkdtempSync(join(realpathSync(tmpdir()), "compat-date-"));
	checkouts.push(root);
	for (const [dir, date] of Object.entries(dates)) {
		mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(
			join(root, dir, "cloudflare.config.ts"),
			`export default {\n\t// compatibilityDate: "2020-01-01" was the first\n\tcompatibilityDate: "${date}",\n};\n`,
		);
	}

	const path = join(root, "workerd");
	mkdirSync(path);
	writeFileSync(
		join(path, "index.js"),
		`module.exports = { compatibilityDate: "${workerdDate}" };`,
	);
	const dependencies = workerdDate ? { workerd: { version: "1.fake", path } } : {};
	writeFileSync(join(root, "ls.json"), JSON.stringify([{ name: "app", path: root, dependencies }]));
	mkdirSync(join(root, "bin"));
	writeFileSync(join(root, "bin", "pnpm"), `#!/bin/sh\ncat "${root}/ls.json"\n`);
	chmodSync(join(root, "bin", "pnpm"), 0o755);
	return root;
}

/** Runs the script in `root` as the workflow does. */
function runScript(root: string, ...args: string[]) {
	const files = { GITHUB_OUTPUT: join(root, "output"), GITHUB_STEP_SUMMARY: join(root, "summary") };
	for (const file of Object.values(files)) writeFileSync(file, "");
	const { status, stdout, stderr } = spawnSync(
		join(ROOT, "node_modules/.bin/tsx"),
		[join(ROOT, "scripts/compat-date.ts"), ...args],
		{
			cwd: root,
			encoding: "utf8",
			env: {
				...process.env,
				...files,
				PATH: `${join(root, "bin")}:${process.env.PATH}`,
				STALE_THRESHOLD_DAYS: "60",
			},
			timeout: 30_000,
			killSignal: "SIGKILL",
		},
	);
	const outputs = readFileSync(files.GITHUB_OUTPUT, "utf8").trim().split("\n");
	return {
		status,
		stdout,
		stderr,
		outputs: Object.fromEntries(outputs.map((line) => line.split("="))) as Record<string, string>,
		summary: readFileSync(files.GITHUB_STEP_SUMMARY, "utf8"),
	};
}

const dateIn = (root: string, dir = ""): string => {
	const file = join(dir, "cloudflare.config.ts");
	return readCompatibilityDate(readFileSync(join(root, file), "utf8"), file);
};

afterEach(() => {
	for (const root of checkouts.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("compat-date script", () => {
	it("moves a stale date to what the runtime supports", () => {
		const root = checkoutAt({ "": STALE }, "2025-06-01");
		const run = runScript(root);
		expect(run.status, run.stderr).toBe(0);
		expect(dateIn(root)).toBe("2025-06-01");
		expect(run.outputs).toMatchObject({
			bump: "true",
			current: STALE,
			target: "2025-06-01",
			limited_by: "workerd 1.fake",
		});
		expect(run.stdout).toMatch(/^::warning title=compatibilityDate still stale::/m);
		expect(run.summary).toContain("| workerd 1.fake supports up to | `2025-06-01` |");
	}, 40_000);

	// Two Workers of one repository call each other: they run on one date.
	it("brings every Worker of a monorepo to one date, and never moves one back", () => {
		const root = checkoutAt(
			{ "apps/api": STALE, "apps/web": "2025-03-01", "packages/edge": "2025-09-09" },
			"2025-06-01",
		);
		const run = runScript(root);
		expect(run.status, run.stderr).toBe(0);
		expect(run.outputs).toMatchObject({ bump: "true", current: STALE, target: "2025-06-01" });
		expect(dateIn(root, "apps/api")).toBe("2025-06-01");
		expect(dateIn(root, "apps/web")).toBe("2025-06-01");
		expect(dateIn(root, "packages/edge")).toBe("2025-09-09");
	}, 40_000);

	it("sets every step output the workflow reads", () => {
		const workflow = readFileSync(join(ROOT, ".github/workflows/compat-date.yml"), "utf8");
		const read = [...workflow.matchAll(/steps\.plan\.outputs\.(\w+)/g)].map((match) => match[1]);
		const { outputs } = runScript(checkoutAt({ "": STALE }, "2025-06-01"));
		expect(read).toContain("bump");
		expect(read.filter((name) => !outputs[name ?? ""])).toEqual([]);
	}, 40_000);

	it("changes nothing while the date is fresh", () => {
		const root = checkoutAt({ "": TODAY }, "2025-06-01");
		const run = runScript(root);
		expect(run.status, run.stderr).toBe(0);
		expect(dateIn(root)).toBe(TODAY);
		expect(run.outputs.bump).toBe("false");
		expect(run.stdout).not.toMatch(/^::(warning|error)/m);
	}, 40_000);

	// Nothing else says the date has stopped moving: no test fails on its age.
	it("fails the run when the date is stale and no runtime supports a newer one", () => {
		const root = checkoutAt({ "": STALE }, STALE);
		const run = runScript(root);
		expect(run.status).toBe(1);
		expect(run.stdout).toMatch(/^::error title=compatibilityDate cannot move::.*workerd 1\.fake/m);
		expect(run.outputs.bump).toBe("false");
		expect(dateIn(root)).toBe(STALE);
	}, 40_000);

	it("with --check, edits nothing and exits 1 when a bump is due", () => {
		const root = checkoutAt({ "": STALE }, "2025-06-01");
		const run = runScript(root, "--check");
		expect(run.status).toBe(1);
		expect(run.stdout).toContain(`${STALE} (`);
		expect(dateIn(root)).toBe(STALE);
	}, 40_000);

	it("fails and edits no config when one of them has no date to move", () => {
		const root = checkoutAt({ "apps/api": STALE, "apps/web": STALE }, "2025-06-01");
		writeFileSync(join(root, "apps/web/cloudflare.config.ts"), "export default {};\n");
		const run = runScript(root);
		expect(run.status).not.toBe(0);
		expect(run.stderr).toContain("apps/web/cloudflare.config.ts has 0 compatibilityDate");
		expect(dateIn(root, "apps/api")).toBe(STALE);
		expect(run.outputs.bump).not.toBe("true");
	}, 40_000);

	// No installed runtime must never read as "no limit".
	it("fails without editing anything when no workerd is installed", () => {
		const root = checkoutAt({ "": STALE });
		const run = runScript(root);
		expect(run.status).not.toBe(0);
		expect(run.stderr).toContain("found no workerd");
		expect(dateIn(root)).toBe(STALE);
	}, 40_000);

	it("fails when the repository has no cloudflare.config.ts", () => {
		const run = runScript(checkoutAt({}, "2025-06-01"));
		expect(run.status).not.toBe(0);
		expect(run.stderr).toContain("No cloudflare.config.ts");
	}, 40_000);
});

describe("compat-date workflow", () => {
	const body = readFileSync(join(ROOT, ".github/workflows/compat-date.yml"), "utf8");
	/** The workflow's steps, each as its own block of text, in the order they run. */
	const steps = body.split(/\n(?= *- name:)/).slice(1);
	const indexOf = (pattern: RegExp): number => steps.findIndex((step) => pattern.test(step));

	const install = indexOf(/^\s*run: pnpm install --frozen-lockfile$/m);
	const bump = indexOf(/^\s*run: pnpm exec tsx scripts\/compat-date\.ts$/m);
	const openPr = indexOf(/uses: peter-evans\/create-pull-request@/);
	const startCi = indexOf(/^\s*run: gh workflow run [\w-]+\.yml --ref chore\/compat-date-bump$/m);

	// The script reads the installed workerd, so in a fresh checkout it needs
	// node_modules before it runs, whether or not it ends up bumping.
	it("installs dependencies before the script, on every run", () => {
		expect(install).toBeGreaterThanOrEqual(0);
		expect(install).toBeLessThan(bump);
		expect(steps[install]).not.toMatch(/^\s*if:/m);
	});

	it("runs the script on every run, under the id later steps read", () => {
		expect(steps[bump]).toMatch(/^\s*id: plan$/m);
		expect(steps[bump]).not.toMatch(/^\s*if:/m);
	});

	// A check in the job that failed would end it before the pull request exists.
	it("runs no check between the bump and the pull request", () => {
		expect(openPr).toBe(bump + 1);
		expect(steps[openPr]).toMatch(/^\s*if: steps\.plan\.outputs\.bump == 'true'$/m);
		expect(steps[openPr]).toMatch(/^\s*branch: chore\/compat-date-bump$/m);
	});

	// A pull request GITHUB_TOKEN opened starts no CI run of its own.
	it("starts CI on the pull request's branch", () => {
		expect(startCi).toBeGreaterThan(openPr);
		expect(steps[startCi]).toMatch(/^\s*if: steps\.pr\.outputs\.pull-request-operation == /m);
		expect(body).toMatch(/^\s*actions: write\b/m);
	});
});
