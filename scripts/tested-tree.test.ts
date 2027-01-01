/**
 * Guardrail: a push to main skips its checks only when a green run of its pull
 * request tested the same git tree. Every other case, an error included, runs
 * them all.
 *
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf), but for the test runner that effect-on-cf imports:
 * change one, change the others.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type GetJson, testedTree } from "./tested-tree";

const COMMIT = "a".repeat(40);
const HEAD = "b".repeat(40);
const TREE = "c".repeat(40);
const OTHER_TREE = "d".repeat(40);
const PUSH = { commit: COMMIT, tree: TREE, branch: "main" };

const PULL = {
	number: 7,
	created_at: "2027-01-01T09:00:00Z",
	updated_at: "2027-01-01T10:00:00Z",
	closed_at: "2027-01-01T10:00:00Z" as string | null,
	merged_at: "2027-01-01T10:00:00Z" as string | null,
	merge_commit_sha: COMMIT,
	base: { ref: "main", repo: { id: 1 } },
	head: { sha: HEAD, ref: "feature", repo: { id: 1, owner: { login: "acme" } } },
};
/** A pull request from the same branch, closed before this one opened. */
const EARLIER = {
	...PULL,
	number: 6,
	head: { ...PULL.head, sha: OTHER_TREE },
	updated_at: "2027-01-01T08:00:00Z",
	closed_at: "2027-01-01T08:00:00Z",
};
const RUN = {
	id: 1,
	event: "pull_request",
	status: "completed",
	conclusion: "success" as string | null,
	created_at: "2027-01-01T09:00:00Z",
	head_branch: "feature",
	head_repository: { id: 1 },
};
type Job = { conclusion: string | null; steps?: { name: string; conclusion: string | null }[] };

const named = (tree: string, conclusion = "success"): Job => ({
	conclusion: "success",
	steps: [
		{ name: "Test", conclusion: "success" },
		{ name: `Tested tree ${tree}`, conclusion },
	],
});
const GREEN: Job[] = [{ conclusion: "success" }, named(TREE)];

interface Api {
	pulls?: unknown;
	runs?: (typeof RUN)[];
	runCount?: number;
	/** Jobs by run id. */
	jobs?: Record<number, Job[]>;
	jobCount?: number;
	events?: string[];
	/** Every pull request from the same branch. */
	siblings?: unknown[];
}

/** GitHub's answers for a merged pull request whose CI passed on the merged tree, but for `api`. */
function github(api: Api = {}): GetJson {
	const { pulls = [PULL], runs = [RUN], runCount = runs.length, jobs = { 1: GREEN } } = api;
	return async (path) => {
		if (path.startsWith(`commits/${COMMIT}/pulls?`)) return pulls;
		if (path.startsWith(`actions/workflows/ci.yml/runs?head_sha=${HEAD}&`)) {
			return { workflow_runs: runs, total_count: runCount };
		}
		if (path.startsWith("issues/7/events?")) {
			return (api.events ?? ["head_ref_force_pushed", "merged"]).map((event) => ({ event }));
		}
		if (path.startsWith("pulls?state=all&head=acme%3Afeature&")) return api.siblings ?? [PULL];
		const id = /^actions\/runs\/(\d+)\/jobs\?/.exec(path)?.[1];
		if (!id) throw new Error(`unexpected GET ${path}`);
		const found = jobs[Number(id)] ?? [];
		return { jobs: found, total_count: api.jobCount ?? found.length };
	};
}

describe("the checks are skipped", () => {
	it("when the pull request's CI passed on the merged tree", async () => {
		expect(await testedTree(PUSH, github())).toEqual({
			tested: true,
			reason: `run 1 of #7 passed on tree ${TREE}`,
		});
	});

	it.each<[string, Api]>([
		["the run was dispatched, as the bots do", { runs: [{ ...RUN, event: "workflow_dispatch" }] }],
		[
			"the run was dispatched before the pull request opened",
			{ runs: [{ ...RUN, event: "workflow_dispatch", created_at: "2027-01-01T08:00:00Z" }] },
		],
		["the branch had a pull request before", { siblings: [PULL, EARLIER] }],
		["it had a hundred of them, all before", { siblings: [PULL, ...Array(99).fill(EARLIER)] }],
		[
			"another run never got approval, so it has no jobs",
			{ runs: [{ ...RUN, id: 2, conclusion: "failure" }, RUN] },
		],
		[
			"another green run tested another tree",
			{ runs: [RUN, { ...RUN, id: 2 }], jobs: { 1: GREEN, 2: [named(OTHER_TREE)] } },
		],
		[
			"a job does not run in this repository",
			{ jobs: { 1: [{ conclusion: "skipped" }, ...GREEN] } },
		],
	])("when %s", async (_case, api) => {
		expect((await testedTree(PUSH, github(api))).tested).toBe(true);
	});
});

