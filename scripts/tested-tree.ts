/**
 * Decides whether a push to main needs the CI checks again, for
 * .github/workflows/release.yml. It does not when the merged pull request's own
 * CI run was green on exactly the files that are now on main.
 *
 * A run says what it tested in the name of a step of ci.yml, `Tested tree <sha>`:
 * the git tree it checked out. For a pull request that is its merge with main as
 * it was then, so a main that moved in between gives another tree.
 *
 * A run writes that name itself, by the ci.yml of its own merge. So it counts only
 * when it can be no other pull request's: one from the same commit into a branch
 * with a weaker ci.yml could otherwise vouch for any tree.
 *
 * Anything else answers "run the checks": a direct push, a pull request from a
 * fork, a run that is red, cancelled or still going, an API error.
 *
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 *
 *   node scripts/tested-tree.ts    writes `tested=true|false` to $GITHUB_OUTPUT
 *
 * It runs before anything is installed, on the runner's own Node.js: built-ins
 * only, and no import of another script.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** More than this would be a second page: not looked at, so not trusted. */
const PER_PAGE = 100;
const SHA = /^[0-9a-f]{40,64}$/;
/** The pull request had another base, whose ci.yml its run may have used. */
const BASE_MOVED = ["base_ref_changed", "automatic_base_change_succeeded", "base_ref_force_pushed"];
const TESTED_TREE = /^Tested tree ([0-9a-f]{40,64})$/;

export interface Push {
	commit: string;
	/** The git tree of `commit`. */
	tree: string;
	branch: string;
}

export interface Verdict {
	tested: boolean;
	reason: string;
}

/** GETs a path under `/repos/{owner}/{repo}/`; throws when the answer is not a 2xx. */
export type GetJson = (path: string) => Promise<unknown>;

interface Pull {
	number: number;
	created_at: string;
	updated_at: string;
	closed_at: string | null;
	merged_at: string | null;
	merge_commit_sha: string | null;
	base: { ref: string; repo: { id: number } };
	head: { sha: string; ref: string; repo: { id: number; owner: { login: string } } | null };
}

interface Run {
	id: number;
	event: string;
	status: string | null;
	conclusion: string | null;
	created_at: string;
	head_branch: string | null;
	head_repository: { id: number } | null;
}

interface Job {
	conclusion: string | null;
	steps?: { name: string; conclusion: string | null }[];
}

const checks = (reason: string): Verdict => ({ tested: false, reason });

/**
 * The one tree a green run names. A job may be skipped: ci.yml skips one only by
 * repository, so a push would skip it too.
 */
function treeOf(jobs: Job[]): string | undefined {
	if (jobs.some(({ conclusion }) => conclusion !== "success" && conclusion !== "skipped")) {
		return undefined;
	}
	const trees = jobs
		.flatMap(({ steps = [] }) => steps)
		.filter(({ conclusion }) => conclusion === "success")
		.flatMap(({ name }) => TESTED_TREE.exec(name)?.[1] ?? []);
	return trees.length === 1 ? trees[0] : undefined;
}

/** Why a CI run on the pull request's last commit may be another one's, if it may. */
async function doubtAbout(pull: Pull, runs: Run[], get: GetJson): Promise<string | undefined> {
	const { number, head, created_at } = pull;
	const events = (await get(`issues/${number}/events?per_page=${PER_PAGE}`)) as { event: string }[];
	if (events.length >= PER_PAGE || events.some(({ event }) => BASE_MOVED.includes(event))) {
		return `the base of #${number} may have changed`;
	}
	const foreign = runs.find(
		(run) => run.head_branch !== head.ref || run.head_repository?.id !== head.repo?.id,
	);
	if (foreign) return `run ${foreign.id} is of another branch than #${number}`;

	// Times are ISO 8601 in UTC, so they compare as text.
	const older = runs.find((run) => run.event === "pull_request" && run.created_at < created_at);
	if (older) return `run ${older.id} is older than #${number}`;

	// With no other pull request open from this branch since, every run is this one's.
	const from = encodeURIComponent(`${head.repo?.owner.login}:${head.ref}`);
	const siblings = (await get(
		`pulls?state=all&head=${from}&sort=updated&direction=desc&per_page=${PER_PAGE}`,
	)) as Pull[];
	const beside = siblings.find(
		(each) => each.number !== number && (!each.closed_at || each.closed_at >= created_at),
	);
	if (beside) return `#${beside.number} was open from the same branch as #${number}`;
	const last = siblings[PER_PAGE - 1];
	return last && last.updated_at >= created_at
		? `#${number} has too many pull requests beside it to read`
		: undefined;
}

