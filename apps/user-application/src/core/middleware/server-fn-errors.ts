import { env } from "cloudflare:workers";
import {
	AppError,
	isAnswerableAppError,
	logUnhandledError,
	validationError,
} from "@repo/data-ops/errors";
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
 * Each request's id, keyed by the request itself: an entry lives only as long
 * as its request, and no two requests share one. Every boundary a request
 * passes through, when a server function calls another, reads the same id, so
 * the one in the log record is the one on the error the browser gets.
 */
const requestIds = new WeakMap<Request, string>();

/**
 * `request`'s `cf-ray`, else a UUID drawn once for it. The one source of a
 * request's id in this app: the server-function boundary and the
 * `/api/auth/$` route both read it.
 */
export function requestIdOf(request: Request): string {
	const known = requestIds.get(request);
	if (known !== undefined) return known;
	const id = request.headers.get("cf-ray") ?? crypto.randomUUID();
	requestIds.set(request, id);
	return id;
}

/**
 * What the browser gets for `error`. An `ApiError` (data-service already logged
 * it, under the id it carries), a `redirect()` and a `notFound()` pass
 * unchanged. An `AppError` with a status from 400 to 599 (a validator's
 * `parseInput` failure among them) passes with the request's id set. Anything
 * else, a `ZodError` included, is logged once and replaced by a generic 500
 * under the same id, because its message can carry SQL and its parameters; so
 * is an `AppError` with any other status, a wiring mistake.
 */
function toClientError(error: unknown, name: string | undefined): unknown {
	if (error instanceof ApiError) return error;
	if (isRedirect(error) || isNotFound(error)) return error;

	const request = getRequest();
	const requestId = requestIdOf(request);
	if (isAnswerableAppError(error)) {
		error.requestId = requestId;
		return error;
	}
	logUnhandledError({
		error,
		requestId,
		method: request.method,
		route: `serverFn:${name || "unknown"}`,
		env,
	});
	const internal = new AppError("Internal server error", "INTERNAL", 500);
	internal.requestId = requestId;
	return internal;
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
