---
paths:
  - "packages/data-ops/**/*.ts"
---

# Neon Database Rules

## Connection

- `src/database/setup.ts`: `initDatabase({ host, username, password })` builds the connection string and caches one `drizzle-orm/neon-http` client per isolate; `getDb()` returns it and throws `InvariantError("Database not initialized")` from `src/errors.ts` if init never ran
- Call `initDatabase()` once in each Worker entry (the data-service constructor, user-application `server.ts`) and `getDb()` everywhere else. Queries never take `db` as a parameter
- The Neon HTTP driver needs no pool and no Hyperdrive. Moving to another Postgres provider: see the data-ops `AGENTS.md`

## Environment Variables

```bash
DATABASE_HOST="ep-xxx.region.aws.neon.tech/neondb?sslmode=require"
DATABASE_USERNAME="neondb_owner"
DATABASE_PASSWORD="npg_xxx"
```

- HOST includes DB name, SSL params, and pooler config
- Separate values per environment (dev/staging/production)
- Local values live in `.env*` files (user-application) and `.*.vars` files (data-service); each app's `sync-secrets.sh` pushes them to Cloudflare. Never put them in `wrangler.jsonc`

## Serverless Constraints

- No interactive transactions: `db.transaction()` throws in the neon-http driver. For several writes that must succeed together, use `db.batch([...])`
- Use `Promise.all()` for independent queries
- Use `.returning()` on insert/update/delete to avoid a second round trip
