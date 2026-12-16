# Error handling: the cross-template contract

2026-12-16

## Decision

saas-on-cf follows the error contract shared by the four Cloudflare templates (tstack-on-cf, saas-on-cf, hono-on-cf, astro-on-cf), defined in [#72](https://github.com/auditmos/saas-on-cf/issues/72), so a client written against one template's errors works against the others.

### The contract

1. **One error body.** Every error an API route answers is JSON `{ error, code, field?, requestId }`: `error` is safe to show a user, clients branch on `code` and never on `error`, `field` is the dot path of the input at fault, and `requestId` equals the `X-Request-Id` header and the log record's id. Other fields appear only when an `HTTPException` was built from a prepared JSON response (the 429's `retryAfter`).
2. **Codes.** `VALIDATION` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `RATE_LIMITED` 429, `BAD_REQUEST` any other 4xx, `INTERNAL` 5xx. A template may add domain codes; it never renames a core code. An `HTTPException` gets its code from its status unless its prepared JSON body carries one.
3. **Error classes** in one errors module: `AppError(message, code, status, field?)` for expected failures; `InvariantError(message)` for wiring mistakes, which is not an `AppError` and becomes a logged, generic 500; `Result<T>` and `unwrap`; `isUniqueViolation` (Postgres `23505` from `error.cause.code`); where a frontend calls the API, `ApiError` and `toApiError`.
4. **One renderer.** Services return `Result<T>` for failures their caller should expect. Handlers `unwrap`. Middleware throws. Exactly one function writes error bodies.
5. **Validation** answers 400 `VALIDATION` with the first issue's message and its path as `field`.
6. **Unexpected errors** are logged once as `console.error(JSON.stringify({ message: "unhandled_error", requestId, method, route, error: { name, message, stack } }))`, with `route` the matched pattern and secret env values (8+ characters) replaced by `[redacted]`. The answer is 500 `{ error: "Internal server error", code: "INTERNAL", requestId }`; `err.message` never reaches a response. An `HTTPException` with status ≥ 500 is logged the same way; a 4xx is not.
7. **Request id** runs first: a caller's `X-Request-Id` is kept when valid, else `cf-ray`, else a random UUID.
8. **Server functions** (TanStack Start) have one boundary that lets an `AppError` through and logs and replaces anything else.
9. **Lint** plugins enforce `no-raw-throw`, `no-then-chains` and `no-middleware-json-response`.
10. **Record**: this file, and `.claude/rules/` agree with it.

### Where this template stands

