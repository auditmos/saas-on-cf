/**
 * Guardrail: a push to main skips its checks only when a green run of its pull
 * request tested the same git tree. Every other case, an error included, runs
 * them all.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	type Decision,
	decideSafely,
	type GitHub,
	type Job,
	type PullRequest,
	testedTree,
	type WorkflowRun,
} from "./reuse-checks.mts";

const REPOSITORY = "acme/app";
const COMMIT = "a".repeat(40);
const HEAD = "b".repeat(40);
const TREE = "c".repeat(40);
const OTHER_TREE = "d".repeat(40);

const pullRequest = (over: Partial<PullRequest> = {}): PullRequest => ({
	number: 7,
	merged_at: "2027-01-01T10:00:00Z",
	merge_commit_sha: COMMIT,
	head: { sha: HEAD, repo: { full_name: REPOSITORY } },
	...over,
});

const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({
	id: 1,
	event: "pull_request",
	status: "completed",
	conclusion: "success",
	head_sha: HEAD,
	head_repository: { full_name: REPOSITORY },
	...over,
});

const jobs = (tree: string, conclusion = "success"): Job[] => [
	{
		name: "Static checks",
		conclusion: "success",
		steps: [{ name: "Lint", conclusion: "success" }],
	},
	{ name: "Tests", conclusion, steps: [{ name: `Tested tree ${tree}`, conclusion: "success" }] },
];

interface World {
	pulls?: PullRequest[];
	runs?: WorkflowRun[];
	jobsByRun?: Record<number, Job[]>;
	push?: Partial<{ repository: string; commit: string; tree: string }>;
}

function decideIn({ pulls = [pullRequest()], runs = [run()], jobsByRun, push }: World): Decision {
	const github: GitHub = {
		pullRequestsOf: () => pulls,
		checksOf: () => runs,
		jobsOf: (id) => (jobsByRun ?? { 1: jobs(TREE) })[id] ?? [],
	};
	return decideSafely({ repository: REPOSITORY, commit: COMMIT, tree: TREE, ...push }, github);
}

describe("the checks are reused", () => {
	it("when a green run of the merged pull request tested the pushed tree", () => {
		expect(decideIn({})).toEqual({ reuse: true, reason: `run 1 of #7 tested tree ${TREE}` });
	});

	it("when the run was dispatched, as the two bots do", () => {
		expect(decideIn({ runs: [run({ event: "workflow_dispatch" })] }).reuse).toBe(true);
	});

	it.each(["cancelled", "action_required", "skipped"])(
		"when another run of the same commit was %s, which says nothing about the code",
		(conclusion) => {
			expect(decideIn({ runs: [run({ id: 2, conclusion }), run()] }).reuse).toBe(true);
		},
	);

	it("when only the second green run tested the pushed tree", () => {
		const runs = [run({ id: 2 }), run()];
		expect(decideIn({ runs, jobsByRun: { 1: jobs(TREE), 2: jobs(OTHER_TREE) } }).reuse).toBe(true);
	});
});

describe("every check runs", () => {
	it.each<[string, World]>([
		["the run tested another tree", { jobsByRun: { 1: jobs(OTHER_TREE) } }],
		["the run names no tree", { jobsByRun: { 1: [{ name: "Tests", conclusion: "success" }] } }],
		["the run's jobs are missing", { jobsByRun: {} }],
		["a job of the run failed", { jobsByRun: { 1: jobs(TREE, "failure") } }],
		["a job of the run was skipped", { jobsByRun: { 1: jobs(TREE, "skipped") } }],
		["the run failed", { runs: [run({ conclusion: "failure" })] }],
		["the run timed out", { runs: [run({ conclusion: "timed_out" })] }],
		["one run passed and another failed", { runs: [run(), run({ id: 2, conclusion: "failure" })] }],
		["the run has not finished", { runs: [run({ status: "in_progress", conclusion: null })] }],
		["the run was cancelled", { runs: [run({ conclusion: "cancelled" })] }],
		["no run exists", { runs: [] }],
		["the run is of another commit", { runs: [run({ head_sha: COMMIT })] }],
		["the run came from a push", { runs: [run({ event: "push" })] }],
		["the run is a fork's", { runs: [run({ head_repository: { full_name: "eve/app" } })] }],
		["the commit was pushed without a pull request", { pulls: [] }],
		["the pull request is not merged", { pulls: [pullRequest({ merged_at: null })] }],
		[
			"the pull request was merged as another commit",
			{ pulls: [pullRequest({ merge_commit_sha: HEAD })] },
		],
		["two pull requests were merged as the commit", { pulls: [pullRequest(), pullRequest()] }],
		[
			"the pull request is from a fork",
			{ pulls: [pullRequest({ head: { sha: HEAD, repo: { full_name: "eve/app" } } })] },
		],
		[
			"the pull request's repository is gone",
			{ pulls: [pullRequest({ head: { sha: HEAD, repo: null } })] },
		],
		["the pushed tree is unknown", { push: { tree: "" } }],
		["the pushed commit is unknown", { push: { commit: "" } }],
	])("when %s", (_case, world) => {
		expect(decideIn(world).reuse).toBe(false);
	});

	it.each(["pullRequestsOf", "checksOf", "jobsOf"] as const)("when %s fails", (call) => {
		const github: GitHub = {
			pullRequestsOf: () => [pullRequest()],
			checksOf: () => [run()],
			jobsOf: () => jobs(TREE),
			[call]: () => {
				throw new Error("HTTP 502\nbody");
			},
		};
		expect(decideSafely({ repository: REPOSITORY, commit: COMMIT, tree: TREE }, github)).toEqual({
			reuse: false,
			reason: "GitHub could not be asked: Error: HTTP 502",
		});
	});
});

describe("testedTree", () => {
	it("names no tree when two steps name one", () => {
		expect(testedTree([...jobs(TREE), ...jobs(OTHER_TREE)])).toBeUndefined();
	});

	it("names no tree when the step did not run", () => {
		const steps = [{ name: `Tested tree ${TREE}`, conclusion: "skipped" }];
		expect(testedTree([{ name: "Tests", conclusion: "success", steps }])).toBeUndefined();
	});
});

const workflow = (name: string): string =>
	readFileSync(resolve(import.meta.dirname, "../.github/workflows", name), "utf8");

/** Each job's text, by its key. */
function jobsIn(text: string): Map<string, string> {
	const parts = text.slice(text.indexOf("\njobs:\n")).split(/^ {2}([\w-]+):\n/m);
	return new Map(
		parts.flatMap((part, i) => (i % 2 === 1 ? [[part, parts[i + 1] ?? ""] as const] : [])),
	);
}