/** What the CI runs of a merged pull request say about `tree`, all of them together. */
async function readRuns(pr: string, runs: Run[], tree: string, get: GetJson): Promise<Verdict> {
	let green: number | undefined;
	for (const { id, event, status, conclusion } of runs) {
		if (status !== "completed") return checks(`run ${id} of ${pr} has not finished`);
		const { jobs, total_count } = (await get(`actions/runs/${id}/jobs?per_page=${PER_PAGE}`)) as {
			jobs: Job[];
			total_count: number;
		};
		// A bot's `pull_request` run that nobody approved has no jobs, and says nothing.
		if (total_count === 0) continue;
		// Every one of them: a commit that passed once and failed once is not green.
		if (conclusion !== "success") return checks(`run ${id} of ${pr} ended as ${conclusion}`);
		const ofPull = event === "pull_request" || event === "workflow_dispatch";
		if (ofPull && total_count === jobs.length && treeOf(jobs) === tree) green = id;
	}
	if (green === undefined) return checks(`no green run of ${pr} tested tree ${tree}`);
	return { tested: true, reason: `run ${green} of ${pr} passed on tree ${tree}` };
}

async function decide({ commit, tree, branch }: Push, get: GetJson): Promise<Verdict> {
	if (!SHA.test(commit) || !SHA.test(tree)) return checks("the push has no readable commit");

	const pulls = (await get(`commits/${commit}/pulls?per_page=${PER_PAGE}`)) as Pull[];
	const merged = pulls.filter(
		(each) => each.merged_at && each.merge_commit_sha === commit && each.base.ref === branch,
	);
	const [pull] = merged;
	if (!pull || merged.length !== 1) return checks("the commit is not one merged pull request");
	const pr = `#${pull.number}`;
	if (pull.head.repo?.id !== pull.base.repo.id) return checks(`${pr} is from a fork`);

	const { workflow_runs, total_count } = (await get(
		`actions/workflows/ci.yml/runs?head_sha=${pull.head.sha}&per_page=${PER_PAGE}`,
	)) as { workflow_runs: Run[]; total_count: number };
	if (total_count !== workflow_runs.length) return checks(`${pr} has too many CI runs to read`);
	const doubt = await doubtAbout(pull, workflow_runs, get);
	return doubt ? checks(doubt) : readRuns(pr, workflow_runs, tree, get);
}

/** Never rejects: what cannot be read has not been shown to be tested. */
export async function testedTree(push: Push, get: GetJson): Promise<Verdict> {
	try {
		return await decide(push, get);
	} catch (error) {
		return checks(`could not tell: ${error instanceof Error ? error.message : String(error)}`);
	}
}

async function main(): Promise<void> {
	const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
	const { GITHUB_SHA = "", GITHUB_REF_NAME = "", GITHUB_OUTPUT } = process.env;
	const get: GetJson = async (path) => {
		const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${GITHUB_TOKEN}`,
			},
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
		return response.json();
	};
	const tree = execFileSync("git", ["rev-parse", `${GITHUB_SHA}^{tree}`], {
		encoding: "utf8",
	}).trim();
	const push = { commit: GITHUB_SHA, tree, branch: GITHUB_REF_NAME };
	const { tested, reason } = await testedTree(push, get);
	console.log(`${tested ? "Skipping the checks" : "Running every check"}: ${reason}`);
	if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `tested=${tested}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
