import { zValidator } from "@hono/zod-validator";
import { validationError } from "@repo/data-ops/errors";
import type { ValidationTargets } from "hono";

/** What `zValidator` accepts as a schema; data-service has no direct zod dependency. */
type ZodSchema = Parameters<typeof zValidator>[1];

/**
 * `zValidator`, whose failure throws `validationError` for `onErrorHandler` to
 * answer as 400 `VALIDATION` with the request id, instead of writing Zod's
 * parse result. `c.req.valid(target)` stays typed. A JSON body that does not
 * parse never reaches the hook: Hono throws `HTTPException(400)` first.
 */
export function validate<Target extends keyof ValidationTargets, Schema extends ZodSchema>(
	target: Target,
	schema: Schema,
) {
	return zValidator(target, schema, (result) => {
		if (!result.success) throw validationError(result.error);
	});
}
