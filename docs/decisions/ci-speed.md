# CI speed: two jobs, and no second run for a tree already tested

2027-01-01

## Decision

- `.github/workflows/ci.yml` runs two jobs side by side, `Static checks` and `Tests`. The tests stay in one job.
- `.github/workflows/release.yml` skips `ci.yml` when a green run of the merged pull request tested exactly the git tree now on `main`. Its `Plan` job decides, with `scripts/tested-tree.ts`.
- Every check runs after a direct push, for a fork's pull request, when `main` moved on, when a CI run on the pull request's last commit is red, cancelled or unfinished, when such a run could be another pull request's, and when GitHub cannot be asked.
- `release.yml`, `scripts/tested-tree.ts` and `scripts/tested-tree.test.ts` are the same files in all five templates. `scripts/ci-workflow.test.ts` is this repository's own: it guards that `ci.yml` runs every check once, none of them conditionally.

## Context

Measured on 2026-12-29, seven `Release` runs on `ubuntu-latest` (4 cores): the one `Checks` job took 72 to 103 s, and `Test` took 49 s of it (median). Every merge ran the whole job again, although the merged tree was often the one the pull request had tested.

How the tested tree is known: a `pull_request` run checks out the pull request merged into `main` as it was then, and nothing GitHub stores afterwards names that tree. So the `Tests` job puts it in the name of its last step, `Tested tree <sha>`, and the jobs API returns it.

## Alternatives considered

- **Split the tests by project, balanced by measured file times, and merge the coverage.** Measured in one run on 2027-01-01: `Tests` whole took 66 s. The two shards took 56 s and 47 s, and the job that merges their coverage needs its own checkout and install, 21 s more, so 79 s at the least: that merge stopped on a wrong report path in the experiment, so its own work is not in the figure. The coverage thresholds hold for all tests together, so the merge cannot go.
- **`isolate: false`** for the `data-service` tests, whose time is mostly module loading. 10 to 44 tests fail: they need their own module state.
- **Pre-bundling dependencies** (`deps.optimizer.ssr`) there. Bundling `hono` and `zod` failed 43 tests and saved nothing.
- **Starting the slowest project first.** No difference beyond noise in two paired runs.
- **vitest's `fsModuleCache`.** Faster, but experimental, and a stale entry could hide a failure.
- **Comparing the merged tree with the pull request branch's own tree.** That is not the tree the run tested when `main` had moved on, or when the pull request changed its base.

## Reasoning

Equal trees mean equal files, lockfile and workflow, so a second run could only repeat the first. Anything that cannot be proven runs every check, and so does a failure of `Plan`.

A run names its tree itself, by the `ci.yml` of its own merge. A run of the same commit into a branch with a weaker `ci.yml` could name any tree. So a run counts only when it can be no other pull request's: the base never changed, no `pull_request` run on the commit is older than the pull request, no run is of another branch, and no other pull request from the branch is open, has the same commit or changed since this one opened. A label can start a run on a closed pull request too.

## Trade-offs accepted

- A direct push waits about 10 s for `Plan` before its checks start.
- The checks are named `Static checks` and `Tests`, no longer `Checks`. A branch rule has to name both.
- A change to one of the three shared files has to go into all five templates.
- The repository deploys nothing from CI, so there was no unchanged part to skip, no health check and no rollback to keep.
