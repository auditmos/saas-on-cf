/**
 * Decides whether a push to main may reuse the checks its pull request already
 * passed, for .github/workflows/release.yml.
 *
 * It may when one thing is proven: a green CI run of the merged pull request's
 * last commit tested exactly the git tree that is now on main. The run says
 * which tree that was in the name of a step (`Tested tree <sha>` in ci.yml), so
 * nothing is inferred from branches or dates. Everything else, a failed API
 * call included, answers "run the checks".
 *
 * Node runs this file itself: the job that calls it installs nothing.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface PullRequest {
	number: number;
	merged_at: string | null;
	merge_commit_sha: string | null;
	head: { sha: string; repo: { full_name: string } | null };
}

export interface WorkflowRun {
	id: number;
	event: string;
	status: string | null;
	conclusion: string | null;
	head_sha: string;
	head_repository: { full_name: string } | null;
}

export interface Job {
	name: string;
	conclusion: string | null;
	steps?: Array<{ name: string; conclusion: string | null }>;
}

/** What the decision reads from GitHub. */
export interface GitHub {
	pullRequestsOf(commit: string): PullRequest[];
	/** Runs of ci.yml on a commit. */
	checksOf(commit: string): WorkflowRun[];
	jobsOf(run: number): Job[];
}

export interface Push {
	repository: string;
	commit: string;
	/** The git tree of `commit`. */
	tree: string;
}

export interface Decision {
	reuse: boolean;
	reason: string;
}

const SHA = /^[0-9a-f]{40}$/;
const TESTED_TREE = /^Tested tree ([0-9a-f]{40})$/;
/** Conclusions of a run that say nothing about the code. */
const NO_VERDICT = new Set(["cancelled", "skipped", "action_required", "stale", "neutral"]);

const runChecks = (reason: string): Decision => ({ reuse: false, reason });

/** The tree a run tested, or undefined unless every job passed and exactly one tree is named. */
export function testedTree(jobs: Job[]): string | undefined {
	if (jobs.some((job) => job.conclusion !== "success")) return undefined;
	const trees = jobs
		.flatMap((job) => job.steps ?? [])
		.filter((step) => step.conclusion === "success")
		.flatMap((step) => TESTED_TREE.exec(step.name)?.[1] ?? []);
	return trees.length === 1 ? trees[0] : undefined;
}

export function decide(push: Push, github: GitHub): Decision {
	if (!SHA.test(push.commit) || !SHA.test(push.tree)) return runChecks("the push is not readable");

	const merged = github
		.pullRequestsOf(push.commit)
		.filter((pr) => pr.merged_at !== null && pr.merge_commit_sha === push.commit);
	const [pr] = merged;
	if (!pr) return runChecks("no pull request was merged as this commit");
	if (merged.length > 1) return runChecks("several pull requests were merged as this commit");
	// A fork decides what its own workflow runs say.
	if (pr.head.repo?.full_name !== push.repository) return runChecks(`#${pr.number} is from a fork`);

	const runs = github
		.checksOf(pr.head.sha)
		.filter(
			(run) =>
				run.head_sha === pr.head.sha &&
				run.head_repository?.full_name === push.repository &&
				(run.event === "pull_request" || run.event === "workflow_dispatch"),
		);
	const finished = runs.filter(
		(run) => run.status === "completed" && !NO_VERDICT.has(run.conclusion ?? ""),
	);
	const red = finished.find((run) => run.conclusion !== "success");
	if (red) return runChecks(`run ${red.id} of #${pr.number} ended as ${red.conclusion}`);

	for (const run of finished) {
		if (testedTree(github.jobsOf(run.id)) === push.tree) {
			return { reuse: true, reason: `run ${run.id} of #${pr.number} tested tree ${push.tree}` };
		}
	}
	return runChecks(`no green run of #${pr.number} tested tree ${push.tree}`);
}

/** `decide`, for a caller that must go on: an error is a reason to run the checks. */
export function decideSafely(push: Push, github: GitHub): Decision {
	try {
		return decide(push, github);
	} catch (error) {
		return runChecks(`GitHub could not be asked: ${String(error).split("\n")[0]}`);
	}
}

const API_TIMEOUT_MS = 20_000;

function gitHub(repository: string): GitHub {
	const get = (path: string): unknown =>
		JSON.parse(
			execFileSync("gh", ["api", `repos/${repository}/${path}`], {
				encoding: "utf8",
				timeout: API_TIMEOUT_MS,
				killSignal: "SIGKILL",
				maxBuffer: 64 * 1024 * 1024,
			}),
		);
	return {
		pullRequestsOf: (commit) => get(`commits/${commit}/pulls?per_page=100`) as PullRequest[],
		checksOf: (commit) =>
			(
				get(`actions/workflows/ci.yml/runs?head_sha=${commit}&per_page=100`) as {
					workflow_runs: WorkflowRun[];
				}
			).workflow_runs,
		jobsOf: (run) => (get(`actions/runs/${run}/jobs?per_page=100`) as { jobs: Job[] }).jobs,
	};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const { GITHUB_REPOSITORY = "", GITHUB_SHA = "", GITHUB_OUTPUT } = process.env;
	const tree = execFileSync("git", ["rev-parse", `${GITHUB_SHA}^{tree}`], {
		encoding: "utf8",
	}).trim();
	const { reuse, reason } = decideSafely(
		{ repository: GITHUB_REPOSITORY, commit: GITHUB_SHA, tree },
		gitHub(GITHUB_REPOSITORY),
	);
	console.log(`${reuse ? "Reusing the pull request's checks" : "Running every check"}: ${reason}`);
	if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `reuse=${reuse}\n`);
}
