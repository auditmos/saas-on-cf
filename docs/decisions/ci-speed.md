# CI speed: two jobs, and no second run for a tree already tested

2027-01-01

## Decision

- `.github/workflows/ci.yml` runs two jobs side by side, `Static checks` and `Tests`. The tests stay in one job.
- `.github/workflows/release.yml` skips `ci.yml` when a green run of the merged pull request tested exactly the git tree now on `main`. `scripts/reuse-checks.mts` decides; `scripts/reuse-checks.test.ts` covers it and the workflow lines it depends on.

## Context

Measured on 2026-12-29, seven `Release` runs on `ubuntu-latest` (4 cores): the one `Checks` job took 72 to 103 s, and `Test` took 49 s of it (median). Every merge ran the whole job again, although the merged tree was often the one the pull request had tested.

How the tested tree is known: a `pull_request` run checks out the pull request merged into `main` as it was then, and nothing GitHub stores afterwards names that tree. So the `Tests` job puts it in the name of its last step, and the jobs API returns it.

## Alternatives considered

- **Split the tests by project, balanced by measured file times, and merge the coverage.** Measured in one run on 2027-01-01: `Tests` whole took 66 s. The two shards took 56 s and 47 s, and the job that merges their coverage needs its own checkout and install, 21 s more, so 79 s at the least: that merge stopped on a wrong report path in the experiment, so its own work is not in the figure. The coverage thresholds hold for all tests together, so the merge cannot go.
- **`isolate: false`** for the `data-service` tests, whose time is mostly module loading. 10 to 44 tests fail: they need their own module state.
- **Pre-bundling dependencies** (`deps.optimizer.ssr`) there. Bundling `hono` and `zod` failed 43 tests and saved nothing.
- **Starting the slowest project first.** No difference beyond noise in two paired runs.
- **vitest's `fsModuleCache`.** Faster, but experimental, and a stale entry could hide a failure.
- **Comparing the merged tree with the pull request branch's own tree.** That is not the tree the run tested when `main` had moved on, or when the pull request changed its base.

## Reasoning

Equal trees mean equal files, lockfile and workflow, so a second run could only repeat the first. Anything that cannot be proven runs every check, and so does the decision job failing.

## Trade-offs accepted

- A push that reuses nothing waits for the decision job first.
- The checks are named `Static checks` and `Tests`, no longer `Checks`. A branch rule has to name both.
- `release.yml` was the same file in all five templates. The others need `scripts/reuse-checks.mts`, its test and the `Tested tree` steps of `ci.yml` to take this version.
- The repository deploys nothing from CI, so there was no unchanged part to skip, no health check and no rollback to keep.
