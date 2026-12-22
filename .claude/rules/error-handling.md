# Error Handling (Cross-Package)

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | data-ops |
| Shared errors module | `ErrorCode`, `codeForStatus`, `AppError`, `isAnswerableAppError`, `InvariantError`, `Result<T>`, `unwrap`, `validationError`, `isUniqueViolation`, `ErrorResponseSchema`, `logUnhandledError`, `logAuthEvent`, `logHealthCheckFailure`, `describeLoggedError` | `@repo/data-ops/errors` (`packages/data-ops/src/errors.ts`, imports only zod) |
| API services | Return `Result<T>`; handlers `unwrap` | data-service `hono/services/` |
| API renderer | `onErrorHandler` writes the body of every thrown error | data-service `hono/middleware/error-handler.ts` |
| Server functions | `serverFnErrors` turns every thrown error into what the browser receives; `appErrorAdapter` / `apiErrorAdapter` carry an `AppError` / `ApiError` there whole | user-application `core/middleware/server-fn-errors.ts`, `core/errors.ts` |
| Frontend | Throw `AppError` (from `@repo/data-ops/errors`) for this app's own failures, `await toApiError(res, fallback)` for a failed data-service response; show either through `placeError` | user-application `core/errors.ts`, `components/form-error/` |

The cross-template contract (#72), this template's adaptation and its decisions: `docs/decisions/error-handling.md`.

## Unexpected errors

`onErrorHandler` logs a thrown `HTTPException` of 500 or more and anything else unexpected through `logUnhandledError({ error, requestId, method, route, env })` from `@repo/data-ops/errors`. An `AppError` whose status is an integer from 400 to 599 is never logged, a 5xx included: that is a failure the code chose to answer with. **(2026-12-17)** An `AppError` whose status is not an integer from 400 to 599 (e.g. 600, 200, 302) is a wiring mistake, like an `InvariantError`: the renderer logs the record and answers the generic 500 `INTERNAL`. In TanStack Start, the server-function middleware does the same (it lets through only an `AppError` with a 400–599 status). Both read the rule from `isAnswerableAppError(error)` in `@repo/data-ops/errors`. One `console.error(JSON.stringify(record))`, record `{ message: "unhandled_error", requestId, method, route, error: { name, message, stack, cause } }`. `route` is the matched endpoint's pattern (`/clients/:id`), never the URL: `routePath(c, -1)` from `hono/route`, so a `*` middleware's throw logs the endpoint, not `/*`. Values of `DATABASE_HOST`, `DATABASE_PASSWORD`, `DATABASE_USERNAME`, `API_TOKEN`, `BETTER_AUTH_SECRET` and `DATA_SERVICE_API_TOKEN` of 8+ characters (counted as written) become `[redacted]`, as written and as `encodeURIComponent(value)`: every credential either Worker reads, and the database host, a secret in every template. `scripts/log-redaction.test.ts` fails when an env var declared in either app's `cloudflare.config.ts` is not classified there as secret or readable, so add a new credential to `SECRET_ENV_KEYS` in `packages/data-ops/src/errors.ts` as well. `name` is the error's own; when that is empty, not a string or `"Error"`, its constructor's name (Hono's `HTTPException` logs `"HTTPException"`); else `"Error"`. **(2026-12-17)** A thrown value that is not an `Error` is logged with `error: { name: "NonError", message }` (its text, redacted) and answered as the generic 500. **(2026-12-22)** Hono 5 hands such a value to `onError` wrapped in a plain `Error`, the value as its `cause`; `onErrorHandler` unwraps it (`thrownValue` in `error-handler.ts`), so its 500 carries the headers any other error response carries. The logger never throws: a `message` that is not a string is logged as `String(value)` (`[unreadable]` if its getter throws), and a `stack` that is not a non-empty string is left out. **(2026-12-17)** `error.cause` is `{ name, message, code? }` when the error has a `cause`: `name` and `message` described and redacted as the error's own, `code` the cause's `code` when it is a string (a Postgres SQLSTATE such as `23505` or `28P01`), redacted too. One level deep, no `stack`. A cause that is not an `Error` logs `{ name: "NonError", message }`; a cause that is `undefined` or cannot be read is left out, and a thrown non-`Error` has no `cause` key. A Drizzle query error keeps the database's reason there: its own message holds only the SQL. `describeLoggedError(error, env)` is that description, shared by every error line.

