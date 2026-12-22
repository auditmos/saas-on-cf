# data-service

Cloudflare Worker API exposing data-ops queries via Hono REST endpoints.

## Stack

- Hono (Cloudflare Workers adapter)
- WorkerEntrypoint class pattern
- Consumes `@repo/data-ops` for DB queries and Zod schemas

## Structure

```
src/
├── index.ts              # Worker entrypoint, initializes DB
└── hono/
    ├── app.ts            # Hono app, middleware chain, routes
    ├── handlers/         # Route handlers (thin, delegate to services)
    ├── services/         # Business logic, calls data-ops queries
    └── middleware/       # cors, secure-headers, session-auth, rate-limiter, error-handler
```

This Worker serves HTTP and nothing else. Adding a cron, queue, Durable Object,
or Workflow means adding the binding or trigger to `cloudflare.config.ts` in the same
change — `scripts/worker-surface.test.ts` fails on a handler nothing can fire.

## Patterns

See `hono.md` and `error-handling.md` rules for handler/service/query patterns and Result/AppError details.

## Endpoints

- `GET /health/live` - liveness (instant 200)
- `GET /health/ready` - readiness (checks DB)
- `GET|POST|PUT|DELETE /clients/*` - CRUD (all routes require a session cookie or the service Bearer token; the router guard is `use("*")`, so new routes are protected by default). Only an absent or invalid session is a 401; a session whose account is not approved (`user.approved` is not `true`) is a 403 `NOT_APPROVED`, the frontend's own gate; a session lookup that throws is never caught, so it is the logged 500 `INTERNAL`

<important if="you are adding or modifying middleware in data-service">
## Middleware Order (in app.ts)

1. `requestId()` - Hono's built-in (`hono/request-id`): keeps a caller's `X-Request-Id` of 1–255 characters of `[A-Za-z0-9_=-]`, else `cf-ray`, else a random UUID; sets the header before the handler runs
2. `createSecureHeadersMiddleware()` - response security headers
3. `onError` - global error handler
4. `createCorsMiddleware()` - CORS headers
5. `catchNonError` (`middleware/error-handler.ts`) - hands a thrown value that is not an `Error`, which Hono's `onError` never sees, to `onErrorHandler`: a logged `NonError` record and the generic 500. After the middlewares that only add headers, so its 500 carries them, and ahead of every other middleware and route: a new header-only middleware goes above it, anything else below
6. `rateLimiter("data-service")` - metering, ahead of every route's session check
7. Route-specific: `requireSession`, `validate` (`src/hono/validation.ts`: `zValidator` whose failure throws `validationError`, answered as 400 `VALIDATION`)

Middleware rejects a request by throwing an `AppError` or an `HTTPException`, never by writing a response through its context (`c.json`, `c.text`, `c.body`, `c.html`, `c.newResponse`) or by returning a `Response` itself (`new Response(…)`, `Response.json(…)`), so `onErrorHandler` writes the body with its `requestId`. Pass `{ res }` to keep a prepared response's fields and headers: its cookies are appended beside the ones already set, its `Vary` merged, its `X-Request-Id` (which stays the request's id) and the old body's headers ignored, and any other header (`Retry-After`) replaces one of the same name. The `no-middleware-json-response` Biome plugin enforces both: the context's methods whatever the context is named, and a returned `new Response(…)` or `Response.json(…)` (2026-12-17). A destructured context passes it; review owns that.
</important>

## Dev

```bash
pnpm run dev                # local dev server (port 8788)
pnpm run deploy:staging     # cf deploy --mode staging
pnpm run deploy:production  # cf deploy --mode production
pnpm run cf-typegen         # cf workers types: Env from cloudflare.config.ts
```

## Env vars

One file per mode: `.dev.vars` (local), `.dev.vars.staging`, `.dev.vars.production`, each with an empty `.example`. `cloudflare.config.ts` declares every name in `SECRETS`; `pnpm run dev` and every build name what a file is missing, and a Worker's first deploy uploads its file with `--secrets-file` (`cloudflare-deployment.md`):
- `DATABASE_HOST`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`
- `API_TOKEN` - Bearer token for protected endpoints
- `ALLOWED_ORIGINS` - comma-separated origins (prod/staging only); optional, so it may be empty
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_BASE_URL` - this Worker's own Better Auth checks a browser's session cookie with them, so both must equal user-application's. The Worker throws an `InvariantError` at startup when either is unset or `""`
- `BETTER_AUTH_COOKIE_DOMAIN` - optional (empty means none); when set, must equal user-application's

`CLOUDFLARE_ENV` (dev | staging | production) is not set here: `cloudflare.config.ts`
declares it for every mode, and the Worker throws at startup without it. A build or
deploy without `--mode` would run in mode `production`, so `requireMode` in `vite.config.mts`
refuses a production build whose command line does not name the mode. `SERVICE_NAME`, what
`GET /health/ready` reports as `service`, is declared there too: the config's `projectName`,
which `pnpm run init-project` sets.

## Don't

- Put DB queries here - add to `@repo/data-ops/{domain}`
- Forget to rebuild data-ops before *running* against a schema change (`pnpm --filter @repo/data-ops build`) — type-checking already reads its source, tests and `cf dev` do not
- Edit `.cloudflare/` (generated types and build output) — change `cloudflare.config.ts`, then `pnpm run cf-typegen`
- Add a Wrangler configuration file or the `wrangler` package — `cf` reads only `cloudflare.config.ts` (`cloudflare-deployment.md`)
