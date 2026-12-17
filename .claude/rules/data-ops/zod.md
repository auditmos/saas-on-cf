---
paths:
  - "packages/data-ops/**/*.ts"
---

# Zod v4 Rules

## Schema Definition

- Define schemas in `{domain}/schema.ts`
- Derive types with `z.infer<typeof Schema>`
- Use descriptive schema names ending in `Schema`
- String formats are top-level in v4: `z.uuid()`, `z.email()`, `z.url()`, `z.iso.datetime()`. The `z.string().uuid()` / `.email()` / `.datetime()` forms are deprecated

```ts
export const UserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string().min(1).max(100),
})

export type User = z.infer<typeof UserSchema>
```

## Validation Patterns

- Caller input fails as `validationError(result.error)` from `src/errors.ts`, the one mapping to the error body: `AppError(<first issue's message>, "VALIDATION", 400, <its path joined by ".">)`, no `field` for an empty path. Never put `z.flattenError()`, `z.prettifyError()` or Zod's `error.message` in a failure: they list every issue. data-service reaches it through `validate`, server functions through `parseInput` (`error-handling.md`)
- Data the server already holds (a stored row, a data-service body) is checked with `.parse()`: a failure there is a server error, the logged `INTERNAL` 500, never `VALIDATION`
- `z.flattenError(error)` replaces the deprecated `error.flatten()`, for anything other than the error body

```ts
const result = UserSchema.safeParse(input)
if (!result.success) return { ok: false, error: validationError(result.error) } // Result<T>
return { ok: true, data: result.data }
```

## Schema Composition

- Use `.extend()` to add fields
- Use `.pick()` / `.omit()` for partial schemas
- Combine two object schemas with `A.extend(B.shape)`; `.merge()` is deprecated
- Use `.partial()` for optional fields

```ts
const createUserSchema = UserSchema.omit({ id: true })
const updateUserSchema = UserSchema.partial().required({ id: true })
```

## Common Patterns

```ts
// Enums
const statusSchema = z.enum(['active', 'inactive', 'pending'])

// Arrays with constraints
const tagsSchema = z.array(z.string()).min(1).max(10)

// Optional with default
const limitSchema = z.number().int().positive().default(10)

// Transform
const trimmedString = z.string().transform(s => s.trim())

// Refinements
const passwordSchema = z.string()
  .min(8)
  .refine(p => /[A-Z]/.test(p), 'Must contain uppercase')
  .refine(p => /[0-9]/.test(p), 'Must contain number')
```

## When Zod vs When Interface

| Boundary | Use | Why |
|----------|-----|-----|
| External API responses | Zod schema + `z.infer` | Runtime data is untrusted — `safeParse` catches shape mismatches |
| Internal service-to-service | Zod schema + `z.infer` | System boundary — validate at entry |
| Internal module types (no I/O) | `interface` / `type` | No runtime data to validate, TS compiler is enough |
| Request input (forms, params) | Zod schema + `z.infer` | User input is untrusted |

- Derive types from schemas (`z.infer`), never duplicate as separate interfaces
- External API fields: default to `.optional().default(fallback)` unless field is essential (id, name). External APIs return unpredictable shapes — strict schemas silently break as 502s

## Serialization Boundary (TanStack Start)

Zod types that cross server→client boundary via `createServerFn` get JSON-serialized. TanStack Start maps `unknown` → `{}` internally, causing type incompatibility.

- **Never** use `z.unknown()` in schemas consumed by server functions
- Use `z.json()` for arbitrary JSON blobs (produces `JsonValue` — fully serializable)
- Use `z.iso.datetime()` or `z.coerce.date()` for dates (JSON serializes `Date` as ISO string)

```ts
// Bad — breaks createServerFn return type
rawResponse: z.unknown()

// Good — JsonValue is serialization-safe
rawResponse: z.json().nullable()
```

## Integration with Drizzle

- Write Zod schemas by hand in `{domain}/schema.ts`; don't derive them from Drizzle tables
- Domain types come from those schemas (`z.infer`); `table.ts` exports only the table
- When a column changes, update the matching schema in the same change
