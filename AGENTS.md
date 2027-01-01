# saas-on-cf

Monorepo: TanStack Start frontend + Hono API backend on Cloudflare Workers.

## This repository is a template

auditmos/saas-on-cf is a GitHub template that new projects start from. It is not an application. While `origin` points to it:

- **Never deploy it, and never recommend, offer or plan a deployment**, to staging or production, not even as a next step or as an untested item. The deploy scripts and environments are for the projects made from it.
- Keep the placeholder names, domains and resource IDs. Never ask for real ones, or for secrets.
- Never run `init-project` in this checkout, because it renames the template. Test it in a temporary copy.
- Judge a change by what every new project will inherit, and verify it with the local checks and CI.

In a project made from the template, `origin` is another repository: ignore this section, or delete it.

## Packages

| Package | Purpose |
|---------|---------|
| `packages/data-ops` | Shared DB layer (Drizzle, Zod, Better Auth) |
| `apps/data-service` | REST API (Hono on CF Workers) |
| `apps/user-application` | SSR Frontend (TanStack Start on CF Workers) |

Each has its own `AGENTS.md` with package-specific patterns. Every coding agent reads these files; never add a `CLAUDE.md`, because Claude Code then reads that instead.

## Commands

```bash
pnpm run init-project             # name the project, create env files, set custom domains (--help lists flags)
pnpm run setup                    # install + build data-ops
pnpm dev                          # both apps, on 3000 and 8788
pnpm run dev:user-application     # frontend dev (port 3000)
pnpm run dev:data-service         # API dev (port 8788)
pnpm dev:portless                 # opt-in: both, at https://<name>.localhost and https://api.<name>.localhost
pnpm run deploy:staging:data-service        # data-service first: user-application binds it by name
pnpm run deploy:staging:user-application
pnpm run deploy:production:data-service
pnpm run deploy:production:user-application
pnpm run db:seed:dev / db:seed:staging / db:seed:production
pnpm run lint                     # check all (formatting + linting)
pnpm run lint:fix                 # auto-fix all
pnpm run bundle:check             # build frontend and check Brotli budgets (after build:data-ops)
pnpm run test                     # run all tests
pnpm run test:watch               # watch mode
pnpm run test:coverage            # with coverage report; fails under the thresholds in vitest.config.ts
pnpm run knip                     # unused files, exports and dependencies
```

## Named local URLs (portless)

`pnpm dev:portless` runs both `dev` scripts behind portless, which gives each app its port in `PORT` and both URLs in `PORTLESS_URL_*`. `scripts/portless.ts` is the one place that reads those URLs; without them everything is as before. Never put a `--port` back into a `dev` script.

- The first run asks for `sudo` (port 443) and adds a certificate authority to the system's trust store. An agent never accepts that: start a proxy that installs nothing first, with its own state directory, `PORTLESS_STATE_DIR=<scratch> PORTLESS_PORT=1355 pnpm exec portless proxy start --unprivileged --https --skip-trust -p 1355`, run `pnpm dev:portless` with the same two variables, and stop it with `pnpm exec portless proxy stop`
- Bypass, without the proxy: `PORTLESS=0 pnpm dev:portless` at the root runs the root's `dev` script, both apps on 3000 and 8788; `PORTLESS=0 pnpm exec portless` in an app's folder runs that app. `pnpm exec portless clean` undoes what portless installed
- A linked git worktree gets its own URLs (`https://<branch>.<name>.localhost`) and its own local Worker names. A new worktree first needs its `.dev.vars` files in both apps and `pnpm run setup`
- Sign-in is shared between the checkouts of one project: the cookie domain is `<name>.localhost`
- CI, builds and deploys never use portless

## Commits and releases

A pull request runs `.github/workflows/ci.yml`, two jobs side by side. `Static checks`: the peer-dependency check (`pnpm peers check`), data-ops build, lint, types, knip and the bundle budgets. `Tests`: data-ops build and the tests with the coverage thresholds. The two bots that open pull requests start the same workflow on their branch.

Commits follow Conventional Commits. A push to `main` runs `.github/workflows/release.yml`: it calls `ci.yml`, so the same checks run there as `CI / Static checks` and `CI / Tests`, then semantic-release (`.releaserc.json`), which cuts a release for a `feat:`, `fix:`, `perf:`, `revert:` or `refactor:` commit and none for `docs:`, `chore:`, `build:` or `test:`. The git hooks run `lint:ci` before a commit and `types` and `knip` before a push.

`release.yml` skips `ci.yml` in one case: a green run of the merged pull request tested exactly the git tree now on `main`. Its `Plan` job asks `scripts/tested-tree.ts`, which reads the tree from the name of a step of that run (`Tested tree <sha>`, written at the end of `Tests`). A direct push, a fork's pull request, a `main` that moved on, a red, cancelled or unfinished run beside the green one, a run that could be another pull request's (the base changed, the run is older or of another branch, or another pull request from the branch is open, has the same commit or changed since this one opened) and a failed API call all run every check. Never skip them on anything weaker, such as a green pull request alone. `release.yml`, `scripts/tested-tree.ts` and its test are the same files in all five templates: change one, change the others. Why, and why the tests are not split across jobs: `docs/decisions/ci-speed.md`.

## Verification

Lint auto-runs via PostToolUse hook on Edit/Write (biome check --write).
Max 500 lines per source file — split if exceeding.

<important if="you have finished implementing or modifying code">
Run manually before declaring done:
1. `pnpm run types` — type-check all packages and `scripts/` (no build needed; consumers read data-ops source)
2. `pnpm run test` — run all tests
</important>

## Cloudflare documentation

Read Cloudflare's current documentation before changing Worker configuration, instead of recalling it: the `cloudflare-docs` MCP server is configured in `.mcp.json` at the repository root, for sessions started anywhere in the workspace. `apps/user-application/.mcp.json` adds shadcn's.

## Documentation

These files are read as instructions, not as background. Anything they describe
has to exist — `scripts/doc-truth.test.ts` fails when one names a path that does
not resolve. Document what was built, not what is planned; a specification for
unbuilt software reads to the next agent as something to extend.

Never create separate md files for reviews/audits/analyses unless explicitly asked.
