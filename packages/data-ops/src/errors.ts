/**
 * The cross-template error contract (#72), shared by data-service and
 * user-application. The browser imports this module too, so it imports
 * nothing but zod.
 */

import { z } from "zod";

/**
 * The error body data-service's `onErrorHandler` writes: every thrown error and
 * every unmatched route. `GET /health/ready`'s 503 is a readiness report, not
 * this shape.
 * `code` is a string rather than `ErrorCode`: a prepared `HTTPException` body
 * may carry its own. Other fields (a 429's `retryAfter`) pass through unread.
 */
export const ErrorResponseSchema = z.object({
	error: z.string(),
	code: z.string(),
	field: z.string().optional(),
	requestId: z.string(),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

/** The contract's core codes, plus this template's domain code `NOT_APPROVED`. */
const ERROR_CODES = [
	"VALIDATION",
	"BAD_REQUEST",
	"UNAUTHORIZED",
	"FORBIDDEN",
	"NOT_FOUND",
	"CONFLICT",
	"RATE_LIMITED",
	"INTERNAL",
	"NOT_APPROVED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** Whether `value` is one of this template's codes, so a client can trust a code it read. */
export function isErrorCode(value: unknown): value is ErrorCode {
	return ERROR_CODES.some((code) => code === value);
}

const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
	400: "VALIDATION",
	401: "UNAUTHORIZED",
	403: "FORBIDDEN",
	404: "NOT_FOUND",
	409: "CONFLICT",
	429: "RATE_LIMITED",
};

/**
 * The code for an error that arrives with only a status. Any other 4xx is
 * `BAD_REQUEST`; anything that is not a client error is `INTERNAL`.
 */
export function codeForStatus(status: number): ErrorCode {
	if (status < 400 || status > 499) return "INTERNAL";
	return CODE_BY_STATUS[status] ?? "BAD_REQUEST";
}

/**
 * An expected failure: its message, code and field reach the client. Without a
 * field the object has no `field` key at all.
 */
export class AppError extends Error {
	declare readonly field?: string;

	constructor(
		message: string,
		public readonly code: ErrorCode,
		public readonly status: number,
		field?: string,
	) {
		super(message);
		this.name = "AppError";
		if (field !== undefined) this.field = field;
	}
}

/**
 * The code or its wiring is wrong (not initialised, missing config, broken
 * contract), never something a caller could fix. Deliberately not an
 * `AppError`: the renderer logs it and answers a generic 500.
 */
export class InvariantError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvariantError";
	}
}

/**
 * What a service returns: its data, or the `AppError` for a failure its caller
 * is expected to handle. Anything unexpected still throws.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

/**
 * The data of a successful `Result`, or its `AppError` thrown, so a handler
 * never writes error JSON itself and the error handler stays the one renderer.
 */
export function unwrap<T>(result: Result<T>): T {
	if (!result.ok) throw result.error;
	return result.data;
}

/**
 * What `validationError` reads of a Zod failure. Every `ZodError` satisfies
 * it, including the v3 one `zValidator`'s hook types its error as.
 */
interface ZodFailure {
	readonly issues: ReadonlyArray<{
		readonly message: string;
		readonly path: ReadonlyArray<PropertyKey>;
	}>;
}

/**
 * The one mapping from a Zod failure to the error body (#72, point 5): the
 * first issue's own message, and its path joined by "." as `field`, which is
 * absent when the path is empty. Never Zod's `error.message` or
 * `z.prettifyError()`: both list every issue.
 */
export function validationError(error: ZodFailure): AppError {
	const issue = error.issues[0];
	if (!issue) return new AppError("Invalid input", "VALIDATION", 400);
	const field = issue.path.map(String).join(".");
	return new AppError(issue.message, "VALIDATION", 400, field || undefined);
}

/**
 * Env values that must never reach the log: every credential either Worker
 * reads (`scripts/log-redaction.test.ts` holds both apps to this list). No
 * caller passes a request's credentials in, but an upstream driver can echo
 * the one it was handed back inside an error message, and that message is
 * logged verbatim.
 */
