import { env } from "cloudflare:workers";
import { AppError, logUnhandledError, validationError } from "@repo/data-ops/errors";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { ZodError } from "zod";
import { ApiError } from "@/core/errors";

/**
 * What the browser gets for `error`. An `AppError`, an `ApiError` (data-service
 * already logged it), a `redirect()` and a `notFound()` pass unchanged; a
 * `ZodError` (a validator's) becomes `VALIDATION`; anything else is logged once
 * and replaced by a generic 500, because its message can carry SQL and its
 * parameters.
 */
function toClientError(error: unknown, name: string | undefined): unknown {
	if (error instanceof AppError || error instanceof ApiError) return error;
	if (isRedirect(error) || isNotFound(error)) return error;
	// Zod's `instanceof` reads the error's traits, so it holds across installed copies.
	if (error instanceof ZodError) return validationError(error);

	const request = getRequest();
	logUnhandledError({
		error,
		requestId: request.headers.get("cf-ray") ?? crypto.randomUUID(),
		method: request.method,
		route: `serverFn:${name || "unknown"}`,
		env,
	});
	return new AppError("Internal server error", "INTERNAL", 500);
}

/**
 * The one error boundary of every server function. Registered first in
 * `functionMiddleware`, so its `next()` runs the auth middleware, the
 * function's validator and its handler, and whatever any of them throws
 * passes through here.
 */
export const serverFnErrors = createMiddleware({ type: "function" }).server(
	async ({ next, serverFnMeta }) => {
		try {
			return await next();
		} catch (error) {
			throw toClientError(error, serverFnMeta?.name);
		}
	},
);
