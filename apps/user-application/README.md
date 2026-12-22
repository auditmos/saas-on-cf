# SaaS-on-CF (Software as a Service on Cloudflare) - User Application

Modular web application template - user application (frontend package)

## Architecture

Frontend application built with TanStack Start, featuring server-side rendering, authentication, and seamless integration with Cloudflare Workers and the data service.

- **`cloudflare.config.ts`** - The Worker, its service binding and its other bindings, one complete configuration per mode (`development`, `staging`, `production`). Read by the `cf` CLI and the Cloudflare Vite plugin; there is no Wrangler configuration file.

### Directory Structure

#### [`src/server.ts`](./src/server.ts)
Custom Cloudflare Workers entry point. Initializes database connection and authentication setup.

- **Database initialization** - Connects to PostgreSQL via `@repo/data-ops`
- **Authentication setup** - Configures Better Auth with database adapter

#### [`src/router.tsx`](./src/router.tsx)
TanStack Router configuration with SSR query integration.

- **Route tree** - Auto-generated from file-based routing
- **Query integration** - TanStack Query SSR setup

#### [`src/routes/`](./src/routes/)
File-based routing with TanStack Router.

##### [`src/routes/__root.tsx`](./src/routes/__root.tsx)
Root layout component applied to all routes.

##### [`src/routes/_auth/`](./src/routes/_auth/)
Authenticated routes. [`route.tsx`](./src/routes/_auth/route.tsx) is the server-side guard: a signed-out request is redirected to `/signin`, and a signed-in but unapproved user is redirected to `/dashboard`, which shows the pending-approval screen and loads no data.

- **`app/`** - Placeholder for your application's own routes
- **`dashboard/`** - Demo of the three data-access patterns, one CRUD set each: `direct/`, `binding/`, `api/`

##### Public routes

- **`index.tsx`** - Landing page
- **`signin.tsx`**, **`signup.tsx`** - Email and password sign-in and sign-up

##### [`src/routes/api/`](./src/routes/api/)
API route handlers.

- **`auth.$.tsx`** - Better Auth API endpoints
- **`health.ts`** - Health check; a failed data-service binding call answers `"Data service unreachable"`, never the error's own message, and is logged through `logHealthCheckFailure`, as is a failed database check (`checkDatabase(env)`)

#### [`src/core/`](./src/core/)
Core business logic and server functions.

##### [`src/core/functions/`](./src/core/functions/)
Server functions.

- **`auth/session.ts`** - `getAuthView`, the session check the `_auth` guard calls
- **`clients/direct.ts`** - Demo CRUD straight against `@repo/data-ops` (Pattern 2)
- **`clients/binding.ts`** - Demo CRUD through the `DATA_SERVICE` service binding (Pattern 1)
- **`example-functions.ts`** - Sample server function with its own middleware

##### [`src/core/middleware/`](./src/core/middleware/)
Server-side middleware.

- **`server-fn-errors.ts`** - `serverFnErrors`, the error boundary every server function's errors pass through, registered first in [`src/start.tsx`](./src/start.tsx)
- **`auth.ts`** - `protectedFunctionMiddleware`, registered globally in [`src/start.tsx`](./src/start.tsx) so every server function requires an approved session
- **`example-middleware.ts`** - Sample middleware that adds to the context

##### Other modules

