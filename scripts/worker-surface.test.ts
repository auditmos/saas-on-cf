/**
 * Guardrail: a Worker declares only the surface its configuration can trigger.
 *
 * This repository is a public template, so every file in it teaches. A Durable
 * Object nothing binds, a Workflow nothing registers, a `scheduled()` method
 * whose cron sits commented out — each reads as a worked example, and none of
 * them run. The failure is silent: no deploy errors, the handler is simply
 * never called, and a fork learns a pattern that does not work.
 *
 * The rule is therefore symmetrical with `cloudflare.config.ts`. If the code
 * declares an event handler, some mode must declare the trigger that fires it;
 * if the code defines a platform class, some mode must declare or bind it. Deleting the example
 * satisfies the rule and so does wiring it — keeping one side without the other
 * does not.
 *
 * The second half checks the same claim from the dead-code detector's side: an
 * ignore entry is an assertion that a path exists and is deliberately unused.
 * Once the path is gone the entry is a stale exemption, silently widening what
 * knip will not look at.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";
import { modesOf, repoRoot, WORKERS, type WorkerSettings } from "./worker-config";

const SKIP_DIRS = new Set([
	"node_modules",
	"dist",
	"coverage",
	".cloudflare",
	".wrangler",
	".turbo",
	".cache",
]);

function walkFiles(absoluteDir: string): string[] {
	const found: string[] = [];

	for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = join(absoluteDir, entry.name);
		if (entry.isDirectory()) found.push(...walkFiles(full));
		else found.push(full);
	}

	return found;
}

/** Sources a Worker actually ships — tests declare nothing the platform runs. */
function workerSources(absoluteDir: string): { path: string; text: string }[] {
	return walkFiles(absoluteDir)
		.filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
		.map((path) => ({ path: relative(repoRoot, path), text: readFileSync(path, "utf8") }));
}

function definedIn(sources: { path: string; text: string }[], pattern: RegExp): string[] {
	return sources.filter((source) => pattern.test(source.text)).map((source) => source.path);
}

describe("Worker surface is wired to something that can trigger it", () => {
	for (const project of WORKERS) {
		const modes = modesOf(project).map(({ worker }) => worker);
		/** A trigger or a binding in any one mode counts. */
		const declaredAnywhere = (has: (worker: WorkerSettings) => boolean) => modes.some(has);
		const hasTrigger = (type: string) =>
			declaredAnywhere((worker) =>
				(worker.triggers ?? []).some((trigger) => trigger.type === type),
			);
		/** A class is reachable through its `exports` declaration or through a binding to it. */
		const declares = (type: string) =>
			declaredAnywhere((worker) =>
				[...Object.values(worker.exports ?? {}), ...Object.values(worker.env ?? {})].some(
					(declared) => declared.type === type,
				),
			);
		const entryPath = join(project.dir, modes[0]?.entrypoint ?? "src/index.ts");
		const entry = readFileSync(resolve(repoRoot, entryPath), "utf8");
		const sources = workerSources(resolve(repoRoot, project.dir, "src"));

		it(`${project.name}: exports a scheduled handler only with a cron trigger declared`, () => {
			const exportsHandler = /^\s*(?:async\s+)?scheduled\s*\(/m.test(entry);

			expect(
				exportsHandler && !hasTrigger("scheduled"),
				`${entryPath} exports scheduled() but no mode declares triggers.scheduled() — the handler can never fire`,
			).toBe(false);
		});

		it(`${project.name}: exports a queue handler only with a queue consumer declared`, () => {
			const exportsHandler = /^\s*(?:async\s+)?queue\s*\(/m.test(entry);

			expect(
				exportsHandler && !hasTrigger("queue"),
				`${entryPath} exports queue() but no mode declares triggers.queue() — the handler can never fire`,
			).toBe(false);
		});

		it(`${project.name}: defines a Durable Object only with one declared`, () => {
			const defining = definedIn(sources, /class\s+\w+\s+extends\s+DurableObject\b/);

			expect(
				declares("durable-object") ? [] : defining,
				`${project.configPath} declares no Durable Object export or binding, so these classes are unreachable`,
			).toEqual([]);
		});

		it(`${project.name}: defines a Workflow only with one declared`, () => {
			const defining = definedIn(sources, /class\s+\w+\s+extends\s+WorkflowEntrypoint\b/);

			expect(
				declares("workflow") ? [] : defining,
				`${project.configPath} declares no Workflow export or binding, so these classes are unreachable`,
			).toEqual([]);
		});
	}
});

function globToRegExp(glob: string): RegExp {
	const pattern = glob
		.split("/")
		.map((segment) =>
			segment === "**"
				? ".+"
				: segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"),
		)
		.join("/");
	return new RegExp(`^${pattern}$`);
}

interface KnipIgnores {
	ignore?: string[];
	ignoreIssues?: Record<string, string[]>;
}

interface KnipConfig extends KnipIgnores {
	workspaces?: Record<string, KnipIgnores>;
}

/** knip.jsonc carries comments, which `JSON.parse` rejects. */
function readKnipConfig(): KnipConfig {
	const { config, error } = ts.readConfigFile(resolve(repoRoot, "knip.jsonc"), ts.sys.readFile);
	expect(error, "knip.jsonc parses").toBeUndefined();
	return config as KnipConfig;
}

describe("knip ignore entries name paths that exist", () => {
	const knip = readKnipConfig();
	const workspaces = Object.entries(knip.workspaces ?? {});

	it("declares at least one workspace to check", () => {
		expect(workspaces.length).toBeGreaterThan(0);
	});

	for (const [workspace, settings] of workspaces) {
		const ignores = [...(settings.ignore ?? []), ...Object.keys(settings.ignoreIssues ?? {})];
		if (ignores.length === 0) continue;

		it(`${workspace}: every ignore entry matches a real file`, () => {
			const root = resolve(repoRoot, workspace);
			const files = walkFiles(root).map((path) => relative(root, path));

			const stale = ignores.filter((glob) => {
				const matcher = globToRegExp(glob);
				return !files.some((file) => matcher.test(file));
			});

			expect(
				stale,
				`knip.jsonc workspaces["${workspace}"] exempts paths that no longer exist — a stale exemption widens what knip stops looking at`,
			).toEqual([]);
		});
	}
});
