# saas-on-cf

Monorepo: TanStack Start frontend + Hono API backend on Cloudflare Workers.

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
pnpm run dev:user-application     # frontend dev (port 3000)
pnpm run dev:data-service         # API dev (port 8788)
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

## Commits and releases

A pull request runs `.github/workflows/ci.yml`: data-ops build, lint, types, the bundle budgets, tests with the coverage thresholds, and knip. The two bots that open pull requests start the same workflow on their branch.

Commits follow Conventional Commits. A push to `main` runs `.github/workflows/release.yml`: lint, types, the bundle budgets, tests and knip, then semantic-release (`.releaserc.json`), which cuts a release for a `feat:`, `fix:`, `perf:`, `revert:` or `refactor:` commit and none for `docs:`, `chore:`, `build:` or `test:`. The git hooks run `lint:ci` before a commit and `types` and `knip` before a push.

## Verification

Lint auto-runs via PostToolUse hook on Edit/Write (biome check --write).
Max 500 lines per source file — split if exceeding.

<important if="you have finished implementing or modifying code">
Run manually before declaring done:
1. `pnpm run types` — type-check all packages (no build needed; consumers read data-ops source)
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
