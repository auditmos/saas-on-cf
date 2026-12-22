# SaaS-on-CF (Software as a Service on Cloudflare) - Data Service

Modular web application template - data service (backend package)

## Architecture

Hono HTTP API Worker: the `clients` REST endpoints behind session or bearer auth, called by the user application over a service binding or from the browser. Cloudflare primitives such as queues or Durable Objects are added here when a project needs them; none ship.

- **`cloudflare.config.ts`** - The Worker and its bindings, one complete configuration per mode (`development`, `test`, `staging`, `production`). Read by the `cf` CLI; there is no Wrangler configuration file.

### Directory Structure

#### [`src/hono/`](./src/hono/)
Hono Framework.

##### [`src/hono/handlers/`](./src/hono/handlers)
Route definitions with validation.

##### [`src/hono/middleware/`](./src/hono/middleware)
Auth (session cookie or bearer token), CORS, secure headers, rate limiting, and `onErrorHandler`, which writes every **thrown** error as `{ error, code, field?, requestId }` and logs each thrown `HTTPException` of 500 or more and each unexpected error once through `logUnhandledError`; an `AppError` whose status is an integer from 400 to 599 is never logged, a 5xx included; one with any other status is a logged generic 500. A thrown value that is not an `Error` reaches it wrapped in Hono's own `Error` and is unwrapped there: a logged `NonError` and the generic 500 with the headers any other error response carries. A schema failure reaches it from `validate` (`src/hono/validation.ts`) as 400 `VALIDATION`, an unmatched route from `App.notFound` (`src/hono/app.ts`) as 404 `NOT_FOUND`. Not through it, deliberately: the `/health/ready` 503 readiness body, whose failed database check logs a `health_check_failed` line instead.

##### [`src/hono/services/`](./src/hono/services)
Business logic layer. Services return `Result<T>` from `@repo/data-ops/errors` for expected failures; handlers `unwrap` it, so a failure reaches `onErrorHandler` as an `AppError`.

- **`src/hono/app.ts`** - The Hono app: the middleware chain and the two routers
- **`src/index.ts`** - The Worker entrypoint (`WorkerEntrypoint`): initializes the database and Better Auth, then hands each request to the app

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
a session whose account is not approved yet answers 403 `NOT_APPROVED`, as the
frontend does (the root README says how to approve one); a session lookup that fails (database down) answers the logged 500 `INTERNAL`.

The guard is `clients.use("*", requireSession)`, so it covers reads as well as
writes and applies to any route added to this router later — client names and
email addresses are not anonymously enumerable. Rate limiting is registered once
at the app boundary from the shared policy in `@repo/data-ops/rate-limit`; no
route states a threshold of its own.

The Worker serves HTTP and nothing else — there is no cron, queue, Durable
Object, or Workflow. Adding one means adding its binding or trigger to
`cloudflare.config.ts` in the same change; `scripts/worker-surface.test.ts` fails on a
handler that nothing can fire, because such a handler is silently dead.

### Secrets

One file per mode, never committed, each with a committed and empty `.example` beside it:

| File | Used by |
| ---- | ------- |
| `.dev.vars` | `pnpm run dev` |
| `.dev.vars.staging` | staging's first deploy |
| `.dev.vars.production` | production's first deploy |

Each file lists every secret `cloudflare.config.ts` declares in `SECRETS`, because the
files are never merged. A secret in `OPTIONAL_SECRETS` keeps its line and may be empty.
`pnpm run dev` and every build name the secrets that are missing or empty and the keys
the config does not declare, never a value.

A Worker's first deploy uploads its file. From the repo root:

```bash
pnpm run deploy:staging:data-service --secrets-file .dev.vars.staging
pnpm run deploy:production:data-service --secrets-file .dev.vars.production
```

`cf` uploads an empty value as an empty string and any other key as one more secret, so
fix whatever the build names before that deploy. Running it again later replaces the
Worker's secrets with the file's.

After that, `pnpm run deploy:staging:data-service` keeps what is set, and stops when a secret
declared since was never set on the Worker. Set a new secret on every deployed Worker
before deploying the code that declares it. One secret is set or changed by name; the
command asks for the value and leaves the others alone:

```bash
pnpm --filter data-service exec cf workers secrets update DATABASE_PASSWORD --worker saas-on-cf-ds-staging --type secret_text
```

The Worker's name is `<projectName>-ds-<environment>`, `projectName` being the constant
at the top of `cloudflare.config.ts`. Change the secret in that mode's file too, so the
file still matches the Worker.

To add a secret:
1. Declare it in `SECRETS` in `cloudflare.config.ts` as `bindings.secret()`
2. Add its name, without a value, to the three `.dev.vars*.example` files, and its value to your own files
3. Classify it in `scripts/log-redaction.test.ts` as secret or readable

`scripts/secret-files.test.ts` fails when an example and the config disagree, when an
example carries a value, and when git or a coding agent could read one of the real files.

Variables the code reads:
- `DATABASE_HOST`, `DATABASE_USERNAME`, `DATABASE_PASSWORD` - PostgreSQL connection
- `API_TOKEN` - Bearer token for service-binding calls; must equal user-application's `DATA_SERVICE_API_TOKEN`
- `ALLOWED_ORIGINS` - Comma-separated CORS origins (staging and production; dev allows `http://localhost:3000`, `http://127.0.0.1:3000` and any `https` origin under `.localhost`, and ignores it). The dev server leaves CORS to the Worker (`cors: false` in `vite.config.mts`): Vite's own preflight answer lacks `Access-Control-Allow-Credentials`
- `SERVICE_NAME` - Not an env-file var: `cloudflare.config.ts` sets it to `projectName`, and `GET /health/ready` reports it as `service`
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_BASE_URL` - This Worker's own Better Auth checks a browser's session cookie with them, so both must equal user-application's. The Worker throws an `InvariantError` at startup when either is unset or `""`, and every request then answers 500
- `BETTER_AUTH_COOKIE_DOMAIN` - Optional (empty means none); when set, must equal user-application's

### Types

`Env` is inferred from `cloudflare.config.ts`: every binding the config declares
is a typed property, and nothing else is on it. `pnpm run cf-typegen`
(`cf workers types`) writes the declaration to `.cloudflare/types`, which is
gitignored, and `pnpm run types` runs it before `tsc`. Never edit that folder.

`src/env-types.test.ts` fails when a binding on `Env` turns into `any`.

