# SaaS-on-CF (Software as a Service on Cloudflare)

*AI agent index: [llms.txt](./llms.txt)*

Modular web application template

## Using this Template

1. Click **Use this template** on GitHub (or `gh repo create --template`).
2. `pnpm install`. Node is pinned in [.node-version](./.node-version) — fnm, nvm, nodenv, asdf and Cloudflare's build images all read it, and `engines` in the root `package.json` states the same range for pnpm. Run `fnm use` (or your manager's equivalent) first if your shell is on another major.
3. `pnpm run init-project` — prompts for a kebab-case project name, sets it in the root `package.json` and as the `projectName` constant of both `cloudflare.config.ts` (the Worker names and the health responses' `service` are built from it), names the local hosts of `pnpm dev:portless` after it in `portless.json`, copies every `*.example` template to the file it stands for (`.dev.vars{,.staging,.production}` in both apps, `apps/user-application/.env{,.staging,.production}`, `packages/data-ops/.env.{dev,staging,production}`) and, when you give it a domain, sets the Workers' custom domains and the API URL the staging and production frontends are built with (`VITE_DATA_SERVICE_URL`). Idempotent — re-runnable, never overwrites filled-in files. The script's "Next steps" output lists every field that still needs a value, and `pnpm run init-project --help` lists its flags.
4. Provision a Neon database and fill `DATABASE_HOST/USERNAME/PASSWORD` in the env files created above. Set `BETTER_AUTH_SECRET` (`openssl rand -base64 32`) and `BETTER_AUTH_BASE_URL` to the same two values in both apps' `.dev.vars*` files: data-service checks a browser's session cookie with them and refuses to start without either. `BETTER_AUTH_COOKIE_DOMAIN` is optional; when set, it is the same in both apps too. Then set the matching `DATA_SERVICE_API_TOKEN` (user application) / `API_TOKEN` (data-service) pair per environment. `pnpm run dev:*` and every build name what a file is still missing.
5. Run `pnpm run setup && pnpm run db:generate:dev && pnpm run db:migrate:dev`.
6. Start dev in two terminals: `pnpm run dev:data-service` (port 8788) and `pnpm run dev:user-application` (port 3000). Or both in one, at named `https` URLs: see [Named local URLs](#named-local-urls-optional).
7. Sign up at `/signup`, then approve the account: see [Approving an account](#approving-an-account).
8. *(Optional, when you're done with the demo)* delete the example `client` domain: `packages/data-ops/src/client/`, `apps/data-service/src/hono/handlers/client-handlers.ts` + matching service/routes, and its uses in `apps/user-application`. Then start modelling your own domain.

See [Setup](#setup) and [Deployment](#deployment) below for the full dev/deploy loop.

## What the template leaves out

None of these is wired, not even partly. Each is yours to add:

- **Payments**: no provider, no plans, no billing pages
- **Transactional email**: nothing is sent, so there is no email verification and no password reset
- **Webhooks**: no receiver, and so no signature check or idempotency
- **Multi-tenancy**: no organisations, teams or roles. The one access control past signing in is the global `approved` flag (see [Approving an account](#approving-an-account)); an approved account sees every client

Deployment is left open too. The `deploy:*` scripts run from your machine; the template does not choose any of these for you:

- **Deploys from CI**: no workflow deploys, to staging or to production, and none asks for approval
- **A migration check before a deploy**: nothing stops code from shipping ahead of its schema, so apply the environment's migrations first
- **Smart Placement**: not set on either Worker. Measure latency from where your users are before you turn it on
- **A branch rule on `main`**: CI runs on every pull request, but a failing check does not block the merge. To block it, require the `Static checks` and `Tests` checks (a release lists them as `CI / Static checks` and `CI / Tests`, or skips them when the pull request already tested the same git tree), and let the release workflow through: it pushes its changelog commit straight to `main`

The Content-Security-Policy is a development-time default to tighten before production: see "Content-Security-Policy" in the [user-application README](./apps/user-application/README.md).

## Architecture

Monorepo using [pnpm workspace](https://pnpm.io/workspaces):

- [apps/user-application](./apps/user-application/) - TanStack Start consumer-facing app
- [apps/data-service](./apps/data-service/) - Hono REST API, behind a session cookie or a service bearer token
- [packages/data-ops](./packages/data-ops/) - Shared DB layer (schemas, queries, auth)

Stack: [Better Auth](https://www.better-auth.com/docs/introduction), [Drizzle ORM](https://orm.drizzle.team/docs/overview), [Cloudflare Workers](https://developers.cloudflare.com/workers/), [Neon Postgres](https://neon.tech).

## Setup

```bash
pnpm run setup
```

Installs all dependencies and builds data-ops package.

## Development

```bash
pnpm dev                       # both apps, on the two ports below
pnpm run dev:user-application  # TanStack Start app (port 3000)
pnpm run dev:data-service      # Hono backend service (port 8788)
```

### Named local URLs (optional)

```bash
pnpm dev:portless              # both apps, through https://portless.sh
```

One command starts both apps at `https://<name>.localhost` (user-application) and `https://api.<name>.localhost` (data-service). `<name>` is the project's name: `pnpm run init-project` sets it in [portless.json](./portless.json). Several projects can run at once without a port clash. The scripts above keep working as they are, and neither way needs an edit in `.dev.vars` or `.env`: under portless the apps take their URLs and the cookie domain from the variables portless sets.

- **First run:** portless asks for `sudo` (it listens on port 443) and adds a local certificate authority to the system's trust store.
- **Undo:** `pnpm exec portless clean` removes what portless added, for every project on the machine.
- **Bypass:** `PORTLESS=0 pnpm dev:portless` starts both apps without the proxy, on ports 3000 and 8788, as `pnpm dev` does. `PORTLESS=0 pnpm exec portless`, run in `apps/user-application` or `apps/data-service`, starts that app alone, as its `dev:*` script does.
- **Git worktrees:** a linked worktree gets its own pair of URLs, prefixed with the last part of its branch name: `https://fix-ui.<name>.localhost` and `https://fix-ui.api.<name>.localhost` for `feature/fix-ui`. Its local Workers get their own names, so its frontend reaches its own data-service. A new worktree needs its own `.dev.vars` file in both apps and a `pnpm run setup`; git copies neither.
- **Sign-in is shared** between the checkouts of one project: the session cookie belongs to `<name>.localhost` and every subdomain of it.

CI, builds and deploys do not use portless.

### Database Migrations

From the repo root (proxies to `packages/data-ops`):

```bash
pnpm run db:generate:dev   # Generate migration
pnpm run db:migrate:dev    # Apply to database
pnpm run db:pull:dev       # Pull schema from DB
pnpm run db:seed:dev       # Seed sample data
pnpm run db:studio         # Open Drizzle Studio (dev only)
```

Replace `dev` with `staging` or `production` (except `db:studio`, which is dev-only). Only the `dev` migrations are committed (`packages/data-ops/src/drizzle/migrations/dev`): before an environment's first deploy, generate and apply its own with `db:generate:<environment>` and `db:migrate:<environment>`.

### Approving an account

Anyone can sign up, so every account starts unapproved: the dashboard shows it a pending screen, the server functions answer `NOT_APPROVED`, and so does the API (403). An account is approved by setting `approved` on its row of `auth_user`, in Drizzle Studio (`pnpm run db:studio`, dev) or with SQL in the Neon console of that environment's database:

```sql
update auth_user set approved = true where email = 'you@example.com';
```

The account is let in on its next request; there is no admin screen for this in the template.

### Environment Variables

- `packages/data-ops/` — `.env.dev`, `.env.staging`, `.env.production` (see [.env.example](./packages/data-ops/.env.example))
- `apps/user-application/` and `apps/data-service/` — the Worker's secrets, one file per mode: `.dev.vars` (local), `.dev.vars.staging`, `.dev.vars.production`, each with an empty `.example` beside it
- `apps/user-application/` — also `.env`, `.env.staging`, `.env.production`: what Vite builds into the browser bundle, never a secret. `VITE_DATA_SERVICE_URL` is the data-service URL the browser calls; `init-project` sets it for staging and production from your domain, and without a domain you set it to the Worker's `workers.dev` address yourself

## Testing

```bash
pnpm run test              # run all tests
pnpm run test:watch        # watch mode
pnpm run test:coverage     # with coverage report, fails under the thresholds
```

Uses [Vitest](https://vitest.dev) with workspace projects. Each package can also run tests independently via `pnpm --filter <package> test`.

## Deployment

```bash
pnpm run deploy:staging:data-service
pnpm run deploy:staging:user-application
pnpm run deploy:production:data-service
pnpm run deploy:production:user-application
```

Deploy data-service first: user-application binds it by name.

With a custom domain (`domains` in a Worker's `cloudflare.config.ts`, which `init-project` sets), the deploy creates the hostname's DNS record and certificate; a new hostname can take a couple of minutes to answer. The Worker then answers on that domain only: its `workers.dev` address returns 404.

Both Workers are configured in their `cloudflare.config.ts` and deployed with Cloudflare's [`cf` CLI](https://developers.cloudflare.com/cf/); there is no Wrangler configuration. A config returns one Worker per mode (`--mode staging`, `--mode production`). A build without `--mode` would run in mode `production` too, so each app's Vite config refuses a production build nobody asked for by name (`requireMode` in `scripts/require-mode.ts`): a forgotten flag fails instead of deploying to production.

A Worker's first deploy brings its secrets with it, from that mode's file in the app's folder:

```bash
pnpm run deploy:staging:data-service --secrets-file .dev.vars.staging
pnpm run deploy:production:data-service --secrets-file .dev.vars.production
```

Later deploys keep what is set. Each app's README says how to change one secret and what the build checks.

The dashboard's API pages call data-service from the browser, with the session cookie. In a deployed environment that needs three values, with or without a custom domain:

| Value | File | Set to |
|---|---|---|
| `VITE_DATA_SERVICE_URL` | `apps/user-application/.env.<mode>` | data-service's URL (`init-project` sets it from a domain) |
| `ALLOWED_ORIGINS` | data-service's `.dev.vars.<mode>` | the frontend's URL |
| `BETTER_AUTH_COOKIE_DOMAIN` | both apps' `.dev.vars.<mode>` | the domain both Workers share: `example.com`, or `<account>.workers.dev` without a custom domain |

On `workers.dev` that cookie reaches every Worker of the account, so use a custom domain once the account runs anything you would not trust with a session. The server-function and service-binding pages need none of the three.

### Cloudflare Account Override

`cf` uses the account you signed in to with `cf auth login`. To use another, export `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` in the shell (or the CI job) that deploys.

## Package Docs

Each package has its own `AGENTS.md` with detailed structure, patterns, and workflows. Every coding agent reads the same files. Claude Code does so from version 2.1.277 on, as long as no `CLAUDE.md` or `CLAUDE.local.md` sits beside or above them.

## Brainstormer

Planning skills ([brainstormer](https://github.com/auditmos/brainstormer)) are optional. `.claude/settings.json` does not enable them, so a clone installs only what its user chooses:

```bash
/plugin marketplace add auditmos/brainstormer
/plugin install tdd@brainstormer
```

To update to the latest brainstormer skills:

```bash
/plugin marketplace update brainstormer
```
