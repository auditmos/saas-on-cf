---
paths:
  - "apps/data-service/**/*.ts"
---

# Hono Framework Rules

## App Setup

- `App` in `src/hono/app.ts` is `new Hono<{ Bindings: Env }>()`. `Env` is global, inferred from `cloudflare.config.ts` (`pnpm cf-typegen` writes `.cloudflare/types`); don't import or redeclare it
- The Worker entry `src/index.ts` is a `WorkerEntrypoint` class whose `fetch` calls `App.fetch(request, this.env, this.ctx)`; don't export a `{ fetch }` object
- Read env via `c.env`, never `process.env`

## Middleware Chain

The order is fixed in `src/hono/app.ts` and listed in this app's `AGENTS.md`: requestId → secure headers → onError → cors → catchNonError → rateLimiter, then route-level session check and `validate`. `catchNonError` (`middleware/error-handler.ts`) sits after the middlewares that only add headers and ahead of every other middleware and route: Hono hands `onError` only an `Error`, it hands anything else thrown after it to `onErrorHandler`, and its 500 carries the headers any other error response carries. The rate limiter runs before the session check so an unauthenticated flood does not cost a session lookup per request.

`requestId` is Hono's built-in `requestId()` from `hono/request-id`, with `generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID()`; don't write a request-id middleware of your own. Its rules are Hono's, unchanged: a caller's `X-Request-Id` is kept when it is 1–255 characters of `[A-Za-z0-9_=-]`, else `cf-ray`, else a random UUID. It sets the `X-Request-Id` header before the handler runs and declares `requestId` on `ContextVariableMap`, so `c.get("requestId")` is typed. CORS exposes the header (`exposeHeaders` in `middleware/cors.ts`).

## Route Structure

- Handlers: thin wrappers, call services
- Services: business logic, call data-ops queries
- Keep handlers focused on HTTP concerns

```ts
// hono/handlers/client-handlers.ts
clients.get('/:id', validate('param', IdParamSchema), async (c) => {
  const { id } = c.req.valid('param')
  return c.json(unwrap(await clientService.getClientById(id)), 200)
})
```

## Request Validation

Validate requests with `validate(target, schema)` from `src/hono/validation.ts`, not `zValidator` directly, raw `z.parse()`, `z.safeParse()`, or manual `c.req.json()` parsing in handlers, so every handler reads typed input from `c.req.valid()` and invalid input fails the same way everywhere. `validate` is `zValidator` from `@hono/zod-validator`, kept for its `c.req.valid()` typing, with a hook that throws `validationError` from `@repo/data-ops/errors`: the failure answers 400 `VALIDATION` with the first issue's message, its path as `field` and the `requestId` (see `error-handling.md`). `validation.ts` is the only file that imports `@hono/zod-validator`; `scripts/validate-entry-point.test.ts` checks it.

Pass `validate()` a named schema imported from `@repo/data-ops/{domain}`, not an inline `z.object()`, because data-ops is where the frontend reads the same schemas. If the schema doesn't exist yet, add it to data-ops first. Its messages are the ones the client sees.

```ts
// CORRECT — named schema from data-ops
import { ClientCreateRequestSchema, IdParamSchema } from '@repo/data-ops/client'
import { validate } from '../validation'

clients.post('/', validate('json', ClientCreateRequestSchema), async (c) => {
  const data = c.req.valid('json') // typed
})

// WRONG — zValidator directly: its failure answers Zod's parse result, not the error body
zValidator('json', ClientCreateRequestSchema)

// WRONG — inline z.object()
validate('param', z.object({ id: z.uuid() }))

// WRONG — raw Zod parsing
const body = await c.req.json()
const data = ClientCreateRequestSchema.parse(body)
```

## Errors and Responses

Services return `Result<T>` from `@repo/data-ops/errors` for expected failures, with an `AppError` as the error; they don't throw `HTTPException`. Handlers `unwrap` the result and answer the data; a failed result throws its `AppError`. `onErrorHandler` in `middleware/error-handler.ts` writes the body of every **thrown** error (see `error-handling.md`): it answers `{ error, code, field?, requestId }` and logs a thrown `HTTPException` of 500 or more and anything else unexpected, never an `AppError` whose status is an integer from 400 to 599, a 5xx included. An `AppError` with any other status is a wiring mistake: logged, and answered as the generic 500. An `HTTPException` built with `{ res }` keeps that response's other JSON fields, its non-empty `error` and `code`, and its `field` when it is a string; a prepared body that is not JSON gives its text as `error`. Of its headers, every `Set-Cookie` is appended beside the ones set before the throw, `Vary` is merged with the one set before, `X-Request-Id` and the old body's headers (`Content-*`, `Transfer-Encoding`, `ETag`, `Last-Modified`) are ignored, and any other header replaces one of the same name. Middleware rejects by throwing an `AppError` or an `HTTPException`, never by answering itself (`c.json`, `c.text`, `c.body`, `c.html`, `c.newResponse`, on a context of any name, and a returned `new Response(…)` or `Response.json(…)`; the `no-middleware-json-response` plugin fails them all): throw it as `HTTPException(status, { res })`, as `rateLimiter` throws its 429 (`{ error, code: "RATE_LIMITED", retryAfter, requestId }`, `retryAfter` equal to `Retry-After`). A schema failure reaches it as the `AppError` that `validate` throws. An unmatched route reaches it as the `HTTPException(404)` that `App.notFound` throws (404 `NOT_FOUND`; a wrong method on a known path is 404 too, not 405); never answer a 404 from `notFound` yourself. One error response does not pass through it, deliberately: `GET /health/ready` writes its own 503 readiness body, unlogged.

```ts
// Success: the data itself, no envelope. Failure: unwrap throws the AppError
return c.json(unwrap(await clientService.createClient(data)), 201)

// No body on success
unwrap(await clientService.deleteClient(id))
return c.body(null, 204)
```
