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

- Don't write a new error class: throw one of the two in `@repo/data-ops/errors` (`packages/data-ops/src/errors.ts`). user-application adds `ApiError` for a failed data-service response, built only by `toApiError`; test helpers may keep their own. The `no-error-subclass` Biome plugin fails a class or class expression that extends `Error`, a built-in subclass, `AppError`, `InvariantError`, `ApiError` or `HTTPException`, also reached through `globalThis`, `self` or `window` (`extends globalThis.Error`), in `apps/*/src`, `packages/*/src` and `packages/*/config`, except the two errors modules (`packages/data-ops/src/errors.ts`, `apps/user-application/src/core/errors.ts`); tests, the test helpers in `apps/*/src/test/` and `scripts/` are exempt
  - `AppError(message, code, status, field?)`: an expected failure, one a caller can cause or act on. Its message, code and field reach the client. Its status is an integer from 400 to 599; any other makes it a wiring mistake, logged and answered as a generic 500
  - `InvariantError(message)`: the code or its wiring is wrong (not initialised, missing config, a broken contract). It is not an `AppError`, so data-service and the server functions log it and answer a generic 500
- Never throw `Error` or a built-in subclass (`TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`, `AggregateError`), with `new` or without, whatever its arguments, also reached through `globalThis`, `self` or `window` (`throw new globalThis.Error(…)`): throw `AppError` or `InvariantError`. The `no-raw-throw` Biome plugin enforces this in `apps/*/src`, `packages/*/src` and `packages/*/config`; tests, the test helpers in `apps/*/src/test/` and `scripts/` are exempt
- Use `await`, never a `.then()` chain. The `no-then-chains` Biome plugin enforces this everywhere
- Never `// @ts-ignore`. Biome's `noTsIgnore` fails lint on it, except in a JSX comment (`{/* @ts-ignore */}`), which it does not see; `scripts/no-ts-ignore.test.ts` fails on the text `@ts-ignore` anywhere in a tracked `.ts` or `.tsx` file under `apps/*/src/` or `packages/`. Use `// @ts-expect-error` with a reason when a suppression is unavoidable.
- Use `Result<T>` pattern for recoverable errors
- Let unexpected errors propagate for logging; never log one yourself (`console.error(err)`): the boundary logs it once, redacted (`error-handling.md`). Biome's `noConsole` is an error in app source; only the deliberate log lines carry a `biome-ignore`: the logging module, `packages/data-ops/src/errors.ts` (the record, `logHealthCheckFailure`, Better Auth's lines), and the seed's `seed_failed` line in `packages/data-ops/src/database/seed/seed.ts`. The plugins match syntax, not types: an alias of `Error` (`const E = Error`) or a base reached another way (`extends errors.Base`) passes them, and review owns those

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

- Configure a Worker in `cloudflare.config.ts` and run it with the `cf` CLI; never add a Wrangler configuration file (`cloudflare-deployment.md`)

# Universal Programming Rules

## Bug Fix Workflow

When a bug is reported:
1. Write a failing test that reproduces the bug — do not touch implementation yet
2. Show the failing test and propose a fix — wait for approval
3. Implement the fix — the test should now pass
4. Run full test suite to confirm no regressions
