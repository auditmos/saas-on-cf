---
paths:
  - "apps/user-application/**/*.{ts,tsx}"
---

# Vite & Cloudflare Vite Plugin Rules

## JSON Response Parsing (Critical)

Never use shared Zod schemas with `z.date()` to parse JSON from data-service — JSON serializes dates as ISO strings. Use `z.coerce.date()`, `z.iso.datetime()`, or minimal pick schemas.

## Env Vars

Two kinds of file, never mixed:

| File | Holds | Read by |
|---|---|---|
| `.dev.vars`, `.dev.vars.staging`, `.dev.vars.production` | the Worker's secrets, one file per mode | `cf dev`; a first deploy's `--secrets-file` |
| `.env`, `.env.staging`, `.env.production` | `VITE_` variables, built into the browser bundle | Vite, as `.env.<mode>` |

**Modes:** `vite build --mode staging` builds the staging Worker and reads `.env.staging`; `--mode production` builds production's and reads `.env.production`. A plain `vite build` would run in mode `production` too, so `requireMode` (`scripts/require-mode.ts`), a plugin in `vite.config.ts`, refuses a production build whose command line does not name the mode. The Worker's runtime `env.CLOUDFLARE_ENV` is declared in `cloudflare.config.ts` for every mode; a `CLOUDFLARE_ENV=` line in any of these files selects nothing.

### Server-side (Worker `env`)

A secret is on the Worker `env` object from `cloudflare:workers` when `cloudflare.config.ts` declares it in `SECRETS`; a key of `.dev.vars` the config does not declare is dropped. While a `.dev.vars` file exists, the plugin takes no binding from `.env`.

```ts
import { env } from 'cloudflare:workers'
env.DATA_SERVICE_API_TOKEN       // server-only bearer for the service binding
```

### Client-side (browser)

Only `VITE_`-prefixed vars are exposed to client code via `import.meta.env.VITE_*`. They are public: never give a secret that prefix, and never declare one in `SECRETS`.

### Verify names before use

`Env` is inferred from `cloudflare.config.ts`: check the names there. `pnpm cf-typegen` writes the types to `.cloudflare/types` (gitignored), and `pnpm run types` runs it first. A var the config does not declare is not on `env`. `scripts/secret-files.test.ts` fails when a `.dev.vars*.example` and the config disagree, or when `.env.example` and the `VITE_` variables the source reads do.

## Cloudflare Vite Plugin Config

```ts
import { cloudflare } from '@cloudflare/vite-plugin'

cloudflare({
  viteEnvironment: { name: 'ssr' }, // required for TanStack Start
})
```

- The plugin reads `cloudflare.config.ts` automatically, in the mode Vite runs in — no path config needed
- Service bindings, rate limits, KV, R2, etc. are the config's `bindings.*()` entries

## Service Bindings

`DATA_SERVICE` is a Worker service binding (Fetcher type), not a URL.

```ts
// Worker-to-Worker RPC — hostname is synthetic, only path matters
env.DATA_SERVICE.fetch(
  new Request(`https://data-service${path}`, init)
)
```

## Secrets

- Never put a secret's value in `cloudflare.config.ts` — declare it with `bindings.secret()` and keep the value in the mode's `.dev.vars*` file (gitignored)
- Deployed Workers: the first deploy uploads the mode's file with `--secrets-file`; after that a secret is changed by name. `pnpm run dev` and every build name what a file is missing (`cloudflare-deployment.md`)
