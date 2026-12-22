---
paths:
  - "apps/*/cloudflare.config.ts"
  - "apps/*/package.json"
  - "apps/*/.dev.vars*.example"
  - "scripts/secret-files.ts"
  - "scripts/require-mode.ts"
---

# Cloudflare Deployment Rules

## Configuration

- Each Worker is configured by its `cloudflare.config.ts` and built, run and deployed with the `cf` CLI. No Wrangler configuration file and no `wrangler` dependency: `cf` ignores one, and `scripts/cloudflare-config.test.ts` fails on either
- A config has no environment blocks. Its function returns one complete Worker per mode, and `--mode` picks it: `development` (`cf dev`), `test` (Vitest, data-service only), `staging`, `production`. `ENVIRONMENT_BY_MODE` maps a mode to its environment (`dev`, `staging`, `production`), which names the Worker (`<projectName>-ds-<environment>`, `<projectName>-ua-<environment>`) and is its `CLOUDFLARE_ENV`. `projectName` is the constant at the top of each config: `pnpm run init-project` sets it, and `SERVICE_NAME`, the health responses' `service`, is built from it. Never write the project's name anywhere else in a config
- A build or deploy without `--mode` runs in Vite's default mode, which is `production` too, and the config cannot tell the two apart. `requireMode` (`scripts/require-mode.ts`), a plugin in each app's Vite config, reads the command line and stops a production build unless `--mode production` was typed, so a forgotten flag fails instead of deploying to production. Never loosen it, and never give the config a fallback Worker. Every `cf deploy`, `cf build` and `vite build` in a `package.json` script passes `--mode`; the same test checks both
- Under `pnpm dev:portless`, `portlessWorker` (`scripts/portless.ts`) changes the `development` Worker only: `BETTER_AUTH_BASE_URL` and `BETTER_AUTH_COOKIE_DOMAIN` become `bindings.text()` holding the local URL and domain, and in a git worktree both Worker names and the `DATA_SERVICE` binding end in the branch's label, because the local dev registry holds one Worker per name. No other mode reads a portless variable
- A command that is not a build (`cf workers secrets update`) evaluates the config without a mode and gets an empty one. Keep that branch: a throw there stops every such command

## Hostname Separation

- Each Worker MUST have its own subdomain. Never put two Workers on the same hostname
- Frontend: `staging.example.com` / `example.com`
- API: `api-staging.example.com` / `api.example.com`

## Custom Domains

- Each environment's hostnames are the `domains` array of its `ENVIRONMENTS` entry in `cloudflare.config.ts`; `pnpm run init-project` fills them in from the domain you give it. A custom domain creates its DNS record and certificate

```ts
production: {
	domains: ["api.example.com"],
	rateLimitNamespaces: { mutations: "1003", reads: "1013" },
},
```

## HTTP→HTTPS Enforcement

- NEVER use Cloudflare "Redirect from HTTP to HTTPS" redirect rule template — it intercepts requests before Workers and causes 301 self-redirect loops on Worker custom domains
- USE "Always Use HTTPS" toggle in SSL/TLS → Edge Certificates instead — operates at TLS layer, doesn't conflict with Workers

## SSL/TLS Mode

- Zone SSL/TLS encryption mode MUST be **Full** or **Full (strict)**, never Flexible
- Flexible + any HTTPS redirect = infinite redirect loop

## Vite Plugin (`@cloudflare/vite-plugin`)

- Both Workers build with the plugin, which reads `cloudflare.config.ts` in the mode Vite runs in. `vite build --mode staging` builds the staging Worker and, in user-application, loads `.env.staging` for the browser bundle; `--mode production` loads `.env.production`
- The mode's Worker (name, domains, bindings) is written into the build output, `.cloudflare/output`. `cf deploy --prebuilt --mode <mode>` deploys that output and refuses one built in another mode
- `CLOUDFLARE_ENV` is a `bindings.text()` the config declares for every mode. A `CLOUDFLARE_ENV=` line in an env file selects nothing

## Deploy Script Pattern

```jsonc
// data-service: cf builds with Vite and deploys
"deploy:staging": "cf deploy --mode staging",
"deploy:production": "cf deploy --mode production"

// user-application: cf 1.2 does not pass --mode to a TanStack Start build, so Vite builds and cf deploys the output
"build:staging": "vite build --mode staging",
"deploy:staging": "pnpm run build:staging && cf deploy --prebuilt --mode staging"
```

## Secrets

- Declare every secret in `SECRETS` in the app's `cloudflare.config.ts`, add its name to that app's three `.dev.vars*.example` files, and classify it in `scripts/log-redaction.test.ts`; `scripts/secret-files.test.ts` checks the examples. Never put one in `bindings.text()`: that is committed, and readable in the dashboard
- One file per mode in each app: `.dev.vars` (`cf dev`), `.dev.vars.staging`, `.dev.vars.production`. They are never merged, so each lists every secret. One named in `OPTIONAL_SECRETS` keeps its line and may be empty
- The examples hold no value: a placeholder would pass the check and be deployed
- Never read a real `.dev.vars*` file. `pnpm run dev` and every build name what is missing, empty or undeclared in it, never a value: `localSecrets` from `scripts/secret-files.ts`, a plugin in each app's Vite config
- user-application's `.env`, `.env.staging` and `.env.production` hold only what Vite builds into the browser bundle (`VITE_DATA_SERVICE_URL`), never a secret
- First deploy of a Worker: `pnpm run deploy:<staging|production>:<app> --secrets-file .dev.vars.<mode>`. `cf` uploads an empty value as an empty string and any other key as one more secret, so build first and stop if the build names one. A later deploy without the flag keeps the secrets already set, and stops when a declared one was never set
- Set a new secret on every deployed Worker before deploying the code that declares it: `pnpm --filter <app> exec cf workers secrets update <NAME> --worker <worker> --type secret_text`, the value typed at the prompt, never as `--text`
- Vitest's mode, `test` (data-service), declares no secret, so a test never reads a real `.dev.vars` value
- There is no script that pushes secrets, and none is added: the two commands above are the whole flow

## Debugging "Too Many Redirects"

1. `curl -sI https://domain/path` — check if response is 301 to same URL
2. If `server: cloudflare` with no app headers → request never reached Worker
3. Check: Redirect Rules > Page Rules > SSL mode > Worker binding
4. Disable redirect rules first — most common culprit with Workers
