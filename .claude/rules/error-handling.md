# Error Handling (Cross-Package)

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | data-ops |
| Shared errors module | `ErrorCode`, `codeForStatus`, `AppError`, `InvariantError`, `Result<T>`, `unwrap`, `validationError`, `isUniqueViolation` | `@repo/data-ops/errors` (`packages/data-ops/src/errors.ts`, imports only zod) |
| API services | Return `Result<T>`; handlers `unwrap` | data-service `hono/services/` |
| API renderer | `onErrorHandler` writes the body of every thrown error | data-service `hono/middleware/error-handler.ts` |
| Frontend | Throw `AppError` from server fns + API client | user-application `core/errors.ts` |

The cross-template contract (#72), this template's adaptation and its decisions: `docs/decisions/error-handling.md`.

## Unexpected errors

`onErrorHandler` logs every thrown error it answers with a 5xx through `logUnhandledError({ error, requestId, method, route, env })` from `@repo/data-ops/errors`: one `console.error(JSON.stringify(record))`, record `{ message: "unhandled_error", requestId, method, route, error: { name, message, stack } }`. `route` is the matched pattern (`/clients/:id`), never the URL. Values of `DATABASE_PASSWORD`, `DATABASE_USERNAME`, `API_TOKEN` and `BETTER_AUTH_SECRET` of 8+ characters become `[redacted]`. A thrown non-`Error` is logged as `{ name: "NonError", message: String(value) }`. The logger never throws: a `name` or `message` that is not a string is logged as `String(value)` (`[unreadable]` if its getter throws), and a `stack` that is not a string is left out.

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

`AppError` in `core/errors.ts`. Constructor: `new AppError(message, code, status?, field?)`.
Server functions (direct/binding) throw `AppError`.
`api-client.ts` and `binding.ts` throw `AppError` on `!response.ok`: they parse the body with `ErrorResponseSchema` and carry its `error` and `code`, or a generic message when it doesn't parse.
Route components use `mutation.isError` / `mutation.error.message`.