const SECRET_ENV_KEYS = [
	"DATABASE_PASSWORD",
	"DATABASE_USERNAME",
	"API_TOKEN",
	"BETTER_AUTH_SECRET",
	"DATA_SERVICE_API_TOKEN",
] as const;

/** Short values would match too much unrelated text to be worth substituting. */
const MIN_REDACTABLE_LENGTH = 8;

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

/**
 * Every character that belongs to a literal occurrence of a secret is redacted.
 * Occurrences are found on the original text, overlapping ones of one value
 * included. Those that share a character become one `[redacted]`; those that
 * only touch stay separate.
 */
function redact(text: string, secrets: string[]): string {
	const spans: { start: number; end: number }[] = [];
	for (const secret of secrets) {
		for (let at = text.indexOf(secret); at !== -1; at = text.indexOf(secret, at + 1)) {
			spans.push({ start: at, end: at + secret.length });
		}
	}
	spans.sort((a, b) => a.start - b.start);

	const merged: { start: number; end: number }[] = [];
	for (const span of spans) {
		const last = merged.at(-1);
		if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
		else merged.push({ ...span });
	}

	let out = "";
	let from = 0;
	for (const { start, end } of merged) {
		out += `${text.slice(from, start)}[redacted]`;
		from = end;
	}
	return out + text.slice(from);
}

/**
 * `String(value)`; the tag of an object `String()` cannot convert
 * (`Object.create(null)`); `[unprintable]` when even that throws (a revoked Proxy).
 */
function toText(value: unknown): string {
	if (typeof value === "string") return value;
	try {
		return String(value);
	} catch {
		try {
			return Object.prototype.toString.call(value);
		} catch {
			return "[unprintable]";
		}
	}
}

/** `instanceof` itself throws for a revoked Proxy or a throwing `getPrototypeOf` trap. */
function isError(value: unknown): value is Error {
	try {
		return value instanceof Error;
	} catch {
		return false;
	}
}

const UNREADABLE = Symbol("unreadable");

/** A field of a thrown `Error`, which may be a getter that throws. */
function readField(error: Error, key: "name" | "message" | "stack"): unknown {
	try {
		return error[key];
	} catch {
		return UNREADABLE;
	}
}

/**
 * Never throws, whatever was thrown: a field that is not a string is logged as
 * `String(value)`, one that cannot be read as `[unreadable]`, and a `stack`
 * that is not a string is left out.
 */
function describeError(
	error: unknown,
	secrets: string[],
): { name: string; message: string; stack?: string } {
	if (!isError(error)) return { name: "NonError", message: redact(toText(error), secrets) };

	const field = (key: "name" | "message"): string => {
		const value = readField(error, key);
		return redact(value === UNREADABLE ? "[unreadable]" : toText(value), secrets);
	};
	const stack = readField(error, "stack");
	return {
		name: field("name"),
		message: field("message"),
		...(typeof stack === "string" && stack ? { stack: redact(stack, secrets) } : {}),
	};
}

/**
 * The one log record of an unexpected error (#72, point 6), written as a JSON
 * string. It carries the correlation id, the matched route pattern and the
 * stack, never the URL, headers, cookies or body, so nothing the caller sent
 * can be read back out of the log. `error` is `unknown` because a server
 * function can throw anything.
 */
export function logUnhandledError({
	error,
	requestId,
	method,
	route,
	env,
}: {
	error: unknown;
	requestId: string;
	method: string;
	route: string;
	env: unknown;
}): void {
	const record = {
		message: "unhandled_error",
		requestId,
		method,
		route,
		error: describeError(error, secretValues(env)),
	};
	// biome-ignore lint/suspicious/noConsole: this function is the log pipeline
	console.error(JSON.stringify(record));
}

/** Postgres `23505`. Drizzle keeps it in `error.cause.code`; `error.message` holds only the SQL. */
export function isUniqueViolation(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const cause = error.cause;
	if (cause instanceof Error) {
		const pgCode = (cause as Error & { code?: string }).code;
		if (pgCode === "23505") return true;
	}
	return false;
}
