---
paths:
  - "apps/data-service/**/*.ts"
---

# Cloudflare Workers Rules

## Worker Entry

- Use ES module syntax with default export
- Extend `WorkerEntrypoint` for typed bindings
- Initialize resources (DB, auth) once in the constructor; `fetch` only hands the request to the Hono app

```ts
import { WorkerEntrypoint } from 'cloudflare:workers'

export default class DataService extends WorkerEntrypoint<Env> {
  constructor(ctx: ExecutionContext, env: Env) {
    super(ctx, env)
    initDatabase({
      host: env.DATABASE_HOST,
      username: env.DATABASE_USERNAME,
      password: env.DATABASE_PASSWORD,
    })
  }
  fetch(request: Request) {
    return App.fetch(request, this.env, this.ctx)
  }
}
```

## Env Bindings

- `Env` is inferred from `cloudflare.config.ts`: `pnpm cf-typegen` (`cf workers types`) writes `.cloudflare/types`, gitignored, and `pnpm run types` runs it first. Never edit that folder; add a binding to the config
- Access via `this.env` or `c.env` (Hono)
- `cloudflare.config.ts` declares `CLOUDFLARE_ENV` for every mode, equal to the mode's environment (`dev`, `staging`, `production`); `scripts/cloudflare-config.test.ts` checks it

## Secrets Management

- Never hardcode secrets
- One gitignored file per mode: `.dev.vars` (local), `.dev.vars.staging`, `.dev.vars.production`. A Worker's first deploy uploads its file with `--secrets-file`; after that a secret is changed by name (`cloudflare-deployment.md`)
- Declare each in `SECRETS` in `cloudflare.config.ts`: `cf dev` drops a key the config does not declare
- Access same as env vars: `env.SECRET_NAME`

## Request Handling

- Module-level state lives as long as the isolate, and one isolate serves many requests. Use it only for per-isolate caches such as the `initDatabase()` and `setAuth()` singletons, never for per-request or per-user data
- Use `ctx.waitUntil()` for work that continues after the response
- CPU time per request: 10 ms on Workers Free; 30 s by default on Paid, raisable to 5 min with `limits.cpu_ms`. Time spent waiting on I/O does not count

## Testing

- Tests run in workerd through `@cloudflare/vitest-plugin` (`vitest.config.mts`)
- Exercise routes over HTTP with `App.fetch(request, env)`, not by calling handlers directly