describe("ci.yml", () => {
	const ci = jobsIn(workflow("ci.yml"));

	it("runs each check once, and no job or step conditionally", () => {
		const commands = [...workflow("ci.yml").matchAll(/^ +run: pnpm (.+)$/gm)].map((m) => m[1]);
		expect(
			commands.filter((command) => !/^(install|run build:data-ops)/.test(command ?? "")),
		).toEqual([
			"peers check",
			"run lint:ci",
			"run types",
			"run knip",
			"run bundle:check",
			"run test:coverage",
		]);
		expect(workflow("ci.yml")).not.toMatch(/^ +(if|continue-on-error):/m);
	});

	it("names the tree it tested after the tests, as the script reads it", () => {
		const tests = ci.get("tests") ?? "";
		const step = tests.indexOf(`- name: Tested tree \${{ steps.tree.outputs.sha }}`);
		expect(step).toBeGreaterThan(tests.indexOf("run: pnpm run test:coverage"));
		expect(tests).toContain(
			`id: tree\n        run: echo "sha=$(git rev-parse 'HEAD^{tree}')" >> "$GITHUB_OUTPUT"`,
		);
	});
});

describe("release.yml", () => {
	const release = jobsIn(workflow("release.yml"));

	it("runs the checks unless the decision says to reuse them, also when the decision fails", () => {
		expect(release.get("ci")).toContain(
			`if: \${{ !cancelled() && needs.reuse.outputs.reuse != 'true' }}`,
		);
		expect(release.get("reuse")).toContain("run: node scripts/reuse-checks.mts");
	});

	it("releases after green checks, or after a skip the decision asked for", () => {
		expect(release.get("release")).toContain("needs: [reuse, ci]");
		expect(release.get("release")).toContain(
			`if: \${{ !cancelled() && (needs.ci.result == 'success' || (needs.ci.result == 'skipped' && needs.reuse.outputs.reuse == 'true')) }}`,
		);
	});

	it("gives the decision a token that cannot write", () => {
		expect(release.get("reuse")).toMatch(
			/permissions:\n {6}actions: read\n {6}contents: read\n {6}pull-requests: read\n {4}\w/,
		);
	});
});