Log nothing yourself: no `console.error(err)`, no catch that logs and rethrows. The record is the one line per error, redacted. Biome's `noConsole` is an error in app source; the deliberate log lines carry a `biome-ignore` naming why: `logUnhandledError`, `logAuthEvent` and `logHealthCheckFailure` in `packages/data-ops/src/errors.ts`, and the seed's `seed_failed` line. A line that is not an error record gets a log function there. **(2026-12-17)** A health check that catches a failure, rather than letting it propagate, logs it as one line, `console.error(JSON.stringify({ message: "health_check_failed", check, error }))`, written by `logHealthCheckFailure({ check, error, env })`: `check` names what failed (`database`, `dataServiceBinding`), `error` is described and redacted as the record's `error`. It never throws, and a health check logs no other way. `checkDatabase(env)` (`packages/data-ops/src/health/queries.ts`) logs `check: "database"` with the caller's env (`c.env` from data-service's `GET /health/ready`, the Worker `env` from user-application's `GET /api/health`); user-application's `GET /api/health` answers a failed binding call as `{ status: "error", message: "Data service unreachable" }`, never the error's message, and logs `check: "dataServiceBinding"`. The health responses stay outside the contract. **(2026-12-17)** A seed script that fails writes one line to stderr, `{ message: "seed_failed", error }`, `error` described and redacted as the record's `error` (with the process's env), and exits 1: `packages/data-ops/src/database/seed/seed.ts` writes it with `describeLoggedError(error, process.env)`. Never the raw error, and never nothing. Tests: `packages/data-ops/src/errors-cause.test.ts` (the cause), `packages/data-ops/src/health/queries.test.ts`, `apps/data-service/src/hono/handlers/health-handlers.test.ts` and `apps/user-application/src/lib/health-route.test.ts` (the health lines), `packages/data-ops/src/database/seed/seed.test.ts` (the seed's line and exit code).

**No query parameter reaches a log line.** A failed Drizzle query's message is `Failed query: <SQL>\nparams: <values>`, and the values are a session token, an email, a password hash. In every text `logUnhandledError` writes (`name`, `message`, `stack`, a thrown non-`Error`), everything after the first `\nparams: ` that follows a `Failed query: ` is `[redacted]`; the SQL stays, since it holds placeholders. A `stack` keeps its frames: each verbatim occurrence of the message loses only its own parameters; without the message verbatim, everything after `params: ` goes. These spans and the secrets' merge as one: spans that share a character become one `[redacted]`. Tests: `packages/data-ops/src/errors-query-params.test.ts`.

**Better Auth's lines.** `createBetterAuth` (`packages/data-ops/src/auth/setup.ts`) gives Better Auth `logger: { log: logAuthEvent }` from `@repo/data-ops/errors`. Each event it publishes (default level `warn`: `warn` and `error`) is one line, `console.error` for `error`, `console.warn` for `warn`: `{ message: "auth_log", level, text, errorName?, errorCode? }`. `text` is the first line of its message, cut before `Failed query:`; `errorName` names the first `Error` among the other arguments as the `unhandled_error` record's `name` does (its own non-empty `name` unless `"Error"`, else its constructor's name, else `"Error"`), `errorCode` is that error's `cause.code` when it is a string. Every other argument is dropped. It never throws, not even for a `name` or `constructor` getter that throws. Tests: `packages/data-ops/src/auth/setup.test.ts`.

Better Auth's router prints an error that is not an `APIError` whole (`console.error("# SERVER_ERROR: ", error)`), past the logger. So `createBetterAuth` sets `onAPIError: { throw: true }`: `auth.handler` throws it instead, and user-application's `/api/auth/$` route (`apps/user-application/src/routes/api/auth.$.tsx`) logs it once through `logUnhandledError` (`route: "/api/auth/$"`, `requestId` from `requestIdOf`, the server functions' own, see "The boundary") and answers 500 without a body, as the router did, because Better Auth's client parses its own error shape. That id is the 500's `X-Request-Id` header, so the caller holds the log record's id. An `APIError` is still the router's to answer. data-service calls `auth.api.getSession` only, never the router. Tests: `apps/data-service/src/session-lookup.test.ts` (the session token) and `apps/user-application/src/lib/auth-route-logs.test.ts` (sign-in and sign-up: the email and the password), each with the database unreachable and every console method captured; `apps/user-application/src/lib/auth-route.test.ts` (the header and the record share `requestIdOf`'s id, with and without `cf-ray`).

## Drizzle Error Unwrapping

`error.cause` holds original Postgres error, NOT `error.message`.
`error.message` = `"Failed query: <SQL>\nparams: <values>"` — never contains constraint info.
Check `error.cause.code` for pg codes (e.g. `23505` = unique violation) with `isUniqueViolation(error)` from `@repo/data-ops/errors`; don't redefine it or match on `error.message`. Rethrow anything else:

```ts
// apps/data-service/src/hono/services/client-service.ts
} catch (error) {
  if (isUniqueViolation(error)) return { ok: false, error: emailTaken() }
  throw error
}
```

## Result Pattern (data-service)

Services return `Result<T>` from `@repo/data-ops/errors` for failures their caller should expect, and never throw them (nor `HTTPException`).
A failure is `new AppError(message, code, status, field?)`: `code` is an `ErrorCode`, e.g. `new AppError("Email already exists", "CONFLICT", 409, "email")`.
Handlers answer `c.json(unwrap(await service.x()), status)`: `unwrap` returns the data or throws the `AppError`, which reaches `onErrorHandler`, so a handler never writes the error JSON of a failed `Result` itself.

```ts
clients.get("/:id", validate("param", IdParamSchema), async (c) => {
  const { id } = c.req.valid("param")
  return c.json(unwrap(await clientService.getClientById(id)), 200)
})
```

## Validation (data-service)

Handlers validate with `validate(target, schema)` from `apps/data-service/src/hono/validation.ts`, never `zValidator` directly. It is `zValidator` with a hook that throws `validationError(result.error)` from `@repo/data-ops/errors`: `AppError(<first issue's message>, "VALIDATION", 400, <first issue's path joined by ".">)`. With an empty path (a schema-level `refine`) the `AppError` has no `field` key. It never uses Zod's `error.message` or `z.prettifyError()`. `validationError` is the one mapping from a Zod failure to the error body.

A body that is not JSON, sent with a JSON `Content-Type`, never reaches the hook: Hono throws `HTTPException(400, { message: "Malformed JSON in request body" })`, which `onErrorHandler` answers as `VALIDATION`. Without that header the body is read as `{}` and fails the schema.

## Error Body (data-service → user-application)

data-service writes the body of every thrown error in the shape of `ErrorResponseSchema` from `@repo/data-ops/errors`: `{ error, code, field?, requestId }`. It is exported from that module only; `@repo/data-ops/client` does not re-export it.

`onErrorHandler` writes every thrown error's body:

| Thrown | Status | Body |
|--------|--------|------|
| `AppError` whose status is an integer from 400 to 599 (a service's failed `Result`, via `unwrap`; a schema failure, via `validate`) | its `status` | `{ error, code, field?, requestId }`; `field` whenever the `AppError` has one, `""` included |
| `HTTPException` | its status | `{ error, code, field?, requestId }` by the rule below; built from a prepared response, it keeps that response's other JSON fields (the 429 keeps `retryAfter`), and its headers by the rule below |
| anything else: `InvariantError`, an `AppError` with any other status (logged as a wiring mistake), a thrown non-`Error` (unwrapped from Hono's `Error`) | 500 | `{ error: "Internal server error", code: "INTERNAL", requestId }` |

An `HTTPException`'s body, the same in the three Hono templates. The prepared body is read once as text and parsed.

- `error`: the prepared JSON object's non-empty `error`; else the non-empty `err.message`; else the prepared body's text when it is not JSON and not empty (`bearerAuth`'s `Unauthorized`); else the status text: 400 `Bad Request`, 401 `Unauthorized`, 403 `Forbidden`, 404 `Not Found`, 409 `Conflict`, 429 `Too Many Requests`, any other 4xx `Request failed`, any 5xx `Internal server error`
- `code`: the prepared JSON's non-empty `code`, else `codeForStatus(status)`
- `field`: the prepared JSON's `field` whenever it is a string, `""` included; else absent
- `requestId`: always the request's

Its prepared response's headers, the same in the three Hono templates, are added to the headers set before the throw:

- never taken: `X-Request-Id` (the header stays the request's id) and the old body's `Content-Type`, `Content-Length`, `Content-Encoding`, `Content-Language`, `Content-Location`, `Content-Disposition`, `Content-Range`, `Transfer-Encoding`, `ETag`, `Last-Modified`
- `Set-Cookie`: every prepared cookie is appended beside the cookies already set (read with `getSetCookie()`; `c.header` without `append` keeps only the last)
- `Vary`: merged with the one already set, each value once compared case-insensitively, first spelling and order kept
- any other header (a 429's `Retry-After`, `X-RateLimit-*`, a 401's `WWW-Authenticate`) replaces one of the same name

`codeForStatus`: 400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 429 `RATE_LIMITED`, any other 4xx `BAD_REQUEST`, 5xx `INTERNAL`. An `HTTPException` of 500 or more and anything else unexpected is logged; a 4xx `HTTPException` is not, and an `AppError` from 400 to 599 never is, a 5xx included. Tests: `apps/data-service/src/hono/middleware/error-handler-app-error.test.ts` (the 400–599 boundary), `apps/data-service/src/hono/middleware/error-handler-non-error.test.ts` (a thrown string through the real `App`, answered with the same headers as an `Error`'s 500), `apps/data-service/src/hono/middleware/error-handler.test.ts`, `apps/data-service/src/hono/middleware/error-handler-http-exception.test.ts`.

An unmatched route reaches it as a thrown error too: `App.notFound` in `app.ts` throws `HTTPException(404)`, answered 404 `{ error: "Not Found", code: "NOT_FOUND", requestId }` with the usual CORS and secure headers, unlogged. Every way of not matching counts: an unknown path, a known path with another method (404, not 405), a trailing slash. `HEAD` gets the 404 without a body. Middleware that answers first still answers first: a preflight `OPTIONS` (204), a missing session under `/clients` (401), the rate limiter.

One error response does not pass through `onErrorHandler`, deliberately, so it carries no `code` or `requestId` in the body: the 503 readiness body `GET /health/ready` writes itself, which writes no `unhandled_error` record (a failed database check logs its `health_check_failed` line).

**The session check.** `sessionAuth` (`middleware/session-auth.ts`) answers 401 `UNAUTHORIZED` only when the session is absent or not valid: no cookie, or Better Auth's `getSession` returns `null` for a malformed, forged or expired one. A lookup that throws (database unreachable, `InvariantError("Auth not initialized")`) is not caught: it reaches `onErrorHandler`, which logs one `unhandled_error` record and answers 500 `INTERNAL`. A valid session whose account is not approved (`user.approved` is not `true`, a missing flag included) is thrown as `AppError("Account pending approval", "NOT_APPROVED", 403)`, the code and message of the frontend's gate. In every case the request is denied and the handler never runs. A valid bearer skips the lookup; it is compared in constant time (`crypto.subtle.timingSafeEqual` over the two SHA-256 digests), never with `===`. `apps/data-service/src/session-lookup.test.ts` runs each case through the Worker entry with the real Better Auth.

- Middleware throws (`AppError` or `HTTPException`); it never writes a response itself. The `no-middleware-json-response` Biome plugin enforces this everywhere in `middleware/` except `error-handler.ts`: it reports `c.json`, `c.text`, `c.body`, `c.html` and `c.newResponse` anywhere there, the same methods on a context of any name (`ctx`, `context: Context`) inside a function of two parameters, the context first, and **(2026-12-17)** a `return new Response(…)` or `return Response.json(…)` inside one. Throw a prepared response as `HTTPException(status, { res })`, as `rateLimiter` throws its 429; that stays allowed. It matches syntax, not types: a destructured context passes it, and review owns that
- A 500 answers `"Internal server error"`. The real message goes only to the log, because a Drizzle message carries the SQL and its parameters. Never write `err.message` into a response
- The renderer's body type extends `ErrorResponse`, so renaming a schema field fails the type-check in data-service

## AppError (user-application)

Two classes; which one depends on who decided the failure:

| Class | When |
|-------|------|
| `AppError` from `@repo/data-ops/errors`, as in data-service: `new AppError(message, code, status, field?)`, `code` an `ErrorCode`. Its optional `requestId` is set by the boundary, never by its constructor | a failure this app decides: auth middleware, `direct.ts`, the boundary, Better Auth |
| `ApiError` from `core/errors.ts`: `ApiError(message, status, code?, field?, requestId?)` | a failed data-service response, in `binding.ts` and `lib/api-client.ts`. Never built by hand: `throw await toApiError(response, fallback)` |

`toApiError(res, fallback)` reads the body defensively: HTML or nothing gives `fallback` as the message with the real status; `requestId` comes from the body, else the `X-Request-Id` header; a `code` that is not an `ErrorCode` (`isErrorCode` from `@repo/data-ops/errors`) becomes `undefined`. Fallbacks: each binding function its own (`"Failed to fetch client"`, `"Failed to fetch clients"`, `"Failed to create client"`, `"Failed to update client"`, `"Failed to delete client"`); `lib/api-client.ts` `"Request failed"`, and `"Failed to delete client"` for a delete.

Codes the `AppError`s carry:

| Failure | `AppError` |
|---------|-----------|
| signed out (auth middleware) | `"Authentication required"`, `UNAUTHORIZED`, 401 |
| awaiting approval (auth middleware) | `"Account pending approval"`, `NOT_APPROVED`, 403 |
| taken email (`direct.ts`, create and update) | `"Email already exists"`, `CONFLICT`, 409, field `email` |
| missing row, also one gone between check and write (`direct.ts`) | `"Client not found"`, `NOT_FOUND`, 404 |
| Better Auth error (`components/auth/email-auth.tsx`) | Better Auth's message; `codeForStatus(status ?? 400)` |

**The boundary.** `serverFnErrors` (`core/middleware/server-fn-errors.ts`) is the first global `functionMiddleware` in `start.tsx`, so the errors of the auth middleware, a function's `validator` and its handler all pass through it:

- an `ApiError` (data-service logged it, under the id it carries), a `redirect()`, a `notFound()`: through unchanged, not logged
- an `AppError` whose status is an integer from 400 to 599 (`isAnswerableAppError`): through, not logged, with `requestId` set to the request's id
- anything else, a `ZodError`, an `AppError` with any other status (a wiring mistake) and a thrown non-`Error` (`NonError` in the record) included: logged once with `logUnhandledError` (`route: "serverFn:<name>"`), then replaced by `AppError("Internal server error", "INTERNAL", 500)` whose `requestId` is the record's

The request's id is `requestIdOf(request)` from `server-fn-errors.ts`: its `cf-ray`, else a UUID drawn once per `Request` (a `WeakMap`), so nested server functions, the log record and the browser's error share it. It is the app's one source of a request's id: the `/api/auth/$` route reads it too, never working out its own, and so does `withRateLimit` (`lib/rate-limit.ts`), which answers a throttled request with the same 429 data-service answers, `{ error: "Too many requests", code: "RATE_LIMITED", retryAfter, requestId }` with `X-Request-Id`. **(2026-12-17)** The Worker entry, `server.ts`, applies `applySecurityHeaders` to whatever `withRateLimit` returns, so that 429 carries the security headers too. Tests: `core/server-fn-request-id.test.ts`, `lib/rate-limit.workers.test.ts`, `server.workers.test.ts` (the entry's 429 and its headers).

So a server function never catches an unexpected error to wrap it: it handles only the failures a user can act on and rethrows the rest.

**Only a validator's failure is the caller's mistake.** A validator parses with `parseInput(schema, data)` from `core/middleware/server-fn-errors.ts`, never `schema.parse(data)`: `.validator((data: unknown) => parseInput(UpdateClientInput, data))`. `parseInput` throws `validationError(error)`, an `AppError` that passes the boundary as `VALIDATION` 400 with the first issue's message and path, unlogged. Every other `ZodError` is a server error: a handler's (`ClientSchema.parse` of a stored row or of a data-service body that does not fit) and a validator's that calls `schema.parse` itself both arrive as the logged `INTERNAL` 500, so a new validator that forgets `parseInput` fails safe, and `scripts/server-fn-validators.test.ts` fails on it: every `.validator(` argument in `core/functions` must call `parseInput` imported under that name from `@/core/middleware/server-fn-errors` (a schema or a function passed directly fails; wrap it in an arrow). Use `parseInput` in `.validator()` only; in a handler it would blame the caller for the server's data.

**The browser.** `appErrorAdapter` and `apiErrorAdapter` (`core/errors.ts`), registered as `serializationAdapters` in `start.tsx`, carry an `AppError`'s `message`, `code`, `status`, `field` and `requestId` (a missing one stays missing), and an `ApiError`'s five fields, across the server-function boundary; without them router-core's `ShallowErrorPlugin` keeps only the message.

**Showing it.** A route never reads an error itself (no `instanceof AppError`, no `.message`): it calls `placeError(error, inputs)` from `components/form-error` (a form calls `usePlacedError`, which also drops an input's message once the user changes that input) and renders the result, `serverMessage={placed.fields[field.name]}` on each input's `FormInput` and `<FormErrorAlert alert={placed.form} />` once. The rule: a `field` naming an input, or `data.<input>` (the update functions' `{ id, data }` wrapper), goes under that input; anything else is a whole-form alert, `errorAlert(error)`: the message ("An unexpected error occurred" for a non-`Error` or an empty one) and "Request ID: <id>" when the `ApiError` or `AppError` has one. Pages without inputs (list, read, delete) pass `[]`. A loader that throws (one awaiting its query, on the Direct and Binding List and Delete pages) lands in `DefaultCatchBoundary`, the router's `defaultErrorComponent` (`router.tsx`), at the failed route's place: inside the dashboard layout, in the server's HTML and in the browser alike. A failed route directly under the root (`/_auth` when its session lookup fails, `/`, `/signin`, `/signup`) has no layout around it, so there the screen paints the whole page (`min-h-screen bg-background`). Its text is the same `errorAlert(error)`. The root route's own `errorComponent` shows the same component as a whole document, for a failure of the root itself. The Direct and Binding Read and Update pages show a failed load in their own alert instead: the loader calls `prefetchQuery`, which never throws, and their `useQuery` is disabled only while its query has failed without data (`status` `"error"`, `data` `undefined`), so it shows the cached error rather than reporting it as loading and fetching it again on its own, on mount or after a search. The error is never final: Search with the same id after a failure calls `router.invalidate()` (the old error screen's "Try again"), and a client already shown whose background refresh failed keeps query-core's refetch on focus, reconnect and invalidation. `FormInput` ties each message under an input, the validator's and the server's, to that input (`aria-invalid`, `aria-describedby`) and announces it (`role="alert"`); see `user-application/form-patterns.md`.

Tests: `core/server-fn-errors.test.ts` and `core/server-fn-boundary.test.ts` run a server function through Start's global middleware (`invoke` from `src/test/server-fn-harness.ts`), then `arrivesAs` serializes the error with Start's plugin list and deserializes it. `core/app-error-adapter.test.ts` covers `appErrorAdapter` (its precedence over `ShallowErrorPlugin`); `lib/failed-loader-screen.test.ts` renders a failed loader's page, and every failed route directly under the root, through the router's request handler. `core/errors.test.ts` covers `toApiError` and `apiErrorAdapter`; `components/form-error/place-error.test.ts` the placement rule and `errorAlert`; `components/form-error/pages.test.ts` that every dashboard page shows its errors through it; `components/form-error/detail-pages.test.ts` runs the four Read and Update routes under a real router and renders them, for a failed load on a full page load and after a search; `components/form-error/form-error.test.ts` and `components/default-catch-boundary.test.ts` render the components to static markup (`react-dom/server`, no DOM environment). `components/form-error/form-input.test.ts`, `components/form-error/use-placed-error.test.ts`, `components/form-error/form-pages.test.ts` (the six create and update routes under a real router) and `components/auth/email-auth.test.ts` run in happy-dom with Testing Library (`// @vitest-environment happy-dom`), typing and submitting through `src/test/form-page.ts`.
