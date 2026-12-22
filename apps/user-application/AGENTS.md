# user-application

TanStack Start frontend with SSR on Cloudflare Workers.

## Stack

- TanStack Start (Router + Query + Form)
- Cloudflare Workers with service bindings
- Better Auth for authentication
- Consumes `@repo/data-ops` for direct DB access and Zod schemas

## Structure

```
src/
├── server.ts                 # Worker entry, DB + auth init
├── router.tsx                # TanStack Router config
├── start.tsx                 # CSRF request middleware, global server-fn middleware (serverFnErrors first), serialization adapters
├── core/
│   ├── errors.ts             # ApiError, toApiError, appErrorAdapter, apiErrorAdapter
│   ├── auth-view.ts          # A session as signed-out / pending / authorized
│   ├── public-server-fns.ts  # The server functions reachable without a session
│   ├── middleware/           # server-fn-errors.ts (serverFnErrors, parseInput, requestIdOf), auth.ts
│   └── functions/            # Server functions: {domain}/direct.ts, binding.ts
├── routes/                   # File-based routing
│   ├── __root.tsx            # Root layout
│   ├── index.tsx             # Landing page
│   ├── signin.tsx            # Sign in
│   ├── signup.tsx            # Sign up
│   ├── _auth/                # Protected routes (require auth)
│   └── api/                  # auth.$.tsx (Better Auth), health.ts
├── lib/
│   ├── utils.ts              # Shared utilities
│   ├── auth-client.ts        # Better Auth client
│   ├── data-service.ts       # Service binding client (DATA_SERVICE)
│   ├── api-client.ts         # Browser client for the public data-service API (session cookie)
│   ├── rate-limit.ts         # withRateLimit: the shared policy around every request
│   └── security-headers.ts   # Headers server.ts applies to every response
└── components/               # React components
    ├── landing/              # Landing page sections
    ├── layout/               # Page shell
    ├── navigation/           # Nav bar
    ├── theme/                # Theme toggle + provider
    ├── auth/                 # Auth components
    ├── client-paging/        # The delete pages' paging: offset in the URL, 10 a page, never past the last page
    ├── form-error/           # placeError, FormInput, FormErrorAlert: where an error is shown
    └── ui/                   # Radix/shadcn primitives
```

Errors (`AppError` / `ApiError`, the `serverFnErrors` boundary, `parseInput`, the request id): see the `error-handling.md` rule.

Every server function requires an approved session (`protectedFunctionMiddleware`, global in `start.tsx`) and a same-origin request (`createCsrfMiddleware`, filtered to server functions): see the `tanstack.md` and `auth.md` rules. A new account is unapproved until `approved` is set on its `auth_user` row (root README, "Approving an account").

## Dev

```bash
pnpm run dev                # local dev (port 3000)
pnpm run build:staging      # vite build --mode staging
pnpm run build:production   # vite build --mode production
pnpm run deploy:staging     # build:staging + cf deploy --prebuilt --mode staging
pnpm run deploy:production  # build:production + cf deploy --prebuilt --mode production
pnpm run cf-typegen         # cf workers types: Env from cloudflare.config.ts
```

## Env vars

Secrets, one file per mode: `.dev.vars` (local), `.dev.vars.staging`, `.dev.vars.production`, each with an empty `.example`. `cloudflare.config.ts` declares every name in `SECRETS`; `pnpm run dev` and every build name what a file is missing, and a Worker's first deploy uploads its file with `--secrets-file` (`cloudflare-deployment.md`):
- `DATABASE_HOST`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_BASE_URL` - must equal the data-service's, which checks the session cookie with its own Better Auth
- `BETTER_AUTH_COOKIE_DOMAIN` - optional (empty means none); when set, must equal the data-service's
- `SERVICE_NAME` - not an env-file var: `cloudflare.config.ts` sets it to `projectName` with `-ua`, and `GET /api/health` reports it as `service`
- `CLOUDFLARE_ENV` - not an env-file var: `cloudflare.config.ts` declares it for every mode (`development` → `dev`, `staging`, `production`). A build without `--mode` would run in mode `production` too, so `requireMode` in `vite.config.ts` refuses a production build whose command line does not name the mode, and there is no bare `build` script
- `VITE_DATA_SERVICE_URL` - public API URL. Not a secret and not on `env`: Vite builds it into the browser bundle from `.env` (local), `.env.staging` or `.env.production`. Empty means `http://localhost:8788`, so staging and production need it set: `pnpm run init-project` does it from the domain it is given
- `DATA_SERVICE_API_TOKEN` - server-side bearer for the service binding; must equal the data-service's `API_TOKEN`

The browser carries no API token: `lib/api-client.ts` authenticates with the session cookie, and `api-token-not-in-bundle.test.ts` fails if a token reaches the bundle.

<important if="you are making server-side calls to data-service from user-application">
## Service Binding (DATA_SERVICE)

Use `fetchDataService()` from `lib/data-service.ts` for server-side calls via Worker service binding. Never call the public API URL from server code.

```ts
import { fetchDataService } from "@/lib/data-service";

const response = await fetchDataService("/health/live");
const data = await response.json();
```

- In a server function, throw a failed response as `if (!response.ok) throw await toApiError(response, "<fallback>")` (`core/functions/clients/binding.ts`); the boundary passes that `ApiError` through with data-service's `requestId`. Never parse the error body yourself
- Server-only — uses `env` from `cloudflare:workers`
- No HTTP/DNS overhead — internal Worker-to-Worker RPC
- Health check: `GET /api/health` verifies binding, DB, and env
- Local dev: the binding reaches a running `pnpm run dev:data-service` through the dev registry both `cf dev` servers share by default. Without data-service running, the binding answers `Worker "…" not found`
</important>

<important if="you are writing or moving tests in user-application">
## Two test projects

| File suffix | Config | Runtime | Use for |
|---|---|---|---|
| `*.test.ts` | `vitest.config.ts` | Node | Pure server-side logic. `cloudflare:workers` is aliased to the stub in `src/test/cloudflare-workers.ts`. |
| `*.workers.test.ts` | `vitest.workers.config.mts` | workerd | Anything whose behaviour **is** the runtime's: service bindings, isolate-local module state, platform globals. Nothing is stubbed. |

Both run under root `pnpm run test`. Bindings for the workerd project are declared
inline in `vitest.workers.config.mts`, not read from `cloudflare.config.ts` — its
`entrypoint` is the Start server entry, which only builds through the Vite plugin.

If a behaviour can be stated correctly in Node, keep it in the Node project; it is
an order of magnitude faster to run.

A Node-project test that renders a component or a page and drives it (typing,
clicking, submitting) puts `// @vitest-environment happy-dom` on its first line
and uses Testing Library; `src/test/form-page.ts` opens a route under a router
and reads an input's messages as a screen reader does.
</important>

## Don't

- Import `env` from 'cloudflare:workers' in client code (server only)
- Put DB queries here - add to `@repo/data-ops/{domain}`
- Skip `enabled: !!id` on detail queries (prevents empty ID fetches)
- Use useState for URL-driven state - use `validateSearch` + `useNavigate`
