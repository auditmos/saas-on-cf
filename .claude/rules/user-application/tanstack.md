---
paths:
  - "apps/user-application/**/*.{ts,tsx}"
---

# TanStack Rules (Start, Router, Query, Form)

## Server Functions

Server functions live in `core/functions/{domain}/`: `direct.ts` calls data-ops, `binding.ts` goes through the `DATA_SERVICE` binding. Validate input with a function that parses a Zod schema through `parseInput(schema, data)` from `core/middleware/server-fn-errors.ts`, as every existing one does:

```ts
import { IdParamSchema } from '@repo/data-ops/client'

export const getClientDirect = createServerFn()
  .validator((data: z.infer<typeof IdParamSchema>) => parseInput(IdParamSchema, data))
  .handler(async (ctx) => getClient(ctx.data.id))

// call site
await getClientDirect({ data: { id } })
```

A function that takes a client id checks it with `IdParamSchema`, data-service's own check (a UUID, else `"Invalid ID format"` on `id`), so a malformed id never reaches a query or a request path; the update functions extend it with `data`.

Only `parseInput` makes bad input `VALIDATION` 400: it throws `validationError`, an `AppError`. A validator that calls `IdParamSchema.parse(data)` itself throws a raw `ZodError`, which the boundary logs and answers as `INTERNAL` 500, the same as a handler's `ZodError` (`ClientSchema.parse` of a row that does not fit). Never call `parseInput` in a handler.

Auth runs as global middleware; don't add it per function (see `auth.md`).

Cross-site requests: `start.tsx` registers `requestMiddleware: [csrfMiddleware]`, TanStack Start's `createCsrfMiddleware` filtered to server functions. A server-function request the browser does not mark same-origin is answered 403 before any function runs; keep it registered (`core/server-fn-csrf.test.ts`).

Errors: `start.tsx` registers `functionMiddleware: [serverFnErrors, protectedFunctionMiddleware]` and `serializationAdapters: [appErrorAdapter, apiErrorAdapter]`. Throw `AppError` from `@repo/data-ops/errors` for a failure the user can act on (`CONFLICT`, `NOT_FOUND`, …) and let anything else propagate: `serverFnErrors` lets an `AppError` whose status is an integer from 400 to 599 (a validator's `parseInput` failure among them) through with the request's id set as its `requestId`, and logs anything else, a `ZodError` and an `AppError` with any other status included, before answering `INTERNAL` 500 under the same id. Never wrap an unknown error in an `AppError` yourself, nor set its `requestId`. A failed data-service response is thrown as `await toApiError(response, fallback)` (an `ApiError`), which the boundary lets through unchanged. The adapters bring both to the browser with their `code`, `status`, `field` and `requestId` (the boundary's on an `AppError`, data-service's on an `ApiError`). Details: `error-handling.md`.

## Router — Search Params Callbacks (Critical)

`validateSearch` schemas with `.default()` produce required fields in output type, but Router provides optional fields in the `prev` callback. Always provide fallback defaults:

```ts
// Bad — prev.limit is number | undefined, not number
navigate({ search: (prev) => ({ ...prev, ...updates }) })

// Good — explicit defaults
navigate({
  search: (prev) => ({
    limit: prev.limit ?? 20,
    offset: prev.offset ?? 0,
    status: prev.status,
    ...updates,
  }),
})
```

## Query Keys and Options

`lib/query-keys.ts` holds the key factory (`clientKeys`) and the query options for each access pattern (`clientDirectQueries`, `clientBindingQueries`, `clientApiQueries`). Add a new entity there through `createEntityQueryOptions`, and invalidate with the factory's prefixes (`clientKeys.all`, `clientKeys.lists()`).

## Data Loading (SSR)

The route loader primes the cache and the component reads the same options, so SSR data hydrates without a second fetch:

```tsx
loaderDeps: ({ search }) => ({ limit: search.limit, offset: search.offset }),
loader: async ({ context, deps }) => {
  await context.queryClient.ensureQueryData(clientDirectQueries.list(deps))
},
// in the component: same options, params from the URL
const pagination = Route.useSearch()
const { data } = useQuery(clientDirectQueries.list(pagination))
```

## Forms & Mutations

See `form-patterns.md` for `useForm` + `useMutation` template, mutate vs mutateAsync, and schema alignment.

## Route Tree Regeneration

After adding/removing/renaming route files, `routeTree.gen.ts` must be regenerated:

```bash
cd apps/user-application && npx @tanstack/router-cli generate
```

- **DO NOT** use `npx tsr generate` — that's a tree-shaker, not the router codegen
- Route tree is also auto-regenerated during `pnpm run dev` and `pnpm run build`
- After regeneration, TS errors about unknown route paths resolve immediately