- **[`public-server-fns.ts`](./src/core/public-server-fns.ts)** - The complete list of server functions reachable without a session
- **[`errors.ts`](./src/core/errors.ts)** - `ApiError` and `toApiError`, which turn a failed data-service response into an error, and `appErrorAdapter` / `apiErrorAdapter`, which carry an `AppError` / `ApiError` across the server-function boundary, see [Error Handling](#error-handling)
- **[`auth-view.ts`](./src/core/auth-view.ts)** - Maps a session to signed-out / pending / authorized

### Server Functions & Data Access

> **Demo Routes:** [`src/routes/_auth/dashboard/`](./src/routes/_auth/dashboard/) implements each pattern: `direct/` is Pattern 2, `binding/` is Pattern 1, `api/` is Pattern 3.

#### Three Data Access Patterns

| Pattern | Flow | Use Case |
|---------|------|----------|
| **1. Server Fn → data-service** | Browser → Server Function → Service Binding → data-service API | CRUD with business logic, shared APIs |
| **2. Server Fn → data-ops** | Browser → Server Function → data-ops → Database | Auth, performance-critical, transactions |
| **3. Client → data-service** | Browser → data-service (public API) | Mobile apps, SPAs, real-time features |

#### Choosing the Right Pattern

```
                    Need server-side logic?
                           │
              ┌────────────┴────────────┐
              │ YES                     │ NO
              ▼                         ▼
    Is the operation also         Pattern 3:
    used by external APIs?        Client → data-service
              │                   (requires public API setup)
    ┌─────────┴─────────┐
    │ YES               │ NO
    ▼                   ▼
Pattern 1:          Pattern 2:
Server Fn →         Server Fn → data-ops
data-service        (direct database)
```

#### Pattern Trade-offs

| Consideration | Pattern 1 (via data-service) | Pattern 2 (direct data-ops) | Pattern 3 (client direct) |
|--------------|------------------------------|----------------------------|--------------------------|
| **Latency** | Higher (2 hops) | Lower (1 hop) | Medium |
| **Code reuse** | Shares with external APIs | Frontend-specific | Shares with external APIs |
| **SSR support** | Yes | Yes | No |
| **Complexity** | Medium | Low | Low (but auth is harder) |

#### Quick Reference

| Operation Type | Recommended Pattern |
|----------------|-------------------|
| Auth/session | Pattern 2 (data-ops) |
| User CRUD | Pattern 1 (data-service) |
| Dashboard aggregations | Pattern 2 (data-ops) |
| Mobile API | Pattern 3 (client direct) |
| Admin operations | Pattern 1 (data-service) |

---

### TanStack Form

`@tanstack/react-form` is installed and used by every create, read and update demo and by [`email-auth.tsx`](./src/components/auth/email-auth.tsx). The form holds field state and client-side validators; submitting hands the values to a TanStack Query mutation, which calls a server function (or the browser API client). Server-side validation is the server function's `.validator()` parsing the shared Zod schema — the form does not submit `FormData`, so it needs JavaScript.

#### Form Setup Pattern

From [`dashboard/direct/create.tsx`](./src/routes/_auth/dashboard/direct/create.tsx):

```typescript
import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createClientDirect } from "@/core/functions/clients/direct";
import { clientKeys } from "@/lib/query-keys";

const queryClient = useQueryClient();

const mutation = useMutation({
  mutationFn: (data: { name: string; surname: string; email: string }) =>
    createClientDirect({ data }),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: clientKeys.all });
    form.reset();
  },
});

const form = useForm({
  defaultValues: { name: "", surname: "", email: "" },
  onSubmit: async ({ value }) => {
    mutation.reset();
    mutation.mutate(value);
  },
});
```

#### Field Validators

```typescript
<form.Field
  name="email"
  validators={{
    // Runs on every change
    onChange: ({ value }) => {
      if (!value) return "Required";
    },
    // Runs when field loses focus
    onBlur: ({ value }) => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return "Invalid email";
      }
    },
    // Async validation (debounced)
    onChangeAsync: async ({ value }) => {
      await new Promise((r) => setTimeout(r, 500));
      const exists = await checkEmailExists(value);
      return exists ? "Email already registered" : undefined;
    },
    onChangeAsyncDebounceMs: 500,
  }}
>
```

#### Form-Level Validation

```typescript
const form = useForm({
  ...formOpts,
  validators: {
    onChange: ({ value }) => {
      if (value.password !== value.confirmPassword) {
        return "Passwords do not match";
      }
    },
  },
});
```

#### Subscribing to Form State

```typescript
// Subscribe to specific state slices for performance
<form.Subscribe selector={(state) => [state.canSubmit, state.isSubmitting]}>
  {([canSubmit, isSubmitting]) => (
    <button disabled={!canSubmit}>{isSubmitting ? "..." : "Submit"}</button>
  )}
</form.Subscribe>

// Or use useStore for more complex subscriptions
const errors = useStore(form.store, (state) => state.errors);
const isDirty = useStore(form.store, (state) => state.isDirty);
```

---

### Direct Server Functions (Simple Mutations)

For simple mutations (delete, toggle) call a server function from a TanStack Query mutation, with no form. Authentication needs no code here: the global middleware already requires an approved session (see [Middleware Patterns](#middleware-patterns)).

From [`core/functions/clients/binding.ts`](./src/core/functions/clients/binding.ts), where `makeBindingRequest` calls the data-service over the `DATA_SERVICE` binding with `DATA_SERVICE_API_TOKEN`, and `toApiError` turns its error body into an `ApiError`:

```typescript
export const deleteClientBinding = createServerFn({ method: "POST" })
  .validator((data: unknown) => parseInput(IdParamSchema, data))
  .handler(async (ctx): Promise<void> => {
    const response = await makeBindingRequest(`/clients/${ctx.data.id}`, {
      method: "DELETE",
    });

    if (!response.ok) throw await toApiError(response, "Failed to delete client");
  });
```

#### With TanStack Query

```typescript
const deleteMutation = useMutation({
  mutationFn: (id: string) => deleteClientBinding({ data: { id } }),
  onSuccess: () => {
    // Key factories live in `src/lib/query-keys.ts` — invalidate through them
    // rather than retyping the array, so a key change cannot miss a call site.
    queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
  },
});

<button onClick={() => deleteMutation.mutate(clientId)}>
  {deleteMutation.isPending ? "Deleting..." : "Delete"}
</button>
```

---

### Zod Schema Patterns

Schemas live with their domain in `@repo/data-ops` and are shared by both apps. The demo domain is `client`: [`packages/data-ops/src/client/schema.ts`](../../packages/data-ops/src/client/schema.ts), imported as `@repo/data-ops/client`.

#### Schema Types

| Kind | Exports |
|------|---------|
| Domain (what a record looks like) | `ClientSchema` |
| Requests (what a caller sends) | `ClientCreateRequestSchema`, `ClientUpdateRequestSchema`, `PaginationRequestSchema`, `IdParamSchema` |
| Responses | `ClientListResponseSchema`, `PaginationMetaSchema` |
| Inferred types | `Client`, `ClientCreateInput`, `ClientUpdateInput`, `PaginationRequest`, `ClientListResponse` |

The error body's schema, `ErrorResponseSchema`, and its type `ErrorResponse` belong to no domain: they live in `@repo/data-ops/errors`.

```typescript
export const ClientCreateRequestSchema = z.object({
  name: z.string().min(1, "Name is required").max(30, "Name must be at most 30 characters"),
  surname: z
    .string()
    .min(1, "Surname is required")
    .max(30, "Surname must be at most 30 characters"),
  email: z.email("Invalid email format"),
});
```

#### Using in Server Functions

```typescript
import { ClientCreateRequestSchema, type ClientCreateInput } from "@repo/data-ops/client";
import { parseInput } from "@/core/middleware/server-fn-errors";

export const createClientDirect = createServerFn({ method: "POST" })
  .validator((data: unknown): ClientCreateInput => parseInput(ClientCreateRequestSchema, data))
  .handler(async (ctx) => {
    // ctx.data is typed and validated
  });
```

---

### Middleware Patterns

#### Authentication Middleware

Server functions are public HTTP endpoints, so authentication is the default rather than something each function opts into. [`src/start.tsx`](./src/start.tsx) registers `protectedFunctionMiddleware` as global `functionMiddleware`, after the error boundary `serverFnErrors` (see [Error Handling](#error-handling)):

```typescript
export const startInstance = createStart(() => {
  return {
    defaultSsr: true,
    requestMiddleware: [csrfMiddleware],
    functionMiddleware: [serverFnErrors, protectedFunctionMiddleware],
    serializationAdapters: [appErrorAdapter, apiErrorAdapter],
  };
});
```

A new server function is therefore protected without any auth code. Its handler receives `context.auth`, which is `{ status: "authorized", userId, email }` for an approved session. A missing session throws `UNAUTHORIZED` (401); an unapproved account throws `NOT_APPROVED` (403).

`csrfMiddleware` is TanStack Start's `createCsrfMiddleware`, filtered to server-function requests: one the browser does not mark same-origin (`Sec-Fetch-Site`, else `Origin`, else `Referer`) is answered 403 before any function runs, so a page on another site cannot call a server function with the visitor's session cookie. Pages and API routes are not filtered; Better Auth checks the origin of `/api/auth/*` itself.

To make a function reachable anonymously, add it to `PUBLIC_SERVER_FNS` in [`public-server-fns.ts`](./src/core/public-server-fns.ts) with the reason, and update the expected list in [`scripts/server-fn-enumeration.test.ts`](../../scripts/server-fn-enumeration.test.ts) — the test fails until you do, so opening an endpoint is always visible in review. Its handler then sees `context.auth.status === "public"`.

#### Custom Context Middleware

Per-function middleware runs in addition to the global one. From [`example-middleware.ts`](./src/core/middleware/example-middleware.ts) and [`example-functions.ts`](./src/core/functions/example-functions.ts):

```typescript
export const exampleMiddlewareWithContext = createMiddleware({
  type: "function",
}).server(async ({ next }) => {
  return await next({
    context: {
      data: "Some Data From Middleware",
    },
  });
});

const baseFunction = createServerFn().middleware([exampleMiddlewareWithContext]);

export const examplefunction = baseFunction
  .validator((data: ExampleInput) => parseInput(ExampleInputSchema, data))
  .handler(async (_ctx) => {
    return "Function executed successfully";
  });
```

---

### Error Handling

#### Two error classes

Not a hierarchy of `NotFoundError` / `ForbiddenError` / `ConflictError`: the
thing a caller branches on is the `code`. Which class depends on who decided
the failure:

| Class | Thrown by | Use it for |
|-------|-----------|------------|
| `AppError` from `@repo/data-ops/errors` (the class data-service throws too) | this app's own server code: the auth middleware, `direct.ts`, the boundary | a failure this app decides |
| `ApiError` from [`core/errors.ts`](./src/core/errors.ts) | `toApiError(res, fallback)`, in `binding.ts` and `lib/api-client.ts` | a failed response from data-service; never built by hand |

```typescript
new AppError(message, code, status, field?)
new ApiError(message, status, code?, field?, requestId?) // via toApiError(res, fallback)
```

| Field | Purpose |
|-------|---------|
| `message` | Shown to the user as-is — write it for them, not for a log |
| `code` | An `ErrorCode`: `VALIDATION`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`, `NOT_APPROVED`. Optional on `ApiError`: a body without a known code gives `undefined` |
| `status` | HTTP status |
| `field` | Which input the message belongs to, e.g. `"email"`; absent when none |
| `requestId` | The id to quote. On an `ApiError`, the one data-service logged the request under; on an `AppError`, the one the boundary below set (never passed to the constructor) |

#### Where it gets thrown

**Auth middleware** ([`core/middleware/auth.ts`](./src/core/middleware/auth.ts))
— the two states are kept distinct on purpose, because the interface renders a
pending-approval screen for one and a signed-out screen for the other:

```typescript
throw new AppError("Authentication required", "UNAUTHORIZED", 401);
throw new AppError("Account pending approval", "NOT_APPROVED", 403);
```

**Direct server functions** ([`core/functions/clients/direct.ts`](./src/core/functions/clients/direct.ts))
— only for failures a user can act on. Drizzle puts the Postgres error in
`error.cause`, never in `error.message` (which only ever holds the failed SQL),
so the constraint check reads the pg code through `isUniqueViolation` from
`@repo/data-ops/errors` rather than matching on a string. Anything else is
rethrown as it is, for the boundary below:

```typescript
if (isUniqueViolation(error)) {
  throw new AppError("Email already exists", "CONFLICT", 409, "email");
}
throw error;
```

A missing row, also one that goes between the existence check and the write,
is `new AppError("Client not found", "NOT_FOUND", 404)`.

**The boundary** ([`core/middleware/server-fn-errors.ts`](./src/core/middleware/server-fn-errors.ts))
— `serverFnErrors` is the first global `functionMiddleware`, so the errors of
the auth middleware, of a function's `validator` and of its handler all pass
through it:

| Thrown | The browser receives | Logged |
|--------|----------------------|--------|
| `AppError` whose status is an integer from 400 to 599 | the same `AppError`, with the request's id as `requestId` | no |
| a validator's `parseInput` failure (an `AppError`) | `validationError(error)`: `VALIDATION`, 400, the first issue's message, `field` = its path joined by ".", and the request's id | no |
| `ApiError` (a binding call's) | the same `ApiError`, data-service's id unchanged | no: data-service logged it |
| `redirect()`, `notFound()` | the same value | no |
| anything else, any other `ZodError`, an `AppError` with another status (a wiring mistake) and a thrown non-`Error` included | `AppError("Internal server error", "INTERNAL", 500)`, with the request's id | once, through `logUnhandledError`, with `route: "serverFn:<name>"` and the request's id as `requestId` |

The request's id is its `cf-ray`, else a UUID drawn once per request, so the
log record, the browser's error and every nested server function share it.
`requestIdOf` in the same file is its one source: the `/api/auth/$` route logs
what Better Auth throws under it and answers that 500, still without a body,
with the id as `X-Request-Id`.

The real message of an unexpected error goes only to the log, because a
Drizzle message carries the SQL and its parameters.

Only a validator's failure is the caller's mistake. A new server function's
validator parses with `parseInput(schema, data)` from
[`server-fn-errors.ts`](./src/core/middleware/server-fn-errors.ts), never
`schema.parse(data)`. A `ZodError` from anywhere else is the server's: a
handler's `ClientSchema.parse` of a stored row or a data-service body that does
not fit arrives as the logged `INTERNAL` 500, never as "Invalid email address"
the user did not type. So does a validator that calls `schema.parse` itself,
so one that forgets `parseInput` fails safe.

**HTTP boundaries** — [`binding.ts`](./src/core/functions/clients/binding.ts)
and [`lib/api-client.ts`](./src/lib/api-client.ts) throw every failed
data-service response as `toApiError(response, fallback)`, so a failure
upstream keeps its message ("Email already exists"), `code`, `field` and
`requestId`:

```typescript
if (!response.ok) throw await toApiError(response, "Failed to create client");
```

`toApiError` reads data-service's `{ error, code, field?, requestId }` body
defensively. A gateway may answer with HTML or nothing: then `fallback` becomes
the message and the real status is kept. `requestId` comes from the body, else
from the `X-Request-Id` header; a `code` that is not an `ErrorCode` becomes
`undefined`. Each binding function's fallback is its own ("Failed to fetch
client", "Failed to delete client", …); `lib/api-client.ts` uses "Request
failed", and "Failed to delete client" for a delete.

#### Rendering it

An error thrown in a server function arrives in the browser as the same class
with the same fields: an `AppError` and an `ApiError`, each with `message`,
`code`, `status`, `field` and `requestId`. TanStack Start would
otherwise keep only the message (router-core's `ShallowErrorPlugin`);
`appErrorAdapter` and `apiErrorAdapter` in [`core/errors.ts`](./src/core/errors.ts),
registered as `serializationAdapters` in [`src/start.tsx`](./src/start.tsx),
carry the rest, and Start places them ahead of that plugin. `lib/api-client.ts`
throws its `ApiError` in the browser directly.

A page never reads the error itself. It passes it, with the names of its
inputs, to `placeError` from [`components/form-error`](./src/components/form-error/index.ts),
the one placement rule:

| The error's `field` | Shown |
|---------------------|-------|
| names one of the inputs (`"email"`) | under that input |
| `data.<input>` (`"data.name"`: the update functions wrap their input in `{ id, data }`) | under `<input>` |
| anything else, or none | a whole-form alert, with "Request ID: &lt;id&gt;" under it when the `ApiError` or `AppError` has one |

```tsx
const placed = usePlacedError(mutation.error, ["name", "surname", "email"]);

<FormErrorAlert alert={placed.form} />
<form.Field name="email">
  {(field) => (
    <FormInput
      id={field.name}
      label="Email"
      value={field.state.value}
      onChange={(e) => {
        field.handleChange(e.target.value);
        placed.changed(field.name);
      }}
      onBlur={field.handleBlur}
      errors={field.state.meta.errors}
      serverMessage={placed.fields[field.name]}
    />
  )}
</form.Field>
```

All six create and update pages under `dashboard/direct`, `dashboard/binding`
and `dashboard/api` do this. `usePlacedError` is `placeError` plus
`changed(input)`: once the user changes an input, its server message goes, and
it shows again only when a later submit fails with one. `FormInput` ties each
message under its input, the validator's and the server's, to the input
(`aria-invalid`, `aria-describedby`) and gives it `role="alert"`, so a screen
reader announces it as it does the whole-form alert. The sign-in and sign-up
form uses `FormInput` for its validator messages.
The list, read and delete pages have no inputs, so they pass `[]`, and an error
of the page's own query or mutation lands in their whole-form alert, with its
request id:

```tsx
<FormErrorAlert title="Error" alert={placeError(error, []).form} />
```

On the Direct and Binding Read and Update pages a failed load reaches that
alert too: the loader calls `prefetchQuery`, which never throws, so the error
stays in the query cache. The page's `useQuery` is disabled only while its
query has failed without data (`status` `"error"`, `data` `undefined`), so it
shows that error rather than fetch it again on its own, on mount or after a
search. The error is never final: searching another id runs the loader, and
pressing Search with the same id after a failure calls `router.invalidate()`,
as the error screen's "Try again" did. A client already shown whose background
refresh failed keeps query-core's defaults: window focus, a reconnect or an
invalidation fetch it again. The page keeps its search field.

Where the route's loader awaits its query instead (`ensureQueryData`, or
`queryClient.query` on Binding → List: Direct and Binding list and delete), the
error is thrown before the page renders, and the router's
`defaultErrorComponent`,
[`DefaultCatchBoundary`](./src/components/default-catch-boundary.tsx), shows it
in the page's place, inside the dashboard layout. Its text is `errorAlert(error)`, the function behind every whole-form
alert, so a Binding page's `ApiError` shows its request id there too, and so
does a Direct page's `AppError`, with the id the boundary set.

Invalid input is caught twice: TanStack Form runs its own field validators in
the browser before anything is sent (see [Field Validators](#field-validators)),
and a server function's `validator` parses with Zod, through `parseInput`,
before the handler runs. A failure there arrives as `VALIDATION` with the first issue's message, e.g.
"Name must be at most 30 characters", never Zod's list of every issue.

---

### Implementation Checklists

#### TanStack Form Checklist

- [ ] Ensure the Zod request schema exists in the domain's `schema.ts` in `@repo/data-ops`
- [ ] Create the server function the form submits to (see the checklist below)
- [ ] Wrap it in `useMutation`, invalidating the affected `clientKeys`-style query keys on success
- [ ] Create the form with `useForm({ defaultValues, onSubmit })`, calling `mutation.mutate(value)` from `onSubmit`
- [ ] Add field-level validators in `<form.Field>`
- [ ] Use `<form.Subscribe>` for submit button state
- [ ] Render each input through `<FormInput>`, with its validator messages (`errors`)
- [ ] Show server-side failures through `usePlacedError(mutation.error, <input names>)`: `serverMessage` on each `<FormInput>`, `placed.changed(field.name)` in its `onChange`, one `<FormErrorAlert>` for the rest (see [Rendering it](#rendering-it))

#### Direct Server Functions Checklist

- [ ] Ensure the Zod schema exists in the domain's `schema.ts` in `@repo/data-ops`
- [ ] Import schemas and types from `@repo/data-ops/<domain>`
- [ ] Create the server function in `src/core/functions/`
- [ ] Leave auth to the global middleware; add to `PUBLIC_SERVER_FNS` only if anonymous callers need it
- [ ] Use `.validator()` with the imported Zod schema, parsed through `parseInput(schema, data)`, so bad input is `VALIDATION` 400 and not a logged 500
- [ ] Throw `AppError` only for a failure the user can act on (`CONFLICT`, `NOT_FOUND`, …); let anything else propagate to `serverFnErrors`, which logs it and answers `INTERNAL` (see [Error Handling](#error-handling))
- [ ] Use TanStack Query (`useQuery`/`useMutation`) in UI
- [ ] Handle loading/error states in component

#### When to Use Which Approach

| Use Case | Approach |
|----------|----------|
| Create/Edit forms with multiple fields | TanStack Form + useMutation |
| Complex validation (async, cross-field) | TanStack Form validators + server-side Zod |
| Simple delete/toggle actions | Direct Server Function + useMutation |
| Data fetching | Direct Server Function + useQuery |
| Quick mutations from buttons | Direct Server Function + useMutation |

#### [`src/components/`](./src/components/)
React components organized by feature.

##### [`src/components/auth/`](./src/components/auth/)
Authentication UI components.

- **`account-dialog.tsx`** - User account management dialog
- **`email-auth.tsx`** - Email and password sign-in / sign-up form
- **`pending-approval.tsx`** - Shown to a signed-in account that is not yet approved


##### [`src/components/ui/`](./src/components/ui/)
Shadcn/UI base components (buttons, cards, dialogs, etc.).

**Theming:** Colors use oklch format (shadcn/ui standard). Custom status vars (`--success`, `--warning`, `--info`) are defined in `src/styles.css` alongside the standard shadcn palette. Use semantic theme classes (`text-destructive`, `bg-success/10`, `<Alert variant="success">`) instead of hardcoded Tailwind palette colors.

**tweakcn themes:** Install via `cd apps/user-application && pnpm dlx shadcn@latest add <tweakcn-url>`. Custom status vars survive theme installs (tweakcn merges, doesn't replace). Adjust status color values after theme swap to match new palette.

##### [`src/components/layout/`](./src/components/layout/)
Layout components (header, sidebar).

##### [`src/components/form-error/`](./src/components/form-error/)
`placeError`, the one rule for where a failed request's message goes; `usePlacedError`, the same for a form, dropping an input's message once it changes; `FormInput` and `FormErrorAlert`, which show the result (see [Rendering it](#rendering-it)).

##### [`src/components/landing/`](./src/components/landing/)
Landing page components.

#### [`src/integrations/`](./src/integrations/)
Third-party integrations.

##### [`src/integrations/tanstack-query/`](./src/integrations/tanstack-query/)
TanStack Query setup.

- **`root-provider.tsx`** - Query client for the router context (`setupRouterSsrQueryIntegration` in `router.tsx` provides it to the app)

#### [`src/lib/`](./src/lib/)
Shared utilities and client libraries.

- **`auth-client.ts`** - Better Auth client configuration
- **`api-client.ts`** - Browser client for the public data-service API (Pattern 3); authenticates with the session cookie only
- **`data-service.ts`** - `fetchDataService()`, a thin wrapper over the `DATA_SERVICE` service binding
- **`data-service-url.ts`** - `dataServiceUrl()`, the public data-service URL (`VITE_DATA_SERVICE_URL`, else `http://localhost:8788`; under `pnpm dev:portless`, data-service's portless URL, which `vite.config.ts` puts in its place) that `api-client.ts` calls; the dev server's CSP takes its extra `connect-src` origin from it (rule under "Public API URL (Pattern 3)" below)
- **`query-keys.ts`** - TanStack Query key factories and query options
- **`rate-limit.ts`** - Applies the shared rate-limit policy from `@repo/data-ops/rate-limit` around every request in `src/server.ts`; a throttled request gets the policy's 429 with `requestId` (`requestIdOf`) in its body and as `X-Request-Id`, as data-service answers it
- **`security-headers.ts`** - Security headers `src/server.ts` applies to every response it returns, the throttled 429 included; under the dev server `connect-src` can also allow the data-service's `http:` origin (rule under "Public API URL (Pattern 3)" below)
- **`utils.ts`** - Utility functions

### Service Bindings vs Environment Variables

#### Service Bindings (Current Setup)

The application connects to `data-service` via **Cloudflare service bindings** - internal worker-to-worker communication.

```ts
// cloudflare.config.ts
DATA_SERVICE: bindings.worker({ worker: `${projectName}-ds-${environment}` }),
```

**The Worker it reaches, per environment** (`projectName` is the constant `pnpm run init-project` sets in both configs, `saas-on-cf` until then):
- **dev**: `<projectName>-ds-dev`
- **staging**: `<projectName>-ds-staging`
- **production**: `<projectName>-ds-production`

**Usage in code:**
```typescript
import { env } from "cloudflare:workers";

const response = await env.DATA_SERVICE.fetch(
  new Request("https://data-service/clients", { // hostname ignored
    headers: { Authorization: `Bearer ${env.DATA_SERVICE_API_TOKEN}` },
  }),
);
```

The binding skips the network, not the API's auth: `/clients` still wants the bearer token (or a session cookie).

**Benefits:**
- Faster (Cloudflare internal network, no public internet hop)
- The call never leaves Cloudflare's network, and the browser never holds the bearer token
- No CORS configuration needed
- No URL management per environment

#### Content-Security-Policy

`script-src` allows `'unsafe-inline'` and `'unsafe-eval'` on purpose: TanStack Start hydrates the page from inline scripts, and the dev server needs both. It is a default for development, not a recommendation: with it, the policy does not stop an injected inline script. [`lib/security-headers.ts`](./src/lib/security-headers.ts) sends the same directives in every environment.

For production, move to a nonce: draw a random one per request, put it on every inline script the server renders and in the header as `script-src 'self' 'nonce-<value>'`, and drop both `unsafe-` sources. The template does not implement this. Check hydration on a production build, because the dev server's scripts differ.

#### Public API URL (Pattern 3)

The browser demo (`dashboard/api/*`, via [`lib/api-client.ts`](./src/lib/api-client.ts)) calls the data-service over the public internet at `VITE_DATA_SERVICE_URL`, a build-time Vite variable that falls back to `http://localhost:8788`. It sends the Better Auth session cookie (`credentials: "include"`) and no bearer token. The data-service already carries the CORS middleware this needs. [`lib/data-service-url.ts`](./src/lib/data-service-url.ts) is the one place that reads the variable and its fallback.

The CSP's `connect-src` is `'self' https:`. Under the dev server (`vite dev`) it also allows the origin of that URL when the URL is an absolute `http:` URL whose host CSP can name, so the local data-service is reachable. Anything else adds nothing: an `https:` URL (`https:` already allows it), a value that is not an absolute URL, another scheme (`ws:`, `ftp:`), or a host CSP cannot name (an IPv6 literal such as `[::1]`, or a host with `_` or `;`). A built app (`vite build`, `vite preview` included) never adds an origin.

To use it outside local development:
1. Set the environment's `domains` in `apps/data-service/cloudflare.config.ts` (`pnpm run init-project` does it from your domain)
2. Set `VITE_DATA_SERVICE_URL` in the matching `.env.<mode>` file, as an `https:` URL: a built app's CSP allows no `http:` origin
3. Add this app's origin to the data-service's `ALLOWED_ORIGINS` for that environment (dev allows `localhost:3000` and any `https` origin under `.localhost` without it)
4. Set `BETTER_AUTH_COOKIE_DOMAIN` in both apps' `.dev.vars.<mode>` to the domain the two hostnames share (`example.com` for `example.com` and `api.example.com`), or the browser does not send the session cookie to the API and every call answers 401

Without a custom domain, skip step 1, use the data-service Worker's `workers.dev` address in step 2 and `<account>.workers.dev` in step 4; that cookie then reaches every Worker of the account (root README, Deployment).

#### Comparison

| Aspect | Service Binding (`bindings.worker()`) | Public URL (`VITE_DATA_SERVICE_URL`) |
|--------|------------------------------|------------------|
| **Network** | Cloudflare internal | Public internet |
| **Speed** | Faster | Slower |
| **Security** | Stays inside Cloudflare, bearer token held server-side | Public endpoint, session-cookie auth |
| **Use case** | Server functions (Pattern 1) | Client direct calls (Pattern 3) |
| **Setup** | Just binding config | API URL + CORS origin + shared cookie domain |

#### Recommendation

**Use service bindings** (current setup) for all server-side operations. The data-service is reachable from the internet either way, behind its session or bearer check; call it from the browser only when a client outside this app's server needs it.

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
pnpm run deploy:staging:user-application --secrets-file .dev.vars.staging
pnpm run deploy:production:user-application --secrets-file .dev.vars.production
```

`cf` uploads an empty value as an empty string and any other key as one more secret, so
fix whatever the build names before that deploy. Running it again later replaces the
Worker's secrets with the file's.

After that, `pnpm run deploy:staging:user-application` keeps what is set, and stops when a secret
declared since was never set on the Worker. Set a new secret on every deployed Worker
before deploying the code that declares it. One secret is set or changed by name; the
command asks for the value and leaves the others alone:

```bash
pnpm --filter user-application exec cf workers secrets update DATABASE_PASSWORD --worker saas-on-cf-ua-staging --type secret_text
```

The Worker's name is `<projectName>-ua-<environment>`, `projectName` being the constant
at the top of `cloudflare.config.ts`. Change the secret in that mode's file too, so the
file still matches the Worker.

`VITE_DATA_SERVICE_URL` is not a secret: Vite builds it into the browser bundle. It has
its own files, `.env` (local), `.env.staging` and `.env.production`, copied from
[.env.example](./.env.example), and never goes in a `.dev.vars*` file. Left empty it means
`http://localhost:8788`, which is right for local dev only: `pnpm run init-project` sets it in
`.env.staging` and `.env.production` from the domain you give it, and without a domain you set
it to the data-service Worker's `workers.dev` address yourself.

To add a secret:
1. Declare it in `SECRETS` in `cloudflare.config.ts` as `bindings.secret()`
2. Add its name, without a value, to the three `.dev.vars*.example` files, and its value to your own files
3. Classify it in `scripts/log-redaction.test.ts` as secret or readable

`scripts/secret-files.test.ts` fails when an example and the config disagree, when an
example carries a value, and when git or a coding agent could read one of the real files.

Variables the code reads:
- `CLOUDFLARE_ENV` - Current environment (dev/staging/production). Declared in `cloudflare.config.ts` for every mode, never in an env file
- `SERVICE_NAME` - What `GET /api/health` reports as `service`: the config's `projectName` with `-ua`, never in an env file
- `DATABASE_HOST` - PostgreSQL database host
- `DATABASE_USERNAME` - Database username
- `DATABASE_PASSWORD` - Database password
- `BETTER_AUTH_SECRET` - Authentication secret key; must equal the data-service's, which checks the session cookie with its own Better Auth
- `BETTER_AUTH_BASE_URL` - The app's base URL, passed to Better Auth as `baseURL`; must equal the data-service's
- `BETTER_AUTH_COOKIE_DOMAIN` - Optional (empty means none): the domain Better Auth shares the session cookie across subdomains on; when set, must equal the data-service's
- `DATA_SERVICE_API_TOKEN` - Bearer token for service-binding calls; must equal the data-service's `API_TOKEN`
- `VITE_DATA_SERVICE_URL` - Public data-service URL for the browser API client (defaults to `http://localhost:8788`)

