import { describe, expectTypeOf, it } from "vitest";

/**
 * `Env` is not written anywhere: `cf workers types` generates a declaration
 * that infers it from the type of `cloudflare.config.ts`. If that inference
 * stops resolving, `Env` still exists everywhere and every binding on it
 * quietly becomes `any`.
 */
describe("Env, inferred from cloudflare.config.ts", () => {
	it("resolves Env as a real type, not any", () => {
		expectTypeOf<Env>().not.toBeAny();
	});

	it("carries the config's bindings", () => {
		expectTypeOf<Env["CLOUDFLARE_ENV"]>().toEqualTypeOf<"dev" | "staging" | "production">();
		expectTypeOf<Env["DATABASE_HOST"]>().toEqualTypeOf<string>();
		expectTypeOf<Env["RATE_LIMITER_MUTATIONS"]>().toEqualTypeOf<RateLimit>();
	});
});
