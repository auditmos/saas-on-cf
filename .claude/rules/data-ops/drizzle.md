---
paths:
  - "packages/data-ops/**/*.ts"
---

# Drizzle ORM Rules

## Schema Definition

- Use `pgTable()` with explicit column types
- Define tables in `{domain}/table.ts`
- Define relations in separate `drizzle/relations.ts`
- Never edit auto-generated files (e.g., `auth-schema.ts`)

```ts
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})
```

## Types

`table.ts` exports only the table. Domain types come from the Zod schemas in `{domain}/schema.ts` (`z.infer`, see `zod.md`); don't export `InferSelectModel` / `InferInsertModel` types next to the table.

## Query Patterns

- Use the SQL-like builder (`select`, `insert`, `update`, `delete`), with joins where data spans tables
- Always use `eq()`, `and()`, `or()` helpers
- `db.query.*` (relational API) is unavailable: `getDb()` creates the client without a schema, and `drizzle/relations.ts` is commented out. Enabling it means passing the schema to `drizzle()` in `database/setup.ts`

```ts
const result = await db.select().from(users)
  .leftJoin(posts, eq(posts.authorId, users.id))
  .where(eq(users.id, userId))
```

## Migrations

- Never manually edit generated migration files
- Use environment-specific configs: `drizzle-{dev,staging,production}.config.ts`
- Run `db:generate:{dev,staging,production}` then `db:migrate:{dev,staging,production}`
- Test migrations on dev/staging before production

## Queries Module

- Place queries in `{domain}/queries.ts`
- Get the connection with `getDb()` inside the query (see `neon.md`); queries do not take `db` as a parameter
- Return typed results
