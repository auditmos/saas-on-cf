---
paths:
  - "apps/user-application/**/*.{ts,tsx}"
---

# Client Auth Rules (Better Auth)

## Auth Client

`lib/auth-client.ts` exports one `authClient = createAuthClient()`, with no options:
the auth handler is same-origin at `routes/api/auth.$.tsx`, which is Better Auth's
default base path. Call methods on it; it has no destructured exports.

The route answers only what Better Auth throws (`onAPIError: { throw: true }`): it logs it
once through `logUnhandledError` (`route: "/api/auth/$"`) and returns a 500 without a body,
with `X-Request-Id` from `requestIdOf(request)` (`core/middleware/server-fn-errors.ts`), never
an id of its own. An `APIError` keeps Better Auth's own `{ message, code }`. Don't give either
the `{ error, code, requestId }` body: Better Auth's client parses its own shape.

```tsx
import { authClient } from '@/lib/auth-client'

const { data: session } = authClient.useSession()
await authClient.signOut()
```

## Protected Routes

Server functions are protected by default: `protectedFunctionMiddleware` in
`core/middleware/auth.ts` is registered as global `functionMiddleware` in `start.tsx`,
after the error boundary `serverFnErrors`. It throws `AppError` from
`@repo/data-ops/errors` instead of redirecting: `UNAUTHORIZED` (401) when signed out,
`NOT_APPROVED` (403) while awaiting approval. Both pass `serverFnErrors` unchanged and
reach the browser with their code (`appErrorAdapter`); if reading the session throws,
the boundary logs it and the caller gets `INTERNAL` (500). Only functions listed in
`core/public-server-fns.ts` run without a session.

Pages are protected by the layout route, so everything nested under it is covered —
including routes added later:

```tsx
// routes/_auth/route.tsx
export const Route = createFileRoute('/_auth')({
  beforeLoad: async ({ location }) => {
    const auth = await getAuthView()
    if (auth.view === 'signed-out') {
      throw redirect({ to: '/signin' })
    }
    if (auth.view === 'pending-approval' && location.pathname.replace(/\/$/, '') !== '/dashboard') {
      throw redirect({ to: '/dashboard' })
    }
    return { auth }
  },
})
```

An unapproved account only ever sees `/dashboard`, where the layout renders the
pending-approval screen. Child loaders run before the layout renders, and their
server functions reject such an account (`NOT_APPROVED`), so on any page that
loads data it would get a 500. Keep `/dashboard` free of loaders;
`auth-route-guard.test.ts` checks it.

Read the session with `getSession({ headers: getRequest().headers })`, never
`getSession(getRequest())`. Better Auth copies its argument, a `Request` keeps
its headers on the prototype, and the copy fails with "Headers is required".

## Auth Forms

Uses standard `form-patterns.md` template. Auth-specific notes:

- `mutationFn` wraps `authClient.signIn.email(data)` — check `result.error` and throw an `AppError` with Better Auth's message and `codeForStatus(status ?? 400)` (`authError` in `components/auth/email-auth.tsx`)
- Use `mutateAsync` + `navigate({ to: "/dashboard" })` in `onSubmit`, catching the rejection (`form-patterns.md`, "mutate vs mutateAsync")
- No `onSuccess` on mutation — navigation happens in form's `onSubmit`

## Security Patterns

- Never expose tokens in client code
- Use HTTP-only cookies (Better Auth default)
- Validate session on sensitive operations

## Server Functions with Auth

Don't add auth middleware per function — the global middleware already runs. Read the
caller from `context.auth`, which is `{ status: "public" }` or
`{ status: "authorized", userId, email }`; check `status` before using the identity.