| Points | State | Where |
|---|---|---|
| 1–4, 6 in data-service, for every thrown error | built (#73) | `packages/data-ops/src/errors.ts`, `apps/data-service/src/hono/middleware/error-handler.ts` |
| 1, 4 for errors that are not thrown | built (#82): an unmatched route is thrown, `App.notFound` throws `HTTPException(404)` and `onErrorHandler` answers 404 `NOT_FOUND`. The one exception, deliberate: `GET /health/ready` writes its own 503 readiness body, unlogged (owner, 2026-12-16) | `apps/data-service/src/hono/app.ts`, `apps/data-service/src/hono/handlers/health-handlers.ts` |
| 5 in data-service | built (#74) | `packages/data-ops/src/errors.ts` (`validationError`), `apps/data-service/src/hono/validation.ts` |
| 5, 6 in user-application's server functions | built (#76) | `apps/user-application/src/core/middleware/server-fn-errors.ts` |
| 7 in data-service | built (#75) | `apps/data-service/src/hono/app.ts` |
| 8, and user-application's codes | built (#76) | `apps/user-application/src/core/errors.ts` (`appErrorAdapter`), `apps/user-application/src/start.tsx` |
| 3 (`ApiError`), and the frontend showing `field` and `requestId` | built (#77) | `apps/user-application/src/core/errors.ts`, `apps/user-application/src/components/form-error/` |
| 3 (`InvariantError` at the wiring sites) | built (#78): every former per-site class is an `InvariantError` with its message unchanged | `apps/data-service/src/index.ts`, `apps/user-application/src/server.ts`, `packages/data-ops/src/database/setup.ts`, `packages/data-ops/config/auth.ts`, `packages/data-ops/src/database/seed/seed.ts`, `packages/data-ops/src/auth/server.ts`, `packages/data-ops/src/client/queries.ts`, `packages/data-ops/src/rate-limit/policy.ts` |
| 9 | built before this record | `biome.json` plugins |

## Context

data-service's `onErrorHandler` already had a generic 500, a redacted log record and `requestId`, and it kept the fields and headers of `HTTPException`s. But each handler file mapped a failed `Result` itself (`resultToResponse`), a second renderer whose bodies lacked `requestId`. `AppError` was only an interface. The codes differed from the contract: `INTERNAL_ERROR`, `BAD_REQUEST` for 400, `REQUEST_ERROR` for other 4xx.

## This template's adaptation

- **The errors module is `@repo/data-ops/errors`** (`packages/data-ops/src/errors.ts`), shared by data-service and user-application. The browser imports it too (user-application's `core/errors.ts` reads `isErrorCode`; `components/form-error/place-error.ts` and `components/auth/email-auth.tsx` read `AppError`), so it imports nothing but `zod`; `errors.test.ts` reads its import lines to hold that.
- It holds `ErrorCode` (the eight core codes plus the domain code `NOT_APPROVED`), `isErrorCode`, `codeForStatus`, `AppError`, `InvariantError`, `Result<T>`, `unwrap`, `validationError`, `isUniqueViolation`, `ErrorResponseSchema` / `ErrorResponse`, and `logUnhandledError` with its redaction.
- **data-service** renders every thrown error in `onErrorHandler`: an `AppError` as `{ error, code, field?, requestId }` under its status; an `HTTPException` with `codeForStatus` unless its prepared body has a `code`, keeping that body's fields and headers; anything else, `InvariantError` included, as the generic 500. Every 5xx it answers, an `AppError` with a 5xx status included, is logged through `logUnhandledError`.
- `ApiError` and `toApiError` live in user-application's `core/errors.ts` (#77, see Frontend).

### Validation (#74)

- **`validationError(error)`** in `@repo/data-ops/errors` is the one mapping from a Zod failure to the error body: `AppError(<first issue's message>, "VALIDATION", 400, <first issue's path joined by ".">)`. A numeric segment joins the same way (`items.0.name`). With an empty path (a schema-level `refine`, such as `ClientUpdateRequestSchema`'s "At least one field required") the `AppError` has no `field` key, so the body has none. It never uses Zod's `error.message` or `z.prettifyError()`, which list every issue. The messages are the schemas' own, or Zod's defaults where a schema sets none.
- **`validate(target, schema)`** in `apps/data-service/src/hono/validation.ts` is `zValidator(target, schema, hook)`, whose hook throws `validationError(result.error)`; `onErrorHandler` answers it with the `requestId`. Every handler uses it; `scripts/validate-entry-point.test.ts` fails when another data-service file names `@hono/zod-validator`.
- **A body that is not JSON**, sent with a JSON `Content-Type`, never reaches the hook: Hono throws `HTTPException(400, { message: "Malformed JSON in request body" })`, which `codeForStatus` already makes `VALIDATION`. Without that header Hono reads the body as `{}`, and it fails the schema on its first required field.
- The tests: `packages/data-ops/src/errors.test.ts` (`validationError`), `apps/data-service/src/hono/validation.test.ts` (every request of #74's table through `App.fetch`, and the `c.req.valid()` types), `apps/user-application/src/lib/api-client.test.ts` (the message reaches the caller).

### Request id (#75)

- **`requestId()` from `hono/request-id`** is the first middleware in `apps/data-service/src/hono/app.ts`, with `generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID()`. Its rules are Hono's, unchanged: a caller's `X-Request-Id` is kept when it is 1–255 characters of `[A-Za-z0-9_=-]`, else `cf-ray`, else a random UUID. It sets the `X-Request-Id` header before the handler runs, so `onErrorHandler` only reads `c.get("requestId")` and never writes the header itself. Of an `HTTPException`'s prepared response it keeps every header but `Content-Type`, `Content-Length` and `X-Request-Id`, so the header stays the request's id.
- It replaced a hand-written middleware that allowed only `[a-zA-Z0-9-]` and 64 characters, a rule that differed from the other templates'.
- The tests: `apps/data-service/src/hono/request-id.test.ts` (every row of #75's table through `App.fetch` on a 401, and one id in header, body and log record for a 500), and "an error answer's X-Request-Id is the request's id" in `apps/data-service/src/hono/middleware/error-handler.test.ts` (prepared responses with and without their own `X-Request-Id`).

### Server functions (#76)

- **One boundary.** `serverFnErrors` (`apps/user-application/src/core/middleware/server-fn-errors.ts`) is the first global `functionMiddleware` in `apps/user-application/src/start.tsx`, ahead of `protectedFunctionMiddleware`. Start runs a server function's validator inside the global middleware's `next()`, so the boundary sees the errors of auth, validator and handler. It lets an `AppError`, a `redirect()` and a `notFound()` through unchanged, and logs anything else once through `logUnhandledError` (`route: "serverFn:<serverFnMeta.name>"`, `serverFn:unknown` without a name; `method` the request's; `requestId` the request's `cf-ray`, else `crypto.randomUUID()`; `env` from `cloudflare:workers` for redaction), then throws `AppError("Internal server error", "INTERNAL", 500)` in its place.
- **One class.** user-application imports `AppError` from `@repo/data-ops/errors`; its own class is gone. `apps/user-application/src/core/errors.ts` holds `appErrorAdapter`.
- **One vocabulary.** A taken email is `AppError("Email already exists", "CONFLICT", 409, "email")` on create and update; a missing row, also one gone between the existence check and the write, is `AppError("Client not found", "NOT_FOUND", 404)`. `direct.ts` keeps only the unique-violation check and rethrows anything else to the boundary. Auth throws `UNAUTHORIZED` (401) and `NOT_APPROVED` (403). `components/auth/email-auth.tsx` takes the code from `codeForStatus` of the response's status; `binding.ts` and `lib/api-client.ts` did too, until #77 gave them `toApiError`.
- **Redaction covers user-application's secrets.** user-application became the second caller of `logUnhandledError`, so its service bearer `DATA_SERVICE_API_TOKEN` joined `SECRET_ENV_KEYS` (data-service already redacted the same value as `API_TOKEN`). `scripts/log-redaction.test.ts` classifies every env var either app's `worker-configuration.d.ts` declares as secret (redacted in `message` and `stack`) or readable (`CLOUDFLARE_ENV`, `DATABASE_HOST`, `ALLOWED_ORIGINS`, `BETTER_AUTH_BASE_URL`, `VITE_DATA_SERVICE_URL`), and fails on one it does not know.
- **Codes survive.** `appErrorAdapter` (`createSerializationAdapter`, registered as `serializationAdapters` in the same `createStart`) carries `message`, `code`, `status` and `field` to the browser. Start places adapters ahead of router-core's default plugins, so it matches before `ShallowErrorPlugin`, which keeps only the message.
- The tests: `apps/user-application/src/core/server-fn-errors.test.ts` runs every row of #76's table through the real server functions and Start's global middleware, then serializes the error with the plugin list Start builds and deserializes it again; it also holds the adapter's precedence over `ShallowErrorPlugin`, with the plain-`Error` control.

### Frontend (#77)

- **`ApiError(message, status, code?, field?, requestId?)` and `toApiError(res, fallback)`** in `apps/user-application/src/core/errors.ts`, as tstack-on-cf has them. `toApiError` reads the body defensively: HTML or nothing gives `fallback` as the message with the real status; a missing or empty `error` gives `fallback` too; `requestId` comes from the body, else the `X-Request-Id` header; a `code` that is not an `ErrorCode` becomes `undefined`, and a `field` or `requestId` that is not a string is dropped.
- **Both HTTP boundaries throw it.** Every binding server function (`core/functions/clients/binding.ts`) throws `await toApiError(response, <its fallback>)`; `lib/api-client.ts` does the same with "Request failed", and "Failed to delete client" for a delete: the fallbacks each used before.
- **It reaches the browser whole.** `serverFnErrors` lets an `ApiError` through unchanged and unlogged, and `apiErrorAdapter`, the second entry of `serializationAdapters`, carries its five fields across the server-function boundary.
- **One placement rule.** `placeError(error, inputs)` in `apps/user-application/src/components/form-error/` decides where a message goes: under the input its `field` names, or under `<input>` for `data.<input>` (the update functions wrap their input in `{ id, data }`, so their validator reports `data.name`); anything else is a whole-form alert, with "Request ID: <id>" when the error is an `ApiError` with one. It reads `field` from an `ApiError` or an `AppError`; a plain `Error` shows its message. `FieldError` and `FormErrorAlert` render its result.
- **Every dashboard page uses it.** The six create and update pages under `dashboard/direct`, `dashboard/binding` and `dashboard/api` pass `["name", "surname", "email"]`; the list, read and delete pages, which have no inputs, pass `[]`, so an error of the page's own query or mutation lands in their whole-form alert, with its request id. No route reads an error itself.
- **A failed loader shows the same text.** Where a route's loader awaits its query (`ensureQueryData`, or `queryClient.query` on Binding → List: Direct and Binding list, read, update and delete), a failed load throws before the page renders, and the root `errorComponent`, `DefaultCatchBoundary` (`apps/user-application/src/components/default-catch-boundary.tsx`), shows it. Its text is `errorAlert(error)`, the same function behind every whole-form alert: the message ("An unexpected error occurred" for a non-`Error` or an empty message) and "Request ID: <id>" for an `ApiError` with one. A Direct load fails with an `AppError`, which has no id.
- **A placed message is announced.** `FieldError` has `role="alert"`, as the whole-form `Alert` has, so a screen reader announces a message under its input.
- **The snippets show current code.** Every section of the 15 pages' "Key Code" snippets is the code it shows: one headed by a source path (`// lib/api-client.ts`, `// core/functions/clients/binding.ts`, …) shows that file's lines, any other the page's own lines. Leaving lines out is allowed; changing one is not.
- The tests: `apps/user-application/src/core/errors.test.ts` (`toApiError`, `apiErrorAdapter`), `apps/user-application/src/core/server-fn-boundary.test.ts` (each binding function's error arrives in the browser as an `ApiError`, unlogged), `apps/user-application/src/lib/api-client.test.ts`, `apps/user-application/src/components/form-error/place-error.test.ts` (the rule for every `field` form from both classes, and `errorAlert` for every thrown form), `apps/user-application/src/components/form-error/pages.test.ts` (the pages' source calls it), `apps/user-application/src/components/form-error/form-error.test.ts` and `apps/user-application/src/components/default-catch-boundary.test.ts` (the components rendered to static markup with `react-dom/server`: no DOM environment), `scripts/dashboard-snippets.test.ts`. That a page places a message where `placeError` says is checked by hand (owner, 2026-12-16).

### Only a validator's ZodError is the caller's mistake (#84)

- **Validators opt in.** Every validator parses with `parseInput(schema, data)` from `apps/user-application/src/core/middleware/server-fn-errors.ts`: `schema.safeParse(data)`, and on failure `throw validationError(result.error)`, an `AppError` the boundary lets through as `VALIDATION` 400, unlogged.
- **Any other `ZodError` is a server error.** `serverFnErrors` no longer maps a `ZodError` at all, so a handler's (`ClientSchema.parse` of a stored row or of a data-service body that does not fit) is logged once and answered `INTERNAL` 500, like any unexpected error. The user no longer reads "Invalid email address" for an email they did not type, and neither the message nor the stored value reaches the browser. data-service already worked this way: only `validate` answers 400.
- **Not opting in fails safe.** A validator that calls `schema.parse(data)` itself throws a raw `ZodError`: a logged 500, never an unlogged one.
- The tests: `apps/user-application/src/core/server-fn-zod-errors.test.ts` runs #84's table through the real server functions (validator → `VALIDATION`; `getClientDirect`, `createClientDirect`, `updateClientDirect` and `getClientBinding` given a row with email `not-an-email` → `INTERNAL`, logged once, `not-an-email` in neither payload nor log), every validator's bad input (`VALIDATION`, nothing reached), and a validator that calls `.parse` with either installed copy of zod (`INTERNAL`, logged).

## Decisions

- `ErrorResponseSchema` and `ErrorResponse` have one home, `@repo/data-ops/errors`. `@repo/data-ops/client` and `@repo/data-ops/client/schema` stop exporting them rather than re-exporting (`.claude/rules/deep-modules.md`: narrow interfaces).
- `codeForStatus` is exported so that user-application (#76) can give a code to errors that arrive with only a status. The table exists once. A status outside 400–499 maps to `INTERNAL`: only a client error has a client-error code.
- The log record is one `JSON.stringify`'d string (contract point 6), replacing the object argument data-service logged before.
- `logUnhandledError` takes `error: unknown`, because a server function can throw anything, and it never throws itself: whatever was thrown, it writes exactly one record whose `name` and `message` are strings and whose `stack` is a string or absent, with secrets redacted in all three. One conversion rule serves every position: a value that is not a string is logged as `String(value)`, as the object tag when `String()` throws (`Object.create(null)`), or as `[unprintable]` when that throws too (a revoked Proxy). A field whose getter throws is `[unreadable]`; a `stack` that is not a string is left out; a value for which `instanceof Error` throws is treated as a non-`Error`. A non-`Error` is logged as `{ name: "NonError", message }`. `errors.test.ts` holds the table: every form of `name`, `message` and `stack`, and whole thrown values, each with and without a secret set.
- Redaction (#81): every character of a logged text that belongs to a literal occurrence of a secret value is redacted. All occurrences of all secret values are found on the original text, occurrences of one value that overlap each other included; occurrences that share at least one character become one `[redacted]`, and occurrences that only touch stay separate, one `[redacted]` each. Replacing one secret after another, the longest first or not, is not enough: once one is replaced, a second that shares characters with it no longer matches and its tail reaches the log. Only the literal value is covered, not an encoded form of it (URL-encoding, base64, JSON escaping). `errors-redaction.test.ts` holds the table, in `name`, `message`, `stack` and a thrown string, with the two secrets in either order of `SECRET_ENV_KEYS`.
- The `error` text of a status-only `HTTPException` stays what it was ("Bad Request", "Not Found", "Error" for other 4xx); only its `code` follows the table.
- `ErrorResponseSchema.code` is a `string`, not `ErrorCode`: a prepared `HTTPException` body may carry its own code, and the schema reads every body data-service writes.
- Commits are plain `feat` / `refactor`, with no `BREAKING CHANGE:` footer; their bodies list the code renames (`INTERNAL_ERROR` → `INTERNAL`, 400 `BAD_REQUEST` → `VALIDATION`, `REQUEST_ERROR` → `BAD_REQUEST`) and the now-required `code` and `requestId`. This follows tstack-on-cf, which shipped its version as a minor release (owner, 2026-12-16).
- `validationError` lives in `@repo/data-ops/errors`, not in data-service, so data-service and user-application's server functions (#76) produce the same body from the same function (owner, 2026-12-16).
- `zValidator` stays, wrapped in `validate`, because it types `c.req.valid()` (contract, "Deliberate differences").
- `validationError` takes any object with `issues: { message, path }[]`, not `ZodError` by name. `zValidator`'s hook types its error as a Zod v3 or v4 error, and only this shape fits both without a cast; every `ZodError` satisfies it.
- `AppError` sets `field` only when given one, so an `AppError` without a field has no `field` key (not `field: undefined`).
- A Zod error without issues, which a failed parse never produces, maps to `AppError("Invalid input", "VALIDATION", 400)`, Zod's own generic message, with no field.
- `validate` types its schema as `zValidator`'s schema parameter, so data-service needs no direct `zod` dependency.
- A server function validator's failure becomes `VALIDATION` through the same `validationError` data-service uses, not a logged 500 (owner, 2026-12-16). Since #84 only a validator's: a handler's `ZodError` is a logged 500 (owner, 2026-12-16).
- #84: a validator's failure is told apart by the validator itself, which throws `validationError` through `parseInput`, not by the boundary inspecting the `ZodError`. The boundary cannot see which stage threw: Start runs validator and handler inside the same `next()`. `parseInput` uses `safeParse`, so no `instanceof ZodError` check is left, and it works the same for a schema from either installed copy of zod.
- Browser-side Better Auth errors keep their message and take their code from `codeForStatus(status ?? 400)`. Better Auth's own codes are dropped: `AppError.code` is an `ErrorCode`, and no page reads them.
- `redirect()` and `notFound()` pass the boundary untouched; replacing them would break TanStack's control flow.
- `ApiError` is its own class, not an `AppError`: its `code` may be `undefined` (a gateway's page has none) and it carries `requestId`. `AppError` is what this app decides, `ApiError` what data-service answered.
- `isErrorCode` is exported from `@repo/data-ops/errors`, so `toApiError` checks codes against the one list rather than a copy.
- `serverFnErrors` does not log an `ApiError`: data-service has already logged a 5xx under the same `requestId`, and a 4xx is never logged.
- Field errors show under their input on all three access patterns, so the three demos stay alike (owner, 2026-12-16). Only one `data.` level is unwrapped; any other `field` that names no input (`id`, `data.id`, `name.first`) goes to the whole-form alert.
- A message placed under an input shows no request id: the user fixes that input rather than reporting it.
- The `api/*` pages no longer append the status to the message ("… (409)") nor show "Is data-service running?" for a non-`AppError`: the one rule shows the message alone, and a failed `fetch` shows the browser's own message.

## Alternatives considered

- Keep `ErrorResponseSchema` in `@repo/data-ops/client` and re-export it from `errors`: two import paths for one schema, and the error body is not a client-domain type.
- Keep the log record as an object argument: Workers observability indexes it, but the contract fixes one JSON string so all four templates log alike.
- Log no `AppError` at all: an `AppError` with a 5xx status is still a server error someone should see, and the existing handler already logged every 5xx it answered.
- #84: mark the validator stage (a flag set around the validator) so the boundary could keep mapping a raw `ZodError` from it: Start exposes no hook between validator and handler, and a validator that slipped past the marker would answer `VALIDATION` unlogged, the unsafe direction. A helper that wraps the whole `.validator()` argument: it would change the input type each call site declares today (`unknown` for the writes).

## Trade-offs accepted

- Callers that read `INTERNAL_ERROR`, `REQUEST_ERROR` or a 400 `BAD_REQUEST` must switch codes. Inside this repository nothing branched on them.
- A body without `code` or `requestId` (a gateway's error page, a test fixture of the old shape) no longer parses as `ErrorResponse`. The frontend does not use that schema: `toApiError` keeps whatever string `error` such a body has, and falls back to its generic message only when there is none.
- The pages' rendering of a placed error is checked by hand, not by a test; `pages.test.ts` holds only that each page's source routes its errors through `placeError`. `FieldError`, `FormErrorAlert` and `DefaultCatchBoundary` are rendered to static markup in Node, which needs no DOM environment.
- Changed by #84: only a validator's `ZodError` is `VALIDATION` 400, unlogged, and only when the validator parses through `parseInput`. Any other `ZodError`, such as a handler's `ClientSchema.parse` of a database row that does not fit, is a logged `INTERNAL` 500. A new validator that calls `schema.parse` itself answers bad input with that logged 500 until it uses `parseInput`; nothing checks that it does.
- user-application's codes changed: `UNAUTHENTICATED` → `UNAUTHORIZED`, `EMAIL_EXISTS` → `CONFLICT`, `UPDATE_FAILED` / `DELETE_FAILED` (500) → `NOT_FOUND` (404), `UNKNOWN` → `INTERNAL`, `API_ERROR` and Better Auth's codes → `codeForStatus`. Inside this repository no page branched on them.
