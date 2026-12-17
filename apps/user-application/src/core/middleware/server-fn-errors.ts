import { env } from "cloudflare:workers";
import { AppError, logUnhandledError, validationError } from "@repo/data-ops/errors";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { z } from "zod";
import { ApiError } from "@/core/errors";

/**
 * `schema`'s parse of `data`, for a server function's `.validator()` only: a
 * failure is the caller's mistake, thrown as `validationError` (`VALIDATION`
 * 400, the first issue's message and path). A validator that calls
 * `schema.parse` itself, or a handler that parses its own data, throws a raw
 * `ZodError`, which `serverFnErrors` logs and answers as a 500.
 */
export function parseInput<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
	const result = schema.safeParse(data);
	if (!result.success) throw validationError(result.error);
	return result.data;
}

/**
 * What the browser gets for `error`. An `AppError` (a validator's
 * `parseInput` failure among them), an `ApiError` (data-service already logged
 * it), a `redirect()` and a `notFound()` pass unchanged; anything else, a
 * `ZodError` included, is logged once and replaced by a generic 500, because
 * its message can carry SQL and its parameters.
 */
function toClientError(error: unknown, name: string | undefined): unknown {
	if (error instanceof AppError || error instanceof ApiError) return error;
	if (isRedirect(error) || isNotFound(error)) return error;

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
