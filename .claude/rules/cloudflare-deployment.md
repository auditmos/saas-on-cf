---
paths:
  - "apps/*/wrangler.jsonc"
  - "apps/*/package.json"
---

# Cloudflare Deployment Rules

## Hostname Separation

- Each Worker MUST have its own subdomain. Never put two Workers on the same hostname via routes + custom_domain
- Frontend: `staging.example.com` (custom_domain) / `example.com` (custom_domain)
- API: `api-staging.example.com` (custom_domain) / `api.example.com` (custom_domain)

## Custom Domains vs Routes

- Prefer `custom_domain: true` over `routes` with `zone_name` — custom domains auto-create DNS records and SSL certs; routes require manual DNS setup
- Routes with `zone_name` need a pre-existing proxied DNS record or requests fail with `ERR_NAME_NOT_RESOLVED`

```jsonc
// Good: auto-creates DNS + SSL
"routes": [{ "pattern": "api.example.com", "custom_domain": true }]

// Fragile: requires manual DNS record
"routes": [{ "pattern": "api.example.com/*", "zone_name": "example.com" }]
```

## HTTP→HTTPS Enforcement

- NEVER use Cloudflare "Redirect from HTTP to HTTPS" redirect rule template — it intercepts requests before Workers and causes 301 self-redirect loops on Worker custom domains
- USE "Always Use HTTPS" toggle in SSL/TLS → Edge Certificates instead — operates at TLS layer, doesn't conflict with Workers

## SSL/TLS Mode

- Zone SSL/TLS encryption mode MUST be **Full** or **Full (strict)**, never Flexible
- Flexible + any HTTPS redirect = infinite redirect loop

## Vite Plugin Environments (`@cloudflare/vite-plugin`)

- `CLOUDFLARE_ENV` picks the `wrangler.jsonc` env block the plugin uses. `vite build --mode staging` loads `.env.staging`, whose `CLOUDFLARE_ENV=staging` selects the staging block; a plain `vite build` runs in mode `production` and loads `.env.production`
- Without `CLOUDFLARE_ENV` the build uses the top-level config, which deliberately has no `DATA_SERVICE` binding
- The selected env (worker name, routes, bindings) is baked into the build output, so `wrangler deploy --env=''` deploys it as is
- The Worker's runtime `env.CLOUDFLARE_ENV` is a different value: it comes from `vars` in each env block (`scripts/wrangler-config.test.ts`)

## Deploy Script Pattern

```jsonc
// Standard wrangler (data-service, no Vite plugin)
"deploy:staging": "wrangler deploy --env staging"

// Vite plugin (user-application) — --mode loads .env.<mode>, whose CLOUDFLARE_ENV picks the env
"build:staging": "vite build --mode staging",
"deploy:staging": "pnpm run build:staging && wrangler deploy --env=''"
```

## Debugging "Too Many Redirects"

1. `curl -sI https://domain/path` — check if response is 301 to same URL
2. If `server: cloudflare` with no app headers → request never reached Worker
3. Check: Redirect Rules > Page Rules > SSL mode > Worker binding
4. Disable redirect rules first — most common culprit with Workers
