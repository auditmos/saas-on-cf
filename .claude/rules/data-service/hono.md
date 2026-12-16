---
paths:
  - "apps/data-service/**/*.ts"
---

# Hono Framework Rules

## App Setup

- `App` in `src/hono/app.ts` is `new Hono<{ Bindings: Env }>()`. `Env` is global, generated into `worker-configuration.d.ts` by `pnpm cf-typegen`; don't import or redeclare it
- The Worker entry `src/index.ts` is a `WorkerEntrypoint` class whose `fetch` calls `App.fetch(request, this.env, this.ctx)`; don't export a `{ fetch }` object
- Read env via `c.env`, never `process.env`

## Middleware Chain

The order is fixed in `src/hono/app.ts` and listed in this app's `AGENTS.md`: requestId → secure headers → onError → cors → rateLimiter, then route-level session check and `zValidator`. The rate limiter runs before the session check so an unauthenticated flood does not cost a session lookup per request.

## Route Structure

- Handlers: thin wrappers, call services
- Services: business logic, call data-ops queries
- Keep handlers focused on HTTP concerns

```ts
// hono/handlers/client-handlers.ts
clients.get('/:id', zValidator('param', IdParamSchema), async (c) => {
  const { id } = c.req.valid('param')
  return c.json(unwrap(await clientService.getClientById(id)), 200)
})
```

## Request Validation

Validate requests with `zValidator` from `@hono/zod-validator`, not raw `z.parse()`, `z.safeParse()`, or manual `c.req.json()` parsing in handlers, so every handler reads typed input from `c.req.valid()` and invalid input fails the same way everywhere.

Pass `zValidator()` a named schema imported from `@repo/data-ops/{domain}`, not an inline `z.object()`, because data-ops is where the frontend reads the same schemas. If the schema doesn't exist yet, add it to data-ops first.

```ts
// CORRECT — named schema from data-ops
import { zValidator } from '@hono/zod-validator'
import { ClientCreateRequestSchema, IdParamSchema } from '@repo/data-ops/client'

clients.post('/', zValidator('json', ClientCreateRequestSchema), async (c) => {
  const data = c.req.valid('json') // typed
})

// WRONG — inline z.object()
zValidator('param', z.object({ id: z.uuid() }))

// WRONG — raw Zod parsing
const body = await c.req.json()
const data = ClientCreateRequestSchema.parse(body)
```

## Errors and Responses

Services return `Result<T>` from `@repo/data-ops/errors` for expected failures, with an `AppError` as the error; they don't throw `HTTPException`. Handlers `unwrap` the result and answer the data; a failed result throws its `AppError`. `onErrorHandler` in `middleware/error-handler.ts` writes the body of every **thrown** error (see `error-handling.md`): it answers `{ error, code, field?, requestId }` and logs a thrown 5xx. An `HTTPException` built with `{ res }` keeps that response's JSON fields, headers and `code`. Three error responses do not pass through it: a `zValidator` failure answers the validator's default 400 body (`{ success: false, error: <ZodError> }`, no `code`, no `requestId`); an unmatched route answers Hono's plain-text `404 Not Found`; `GET /health/ready` writes its own 503 readiness body, unlogged.

```ts
// Success: the data itself, no envelope. Failure: unwrap throws the AppError
return c.json(unwrap(await clientService.createClient(data)), 201)

// No body on success
unwrap(await clientService.deleteClient(id))
return c.body(null, 204)
```
