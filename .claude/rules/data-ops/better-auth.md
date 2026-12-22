---
paths:
  - "packages/data-ops/src/auth/**/*.ts"
  - "packages/data-ops/config/auth.ts"
---

# Better Auth Rules

## Configuration

- All options live in `createBetterAuth` (`src/auth/setup.ts`). Two places build an instance from it: each Worker entry calls `setAuth()` (`src/auth/server.ts`) with the Drizzle adapter (`provider: "pg"`), and `config/auth.ts` is the instance the `better-auth:generate` CLI reads
- Auth tables use `auth_`-prefixed model names (`auth_user`, `auth_session`, `auth_account`, `auth_verification`); keep the prefix for new ones
- Never edit `drizzle/auth-schema.ts`. After changing options, run `pnpm better-auth:generate`, then `db:generate:{env}` and `db:migrate:{env}`
- Keep `logger: { log: logAuthEvent }` and `onAPIError: { throw: true }`: a failed query's message holds its parameters (a session token, an email), and without them Better Auth or its router prints it whole. `auth.handler` therefore throws what is not an `APIError`; its caller, user-application's `routes/api/auth.$.tsx`, logs it through `logUnhandledError` and answers an empty 500 with `X-Request-Id` from `requestIdOf`. An `APIError` keeps Better Auth's own answer (see `error-handling.md`, "No query parameter reaches a log line")
- Keep `rateLimit: { enabled: false }`: Better Auth counts in memory, so per isolate. The `ua:auth:write` rule in `src/rate-limit/policy.ts` limits every write under `/api/auth` instead, by address

## Extending the User

Add fields with `user.additionalFields`; `input: false` stops the client from setting them. The existing `approved` flag works this way: every sign-up starts unapproved, and both apps refuse such accounts with `NOT_APPROVED` (403): user-application's global middleware (see its `auth.md` rule) and data-service's `sessionAuth`. A new way to reach data has to check the flag too.
