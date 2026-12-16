import type { ErrorResponse } from "@repo/data-ops/client";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Env values that must never reach the log. The handler never reads a request's
 * credentials, but an upstream driver can echo the one it was handed back inside
 * an error message, and that message is passed through verbatim.
 */
const SECRET_ENV_KEYS = [
	"DATABASE_PASSWORD",
	"DATABASE_USERNAME",
	"API_TOKEN",
	"BETTER_AUTH_SECRET",
] as const;

/** Short values would match too much unrelated text to be worth substituting. */
const MIN_REDACTABLE_LENGTH = 8;

interface LoggedFailure {
	message: "unhandled_error";
	requestId: string;
	method: string;
	route: string;
	error: { name: string; message: string; stack?: string };
}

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

const STATUS_TEXT: Record<number, { error: string; code: string }> = {
	400: { error: "Bad Request", code: "BAD_REQUEST" },
	401: { error: "Unauthorized", code: "UNAUTHORIZED" },
	403: { error: "Forbidden", code: "FORBIDDEN" },
	404: { error: "Not Found", code: "NOT_FOUND" },
	409: { error: "Conflict", code: "CONFLICT" },
	429: { error: "Too Many Requests", code: "RATE_LIMITED" },
	500: { error: "Internal server error", code: "INTERNAL_ERROR" },
};

function statusText(status: number): { error: string; code: string } {
	return (
		STATUS_TEXT[status] ??
		(status >= 500
			? { error: "Internal server error", code: "INTERNAL_ERROR" }
			: { error: "Error", code: "REQUEST_ERROR" })
	);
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

/** An exception built from a response keeps that response's headers, e.g. `Retry-After`. */
function keepSentHeaders(c: Context, err: HTTPException): void {
	if (!err.res) return;
	for (const [name, value] of err.res.headers) {
		if (name === "content-type" || name === "content-length") continue;
		c.header(name, value);
	}
}

async function httpExceptionBody(
	err: HTTPException,
	status: number,
	requestId: string,
): Promise<ErrorBody> {
	const sent = await sentFields(err);
	const fallback = statusText(status);
	return {
		...sent,
		error: typeof sent.error === "string" ? sent.error : err.message || fallback.error,
		code: typeof sent.code === "string" ? sent.code : fallback.code,
		requestId,
	};
}

function secretValues(env: unknown): string[] {
	if (typeof env !== "object" || env === null) return [];
	const record = env as Record<string, unknown>;
	const found: string[] = [];
	for (const key of SECRET_ENV_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.length >= MIN_REDACTABLE_LENGTH) found.push(value);
	}
	return found;
}

function redact(text: string, secrets: string[]): string {
	let out = text;
	for (const secret of secrets) out = out.replaceAll(secret, "[redacted]");
	return out;
}

function describeError(err: Error, secrets: string[]): LoggedFailure["error"] {
	return {
		name: err.name,
		message: redact(err.message, secrets),
		...(err.stack ? { stack: redact(err.stack, secrets) } : {}),
	};
}

/**
 * A 5xx is the only thing worth waking someone for: every 4xx here is a
 * deliberate answer the API chose to give. The record carries the correlation
 * id, the matched route and the stack — never the URL, headers, cookies or body,
 * so nothing the caller sent can be read back out of the log.
 */
function logUnexpectedFailure(c: Context, err: Error, status: number, requestId: string): void {
	if (status < 500) return;

	const payload: LoggedFailure = {
		message: "unhandled_error",
		requestId,
		method: c.req.method,
		route: c.req.routePath,
		error: describeError(err, secretValues(c.env)),
	};

	// A single object argument is what Workers observability indexes as fields.
	// biome-ignore lint/suspicious/noConsole: this function is the log pipeline
	console.error(payload);
}

/**
 * The one place an error body is written. Services answer expected failures
 * through `resultToResponse`; middleware and anything unexpected throw, and
 * land here. Hono hands `onError` only `Error` instances; anything else thrown
 * propagates past it.
 */
export async function onErrorHandler(err: Error, c: Context) {
	const requestId = c.get("requestId") || "unknown";
	c.header("x-request-id", requestId);

	if (err instanceof HTTPException) {
		const status = toContentfulStatusCode(err.status);
		logUnexpectedFailure(c, err, status, requestId);
		keepSentHeaders(c, err);
		return c.json(await httpExceptionBody(err, status, requestId), status);
	}

	// The message stays in the log: a driver error carries SQL and its parameters.
	logUnexpectedFailure(c, err, 500, requestId);
	return c.json({ ...statusText(500), requestId } satisfies ErrorBody, 500);
}
