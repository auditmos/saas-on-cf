# Error Handling (Cross-Package)

## Layered Approach

| Layer | Pattern | Location |
|-------|---------|----------|
| DB | Drizzle wraps pg errors in `DrizzleQueryError` | data-ops |
| API services | Return `Result<T>` | data-service `types/result.ts` |
| Frontend | Throw `AppError` from server fns + API client | user-application `core/errors.ts` |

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

Services return `Result<T>` — never throw `HTTPException`.
`AppError` shape: `code`, `message`, `status`, optional `field`.
Handlers unwrap via `resultToResponse`. Anything thrown reaches `onErrorHandler`.

## Error Body (data-service → user-application)

data-service writes every error body in the shape of `ErrorResponseSchema` from `@repo/data-ops/client`: `{ error, code?, requestId? }`.

| Writer | When | Body |
|--------|------|------|
| `resultToResponse` | a service returned a failed `Result` | `{ error, code }` |
| `onErrorHandler` | anything thrown, middleware included | `{ error, code, requestId }`, plus the JSON fields and headers of an `HTTPException`'s `res` (the 429 keeps `retryAfter`, `Retry-After`) |

- Middleware throws `HTTPException`; it never answers with `c.json`. The `no-middleware-json-response` Biome plugin enforces this everywhere in `middleware/` except `error-handler.ts`
- A 500 answers `"Internal server error"`. The real message goes only to the log, because a Drizzle message carries the SQL and its parameters. Never write `err.message` into a response
- Both writers are typed against `ErrorResponse`, so renaming a schema field fails the type-check in data-service
- Exception: a `zValidator` failure answers with the validator's default 400 body, whose `error` is an object; consumers fall back to their generic message

## AppError (user-application)

`AppError` in `core/errors.ts`. Constructor: `new AppError(message, code, status?, field?)`.
Server functions (direct/binding) throw `AppError`.
`api-client.ts` and `binding.ts` throw `AppError` on `!response.ok`: they parse the body with `ErrorResponseSchema` and carry its `error` and `code`, or a generic message when it doesn't parse.
Route components use `mutation.isError` / `mutation.error.message`.