describe("every check runs", () => {
	const fork = { ...PULL, head: { ...PULL.head, repo: { id: 2, owner: { login: "eve" } } } };
	const second = (conclusion: string): Api => ({
		runs: [RUN, { ...RUN, id: 2, conclusion }],
		jobs: { 1: GREEN, 2: GREEN },
	});

	it.each<[string, Api]>([
		["the commit was pushed to main directly", { pulls: [] }],
		["the pull request is not merged", { pulls: [{ ...PULL, merged_at: null }] }],
		["the commit is not the one the merge made", { pulls: [{ ...PULL, merge_commit_sha: HEAD }] }],
		[
			"the pull request went into another branch",
			{ pulls: [{ ...PULL, base: { ...PULL.base, ref: "dev" } }] },
		],
		["two pull requests claim the commit", { pulls: [PULL, PULL] }],
		["the pull request is from a fork", { pulls: [fork] }],
		["the fork is gone", { pulls: [{ ...PULL, head: { ...PULL.head, repo: null } }] }],
		["CI never ran", { runs: [] }],
		["CI is still running", { runs: [RUN, { ...RUN, status: "in_progress", conclusion: null }] }],
		["CI failed", { runs: [{ ...RUN, conclusion: "failure" }] }],
		["CI timed out", { runs: [{ ...RUN, conclusion: "timed_out" }] }],
		["CI passed once and failed once", second("failure")],
		["CI passed once and was cancelled once", second("cancelled")],
		["the pull request had another base", { events: ["base_ref_changed"] }],
		["its base branch was deleted", { events: ["automatic_base_change_succeeded"] }],
		["its base was rewritten", { events: ["base_ref_force_pushed"] }],
		["there are more events than one page", { events: Array(100).fill("labeled") }],
		["a run is of another branch with the commit", { runs: [{ ...RUN, head_branch: "side" }] }],
		["a run is of a fork's branch", { runs: [{ ...RUN, head_repository: { id: 2 } }] }],
		[
			"a run is older than the pull request",
			{ runs: [RUN, { ...RUN, id: 2, created_at: "2027-01-01T08:59:59Z" }] },
		],
		[
			"another pull request is open from the branch",
			{ siblings: [PULL, { ...EARLIER, closed_at: null }] },
		],
		[
			"an earlier one changed while this one was open",
			{ siblings: [PULL, { ...EARLIER, updated_at: "2027-01-01T09:30:00Z" }] },
		],
		["an earlier one had the same commit", { siblings: [PULL, { ...EARLIER, head: PULL.head }] }],
		[
			"more pull requests changed meanwhile than one page holds",
			{ siblings: Array(100).fill({ ...EARLIER, updated_at: "2027-01-01T09:30:00Z" }) },
		],
		["the run came from a push", { runs: [{ ...RUN, event: "push" }] }],
		["there are more runs than one page", { runCount: 101 }],
		["there are more jobs than one page", { jobCount: 101 }],
		["CI tested another tree, as main moved", { jobs: { 1: [named(OTHER_TREE)] } }],
		["the run names no tree", { jobs: { 1: [{ conclusion: "success" }] } }],
		["the run names two trees", { jobs: { 1: [named(TREE), named(OTHER_TREE)] } }],
		["the step with the tree did not run", { jobs: { 1: [named(TREE, "skipped")] } }],
		["a job failed in a run called green", { jobs: { 1: [...GREEN, { conclusion: "failure" }] } }],
		["an answer has another shape", { pulls: { message: "Not Found" } }],
	])("when %s", async (_case, api) => {
		const verdict = await testedTree(PUSH, github(api));
		expect(verdict.tested).toBe(false);
		expect(verdict.reason).not.toBe("");
	});

	it.each([{ commit: "" }, { tree: "" }])("when the push is not readable: %o", async (part) => {
		expect((await testedTree({ ...PUSH, ...part }, github())).tested).toBe(false);
	});

	it.each(["commits/", "actions/workflows/", "issues/", "pulls?", "actions/runs/"])(
		"when GET %s fails",
		async (prefix) => {
			const get = github();
			const failing: GetJson = async (path) => {
				if (path.startsWith(prefix)) throw new Error("GET answered 503");
				return get(path);
			};
			expect(await testedTree(PUSH, failing)).toEqual({
				tested: false,
				reason: "could not tell: GET answered 503",
			});
		},
	);
});

const workflow = (name: string): string =>
	readFileSync(join(import.meta.dirname, "..", ".github", "workflows", name), "utf8");
const expression = (body: string): string => `\${{ ${body} }}`;

describe("release.yml", () => {
	const [, plan = "", ci = "", release = ""] = workflow("release.yml").split(
		/^ {2}(?:plan|ci|release):\n/m,
	);
	const TESTED = "needs.plan.result == 'success' && needs.plan.outputs.tested == 'true'";

	it("asks the script, with a token that cannot write", () => {
		expect(plan).toContain("run: node scripts/tested-tree.ts\n");
		expect(plan).toContain(
			"permissions:\n      actions: read\n      contents: read\n      pull-requests: read\n    outputs:",
		);
	});

	it("runs the checks unless the script clearly says they passed", () => {
		expect(ci).toContain("needs: plan\n");
		expect(ci).toContain(`if: ${expression(`!cancelled() && !(${TESTED})`)}\n`);
		expect(ci).toContain("uses: ./.github/workflows/ci.yml\n");
	});

	it("releases after green checks, or after a skip the script asked for", () => {
		const skipped = `(needs.ci.result == 'skipped' && ${TESTED})`;
		expect(release).toContain("needs: [plan, ci]\n");
		expect(release).toContain(
			`if: ${expression(`!cancelled() && (needs.ci.result == 'success' || ${skipped})`)}\n`,
		);
	});
});

describe("ci.yml", () => {
	const ci = workflow("ci.yml");

	it("names the tree it tested in one step, as the script reads it", () => {
		expect(ci.match(/git rev-parse 'HEAD\^\{tree\}'/g)).toHaveLength(1);
		expect(ci.match(/^ +- name: Tested tree \$\{\{ [\w.-]+ \}\}$/gm)).toHaveLength(1);
	});

	// A check that a pull request skipped would be missing from what the run vouches for.
	it("leaves nothing out of a pull request's run", () => {
		expect(ci).not.toMatch(/^ +(- )?if:.*github\.(event|ref|head_ref|base_ref|actor)/m);
		expect(ci).not.toMatch(/^ +continue-on-error:/m);
	});
});
