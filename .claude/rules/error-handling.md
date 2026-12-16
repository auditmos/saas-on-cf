# Error Handling (Cross-Package)

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | data-ops |
| Shared errors module | `ErrorCode`, `codeForStatus`, `AppError`, `InvariantError`, `Result<T>`, `unwrap`, `validationError`, `isUniqueViolation` | `@repo/data-ops/errors` (`packages/data-ops/src/errors.ts`, imports only zod) |
| API services | Return `Result<T>`; handlers `unwrap` | data-service `hono/services/` |
| API renderer | `onErrorHandler` writes the body of every thrown error | data-service `hono/middleware/error-handler.ts` |
| Server functions | `serverFnErrors` turns every thrown error into what the browser receives; `appErrorAdapter` carries an `AppError` there whole | user-application `core/middleware/server-fn-errors.ts`, `core/errors.ts` |
| Frontend | Throw `AppError` (from `@repo/data-ops/errors`) from server fns + API client | user-application |

The cross-template contract (#72), this template's adaptation and its decisions: `docs/decisions/error-handling.md`.

## Unexpected errors

`onErrorHandler` logs every thrown error it answers with a 5xx through `logUnhandledError({ error, requestId, method, route, env })` from `@repo/data-ops/errors`: one `console.error(JSON.stringify(record))`, record `{ message: "unhandled_error", requestId, method, route, error: { name, message, stack } }`. `route` is the matched pattern (`/clients/:id`), never the URL. Values of `DATABASE_PASSWORD`, `DATABASE_USERNAME`, `API_TOKEN`, `BETTER_AUTH_SECRET` and `DATA_SERVICE_API_TOKEN` of 8+ characters become `[redacted]`: every credential either Worker reads. `scripts/log-redaction.test.ts` fails when an env var declared in either app's `worker-configuration.d.ts` is not classified there as secret or readable, so add a new credential to `SECRET_ENV_KEYS` in `packages/data-ops/src/errors.ts` as well. A thrown non-`Error` is logged as `{ name: "NonError", message: String(value) }`. The logger never throws: a `name` or `message` that is not a string is logged as `String(value)` (`[unreadable]` if its getter throws), and a `stack` that is not a string is left out.

## Drizzle Error Unwrapping

`error.cause` holds original Postgres error, NOT `error.message`.
`error.message` = `"Failed query: <SQL>\nparams: <values>"` — never contains constraint info.
Check `error.cause.code` for pg codes (e.g. `23505` = unique violation).

```ts
function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const cause = error.cause
  if (cause instanceof Error) {
    const pgCode = (cause as Error & { code?: string }).code
    if (pgCode === '23505') return true
  }
  return false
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
| `AppError` (a service's failed `Result`, via `unwrap`; a schema failure, via `validate`) | its `status` | `{ error, code, field?, requestId }` |
| `HTTPException` | its status | `{ error, code: codeForStatus(status), requestId }`; built from a prepared JSON response, it keeps that response's fields, headers and `code` (the 429 keeps `retryAfter`, `Retry-After`), except its `X-Request-Id`: the header is always the request's id |
| anything else, `InvariantError` included | 500 | `{ error: "Internal server error", code: "INTERNAL", requestId }` |

`codeForStatus`: 400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 429 `RATE_LIMITED`, any other 4xx `BAD_REQUEST`, 5xx `INTERNAL`. Every thrown error answered with a 5xx is logged; a 4xx is not.

Error responses that do not pass through `onErrorHandler`, so carry no `code` or `requestId` in the body: an unmatched route (Hono's plain-text `404 Not Found`; `app.ts` registers no `notFound`), and the 503 body `GET /health/ready` writes itself, which is not logged.

- Middleware throws `HTTPException`; it never answers with `c.json`. The `no-middleware-json-response` Biome plugin enforces this everywhere in `middleware/` except `error-handler.ts`
- A 500 answers `"Internal server error"`. The real message goes only to the log, because a Drizzle message carries the SQL and its parameters. Never write `err.message` into a response
- The renderer's body type extends `ErrorResponse`, so renaming a schema field fails the type-check in data-service

## AppError (user-application)

One class: `AppError` from `@repo/data-ops/errors`, as in data-service. `new AppError(message, code, status, field?)`, `code` an `ErrorCode`. user-application has no error class of its own.

Codes it throws:

| Failure | `AppError` |
|---------|-----------|
| signed out (auth middleware) | `"Authentication required"`, `UNAUTHORIZED`, 401 |
| awaiting approval (auth middleware) | `"Account pending approval"`, `NOT_APPROVED`, 403 |
| taken email (`direct.ts`, create and update) | `"Email already exists"`, `CONFLICT`, 409, field `email` |
| missing row, also one gone between check and write (`direct.ts`) | `"Client not found"`, `NOT_FOUND`, 404 |
| `!response.ok` (`binding.ts`, `lib/api-client.ts`) | the body's `error` if it parses with `ErrorResponseSchema`, else a generic message; `codeForStatus(response.status)`; the response's status |
| Better Auth error (`components/auth/email-auth.tsx`) | Better Auth's message; `codeForStatus(status ?? 400)` |

**The boundary.** `serverFnErrors` (`core/middleware/server-fn-errors.ts`) is the first global `functionMiddleware` in `start.tsx`, so the errors of the auth middleware, a function's `validator` and its handler all pass through it:

- an `AppError`, a `redirect()`, a `notFound()`: through unchanged
- a `ZodError` (a validator's): `validationError(error)`, `VALIDATION` 400 with the first issue's message and path; not logged
- anything else: logged once with `logUnhandledError` (`route: "serverFn:<name>"`, `requestId` the request's `cf-ray` or a UUID), then replaced by `AppError("Internal server error", "INTERNAL", 500)`

So a server function never catches an unexpected error to wrap it: it handles only the failures a user can act on and rethrows the rest.

**The browser.** `appErrorAdapter` (`core/errors.ts`), registered as `serializationAdapters` in `start.tsx`, carries an `AppError`'s `message`, `code`, `status` and `field` across the server-function boundary; without it router-core's `ShallowErrorPlugin` keeps only the message. `mutation.error instanceof AppError` holds for server functions and `lib/api-client.ts` alike. Route components show `mutation.error.message`.

Tests: `core/server-fn-errors.test.ts` runs a server function through Start's global middleware (`invoke` from `src/test/server-fn-harness.ts`), then `arrivesAs` serializes the error with Start's plugin list and deserializes it.
