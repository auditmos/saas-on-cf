# Universal TypeScript Rules

## Type Safety

- Never use `any`—create explicit interfaces/types
- Prefer `unknown` over `any`, narrow with type guards
- Use `satisfies` for type-safe object literals with inference
- Use `as const` for readonly literal types
- Prefer discriminated unions over boolean flags

```ts
// Good: discriminated union (for errors, import `Result<T>` from `@repo/data-ops/errors`; don't redeclare it)
type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

// Bad: boolean flag
type Result<T> = { success: boolean; data?: T; error?: Error }
```

## Error Handling

- Don't write a new error class: throw one of the two in `@repo/data-ops/errors` (`packages/data-ops/src/errors.ts`). user-application adds `ApiError` for a failed data-service response, built only by `toApiError`; test helpers may keep their own. No lint rule catches a new `extends Error`; review does
  - `AppError(message, code, status, field?)`: an expected failure, one a caller can cause or act on. Its message, code and field reach the client
  - `InvariantError(message)`: the code or its wiring is wrong (not initialised, missing config, a broken contract). It is not an `AppError`, so data-service and the server functions log it and answer a generic 500
- Never `throw new Error(string)`—use typed errors. The `no-raw-throw` Biome plugin enforces this in `apps/*/src`, `packages/*/src` and `packages/*/config`; tests and `scripts/` are exempt
- Use `await`, never a `.then()` chain. The `no-then-chains` Biome plugin enforces this everywhere
- Never `// @ts-ignore`. Biome's `noTsIgnore` fails lint on it; use `// @ts-expect-error` with a reason when a suppression is unavoidable.
- Use `Result<T>` pattern for recoverable errors
- Let unexpected errors propagate for logging; never log one yourself (`console.error(err)`): the boundary logs it once, redacted (`error-handling.md`)

```ts
import { AppError, InvariantError } from '@repo/data-ops/errors'

// Expected: the caller sees the message, the code and the field
return { ok: false, error: new AppError('Email already exists', 'CONFLICT', 409, 'email') }

// Wiring mistake: logged, answered as a generic 500
if (!db) throw new InvariantError('Database not initialized')
```

## Naming

- Interfaces: `PascalCase` (no `I` prefix)
- Types: `PascalCase`
- Functions/variables: `camelCase`
- Constants: `UPPER_SNAKE_CASE` for true constants
- Files: `kebab-case.ts`
- Explicit return types on public APIs

## Array Access

- Always guard `array[i]` access — it returns `T | undefined`
- Use `for...of` when index isn't needed
- When index IS needed, add a guard:

```ts
// Bad
for (let i = 0; i < items.length; i++) {
  doSomething(items[i].name) // possibly undefined
}

// Good
for (const item of items) {
  doSomething(item.name)
}

// Good (when index needed)
for (let i = 0; i < items.length; i++) {
  const item = items[i]
  if (!item) continue
  doSomething(item.name)
}
```

# Universal Cloudflare Rules

- Use `wrangler.jsonc` instead of `wrangler.toml` for configuration

# Universal Programming Rules

## Bug Fix Workflow

When a bug is reported:
1. Write a failing test that reproduces the bug — do not touch implementation yet
2. Show the failing test and propose a fix — wait for approval
3. Implement the fix — the test should now pass
4. Run full test suite to confirm no regressions
