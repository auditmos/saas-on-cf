# SaaS-on-CF (Software as a Service on Cloudflare) - Data Service

Modular web application template - data service (backend package)

## Architecture

Hono HTTP API Worker: the `clients` REST endpoints behind session or bearer auth, called by the user application over a service binding or from the browser. Cloudflare primitives such as queues or Durable Objects are added here when a project needs them; none ship.

- **`wrangler.jsonc`** - Definitions for Cloudflare primitives.

### Directory Structure

#### [`src/hono/`](./src/hono/)
Hono Framework.

##### [`src/hono/handlers/`](./src/hono/handlers)
Route definitions with validation.

##### [`src/hono/middleware/`](./src/hono/middleware)
Auth (bearer token), rate limiting, and `onErrorHandler`, which writes every **thrown** error as `{ error, code, field?, requestId }` and logs each thrown `HTTPException` of 500 or more and each unexpected error once through `logUnhandledError`; an `AppError` whose status is an integer from 400 to 599 is never logged, a 5xx included; one with any other status is a logged generic 500. A thrown value that is not an `Error` reaches it through `catchNonError`, registered after the header middlewares (`requestId()`, secure headers, CORS), as a logged `NonError` and the generic 500 with their headers. A schema failure reaches it from `validate` (`src/hono/validation.ts`) as 400 `VALIDATION`, an unmatched route from `App.notFound` (`src/hono/app.ts`) as 404 `NOT_FOUND`. Not through it, deliberately: the `/health/ready` 503 readiness body, whose failed database check logs a `health_check_failed` line instead.

##### [`src/hono/services/`](./src/hono/services)
Business logic layer. Services return `Result<T>` from `@repo/data-ops/errors` for expected failures; handlers `unwrap` it, so a failure reaches `onErrorHandler` as an `AppError`.

- **`app.ts`** - Main entrypoint

##### Endpoints

Registered in [`app.ts`](./src/hono/app.ts). There are two routers and no others.

**Health** `/health`
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health/live` | - | Liveness — always 200, touches nothing |
| GET | `/health/ready` | - | Readiness — 200, or 503 with `database: "disconnected"` |

**Clients** `/clients`
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/clients` | 🔒 | List (`?limit=` 1–100, default 10; `?offset=` default 0) |
| GET | `/clients/:id` | 🔒 | Get by UUID |
| POST | `/clients` | 🔒 | Create → 201 |
| PUT | `/clients/:id` | 🔒 | Update |
| DELETE | `/clients/:id` | 🔒 | Delete → 204 |

🔒 = a Better Auth session cookie **or** `Authorization: Bearer <API_TOKEN>`.
Without a valid bearer, a missing or invalid session answers 401 `UNAUTHORIZED`;
a session lookup that fails (database down) answers the logged 500 `INTERNAL`.

The guard is `clients.use("*", requireSession)`, so it covers reads as well as
writes and applies to any route added to this router later — client names and
email addresses are not anonymously enumerable. Rate limiting is registered once
at the app boundary from the shared policy in `@repo/data-ops/rate-limit`; no
route states a threshold of its own.

The Worker serves HTTP and nothing else — there is no cron, queue, Durable
Object, or Workflow. Adding one means adding its binding or trigger to
`wrangler.jsonc` in the same change; `scripts/worker-surface.test.ts` fails on a
handler that nothing can fire, because such a handler is silently dead.

### Environment Variables

Config files in `apps/data-service/`:
- `.dev.vars` - Local development
- `.staging.vars` - Staging
- `.production.vars` - Production

Sample file with the minimum set of values - [.dev.vars.example](./.dev.vars.example). It is
the only example format this app carries, and `scripts/env-example-drift.test.ts`
keeps it exact in both directions: every var the Worker reads has a placeholder,
and every placeholder is a var something reads.

Variables the code reads:
- `DATABASE_HOST`, `DATABASE_USERNAME`, `DATABASE_PASSWORD` - PostgreSQL connection
- `API_TOKEN` - Bearer token for service-binding calls; must equal user-application's `DATA_SERVICE_API_TOKEN`
- `ALLOWED_ORIGINS` - Comma-separated CORS origins (staging and production; dev allows localhost:3000 only)
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_BASE_URL` - This Worker's own Better Auth checks a browser's session cookie with them, so both must equal user-application's. The Worker throws an `InvariantError` at startup when either is unset or `""`, and every request then answers 500
- `BETTER_AUTH_COOKIE_DOMAIN` - Optional (empty means none); when set, must equal user-application's

### Type Definition Files

This project uses two type definition files for different purposes:

| File | Purpose | Edited By |
|------|---------|-----------|
| `worker-configuration.d.ts` | Auto-generated types from Wrangler | `pnpm run cf-typegen` |
| `service-bindings.d.ts` | The `Env` interface plus any hand-written service types | Developer (manual) |

#### `worker-configuration.d.ts` (Auto-generated)

**Never edit this file manually.** It is regenerated by Wrangler and contains:
- `Cloudflare.Env` interface with all environment variables from `.dev.vars` and bindings from `wrangler.jsonc`
- Cloudflare Workers runtime types

To add a new environment variable:
1. Add it to `.dev.vars.example` (template) and `.dev.vars` (actual value)
2. Run `pnpm run cf-typegen` to regenerate types
3. The variable will appear in `Cloudflare.Env`

```bash
# Regenerate types after adding new env vars
pnpm run cf-typegen
```

#### `service-bindings.d.ts` (Manual)

Use this file **only** for custom TypeScript interfaces that aren't environment
variables — types shared across the service that Wrangler does not generate.

Its one required job is declaring `Env`, which extends the generated `BaseEnv`:
```typescript
interface Env extends BaseEnv {}
```

Lose that extends clause and every binding on `Env` silently becomes `any`,
which is what `src/service-bindings.test.ts` guards against.

**Do not** add environment variables here. Add them to `.dev.vars` instead and run `cf-typegen`.

#### Why This Separation?

- **Auto-generation safety**: `worker-configuration.d.ts` gets overwritten on each `cf-typegen` run
- **Single source of truth**: Environment variables defined in `.dev.vars` are the source
- **Type safety**: Wrangler ensures types match actual runtime bindings

### Helpers script

Sync script - synchronize secrets with remote environment

```bash
chmod +x sync-secrets.sh
./sync-secrets.sh {env}
```