import {
	AppError,
	codeForStatus,
	type ErrorResponse,
	logUnhandledError,
} from "@repo/data-ops/errors";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * What every thrown error reaches the caller as. It extends the body the
 * frontend parses, so renaming a field there fails the type-check here;
 * `requestId` joins the body to the log record.
 */
interface ErrorBody extends ErrorResponse {
	[field: string]: unknown;
	code: string;
	requestId: string;
}

/** The `error` text of an `HTTPException` built with only a status. Its code comes from `codeForStatus`. */
const STATUS_TEXT: Record<number, string> = {
	400: "Bad Request",
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	409: "Conflict",
	429: "Too Many Requests",
};

const INTERNAL_SERVER_ERROR = "Internal server error";

function statusText(status: number): string {
	return STATUS_TEXT[status] ?? (status >= 500 ? INTERNAL_SERVER_ERROR : "Error");
}

function toContentfulStatusCode(code: number): ContentfulStatusCode {
	if (code >= 400 && code <= 599) return code as ContentfulStatusCode;
	return 500;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The JSON object an `HTTPException` was built from (`{ res }`), or nothing. */
async function sentFields(err: HTTPException): Promise<Record<string, unknown>> {
	if (!err.res) return {};
	try {
		const parsed: unknown = await err.res.clone().json();
		return isRecord(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/** Not taken from a prepared response: the body's type and length, and the request's own id. */
const UNKEPT_HEADERS = new Set(["content-type", "content-length", "x-request-id"]);

/** An exception built from a response keeps that response's headers, e.g. `Retry-After`. */
function keepSentHeaders(c: Context, err: HTTPException): void {
	if (!err.res) return;
	for (const [name, value] of err.res.headers) {
		if (UNKEPT_HEADERS.has(name)) continue;
		c.header(name, value);
	}
}

async function httpExceptionBody(
	err: HTTPException,
	status: number,
	requestId: string,
): Promise<ErrorBody> {
	const sent = await sentFields(err);
	return {
		...sent,
		error: typeof sent.error === "string" ? sent.error : err.message || statusText(status),
		code: typeof sent.code === "string" ? sent.code : codeForStatus(status),
		requestId,
	};
}

function appErrorBody(err: AppError, requestId: string): ErrorBody {
	return {
		error: err.message,
		code: err.code,
		...(err.field === undefined ? {} : { field: err.field }),
		requestId,
	};
}

/**
 * A 5xx is the only thing worth waking someone for: every 4xx here is a
 * deliberate answer the API chose to give, and so is every `AppError`, which
 * never reaches this. `route` is the matched pattern (`/clients/:id`), never
 * the URL, so nothing the caller sent reaches the log. Index `-1` is the
 * endpoint's pattern even when a `*` middleware threw; the current handler's
 * would be `/*`.
 */
function logServerError(c: Context, err: Error, status: number, requestId: string): void {
	if (status < 500) return;
	logUnhandledError({
		error: err,
		requestId,
		method: c.req.method,
		route: routePath(c, -1),
		env: c.env,
	});
}

/**
 * Writes the body of every thrown error. A service's expected failure arrives
 * as the `AppError` that `unwrap` threw; middleware throws an `AppError` or an
 * `HTTPException`; anything else is unexpected. Hono hands `onError` only `Error` instances;
 * anything else thrown propagates past it.
 */
export async function onErrorHandler(err: Error, c: Context) {
	// `requestId()` runs first in app.ts and has already set the X-Request-Id header.
	const requestId = c.get("requestId") || "unknown";

	// A failure the code chose to answer with: never logged, whatever its status.
	if (err instanceof AppError) {
		return c.json(appErrorBody(err, requestId), toContentfulStatusCode(err.status));
	}

	if (err instanceof HTTPException) {
		const status = toContentfulStatusCode(err.status);
		logServerError(c, err, status, requestId);
		keepSentHeaders(c, err);
		return c.json(await httpExceptionBody(err, status, requestId), status);
	}

	// The message stays in the log: a driver error carries SQL and its parameters.
	logServerError(c, err, 500, requestId);
	return c.json(
		{ error: INTERNAL_SERVER_ERROR, code: codeForStatus(500), requestId } satisfies ErrorBody,
		500,
	);
}
