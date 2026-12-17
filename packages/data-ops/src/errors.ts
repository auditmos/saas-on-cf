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
 * Whether an `AppError` answers with its own body: its status is an integer
 * from 400 to 599. Any other status (600, 200, 302) is a wiring mistake, which
 * both boundaries, data-service's `onErrorHandler` and user-application's
 * `serverFnErrors`, log and answer as the generic 500, like an `InvariantError`.
 */
export function isAnswerableAppError(error: unknown): error is AppError {
	if (!(error instanceof AppError)) return false;
	return Number.isInteger(error.status) && error.status >= 400 && error.status <= 599;
}

/**
 * An expected failure: its message, code and field reach the client. Without a
 * field the object has no `field` key at all. Its status is an integer from 400
 * to 599; any other makes it a logged 500 (`isAnswerableAppError`).
 */
export class AppError extends Error {
	declare readonly field?: string;
	/**
	 * The id user-application's server-function boundary (`serverFnErrors`)
	 * logs the request under, set on every `AppError` that crosses it, so a user
	 * has something to quote. No key until then. data-service ignores it: its
	 * body carries the request's own id.
	 */
	declare requestId?: string;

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
 * reads, and the database's host, as in every template
 * (`scripts/log-redaction.test.ts` holds both apps to this list). No caller
 * passes a request's credentials in, but an upstream driver can echo the one
 * it was handed back inside an error message, and that message is logged
 * verbatim.
 */
const SECRET_ENV_KEYS = [
	"DATABASE_HOST",
	"DATABASE_PASSWORD",
	"DATABASE_USERNAME",
	"API_TOKEN",
	"BETTER_AUTH_SECRET",
	"DATA_SERVICE_API_TOKEN",
] as const;

/** Short values would match too much unrelated text to be worth substituting. */
const MIN_REDACTABLE_LENGTH = 8;

/**
 * Every secret value of 8 or more characters (counted as written), each also
 * percent-encoded where that differs: the form a connection string carries it in.
 */
function secretValues(env: unknown): string[] {
	if (typeof env !== "object" || env === null) return [];
	const record = env as Record<string, unknown>;
	const found: string[] = [];
	for (const key of SECRET_ENV_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.length >= MIN_REDACTABLE_LENGTH) {
			found.push(value, ...encodedForm(value));
		}
	}
	return found;
}

/** `encodeURIComponent(value)` where it differs; none for a lone surrogate, which has no encoded form. */
function encodedForm(value: string): string[] {
	try {
		const encoded = encodeURIComponent(value);
		return encoded === value ? [] : [encoded];
	} catch {
		return [];
	}
}

interface Span {
	start: number;
	end: number;
}

/** Drizzle's message for a failed query: `Failed query: <SQL>\nparams: <values>`. */
const FAILED_QUERY = "Failed query: ";
const QUERY_PARAMS = "\nparams: ";

/**
 * Where the parameters start: just past the first `\nparams: ` that follows a
 * `Failed query: `, or past the first `\nparams: ` at all when the text is
 * known to come after one. -1 when there is none.
 */
function paramsStart(text: string, afterFailedQuery = false): number {
	const query = afterFailedQuery ? 0 : text.indexOf(FAILED_QUERY);
	if (query === -1) return -1;
	const params = text.indexOf(QUERY_PARAMS, afterFailedQuery ? 0 : query + FAILED_QUERY.length);
	return params === -1 ? -1 : params + QUERY_PARAMS.length;
}

/** A failed query's parameters in a logged text: everything after its `params: `. The SQL stays. */
function paramSpans(text: string): Span[] {
	const start = paramsStart(text);
	return start === -1 ? [] : [{ start, end: text.length }];
}

/**
 * A stack keeps its frames: each verbatim occurrence of the message loses only
 * its own parameters, and a `\nparams: ` elsewhere after a failed query loses
 * everything after it. Without the message verbatim, everything after
 * `params: ` goes, frames included, since the end of the parameters is unknown.
 */
function stackParamSpans(stack: string, message: string): Span[] {
	const inMessage = paramsStart(message);
	if (inMessage === -1 || !stack.includes(message)) return paramSpans(stack);

	const spans: Span[] = [];
	let from = 0;
	for (let at = stack.indexOf(message); at !== -1; at = stack.indexOf(message, from)) {
		const stray = paramsStart(stack.slice(from, at), from > 0);
		if (stray !== -1) return [...spans, { start: from + stray, end: stack.length }];
		spans.push({ start: at + inMessage, end: at + message.length });
		from = at + message.length;
	}
	const stray = paramsStart(stack.slice(from), true);
	return stray === -1 ? spans : [...spans, { start: from + stray, end: stack.length }];
}

/**
 * Every character that belongs to a literal occurrence of a secret is redacted,
 * and so is every character of `withheld` (a query's parameters). Occurrences
 * are found on the original text, overlapping ones of one value included.
 * Spans that share a character become one `[redacted]`; those that only touch
 * stay separate.
 */
function redact(text: string, secrets: string[], withheld: Span[] = []): string {
	const spans: Span[] = [...withheld];
	for (const secret of secrets) {
		for (let at = text.indexOf(secret); at !== -1; at = text.indexOf(secret, at + 1)) {
			spans.push({ start: at, end: at + secret.length });
		}
	}
	spans.sort((a, b) => a.start - b.start);

	const merged: Span[] = [];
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

/** A field of a thrown `Error` or its cause, which may be a getter that throws. */
function readField(error: object, key: "name" | "message" | "stack" | "cause" | "code"): unknown {
	try {
		return (error as Record<typeof key, unknown>)[key];
	} catch {
		return UNREADABLE;
	}
}

/**
 * The error's own `name`; its class's name where `name` says nothing: not a
 * non-empty string, or the inherited "Error" that a subclass such as Hono's
 * `HTTPException` leaves; "Error" when the class has no usable name either.
 */
function errorName(error: Error): string {
	const own = readField(error, "name");
	if (typeof own === "string" && own !== "" && own !== "Error") return own;
	return className(error) ?? "Error";
}

/** The name of `error`'s constructor when it is a non-empty string; nothing when reading it throws. */
function className(error: Error): string | undefined {
	try {
		const errorClass: unknown = error.constructor;
		if (typeof errorClass !== "function") return undefined;
		const name: unknown = errorClass.name;
		return typeof name === "string" && name !== "" ? name : undefined;
	} catch {
		return undefined;
	}
}

/** A logged text without its secrets and without a failed query's parameters. */
function redactLogged(text: string, secrets: string[]): string {
	return redact(text, secrets, paramSpans(text));
}

type LoggedCause = { name: string; message: string; code?: string };
type LoggedError = { name: string; message: string; stack?: string; cause?: LoggedCause };

/**
 * One level deep, no stack; `name` and `message` as the error's own, `code` only
 * a string (a Postgres SQLSTATE). A failed Drizzle query keeps the database's
 * reason here: its own message holds only the SQL. Nothing when the cause is
 * `undefined` or cannot be read.
 */
function describeCause(error: Error, secrets: string[]): LoggedCause | undefined {
	const cause = readField(error, "cause");
	if (cause === undefined || cause === UNREADABLE) return undefined;
	if (!isError(cause)) return { name: "NonError", message: redactLogged(toText(cause), secrets) };

	const message = readField(cause, "message");
	const code = readField(cause, "code");
	return {
		name: redactLogged(errorName(cause), secrets),
		message: redactLogged(message === UNREADABLE ? "[unreadable]" : toText(message), secrets),
		...(typeof code === "string" ? { code: redactLogged(code, secrets) } : {}),
	};
}

/**
 * The `error` of every error line (`unhandled_error`, `health_check_failed`,
 * the seed's `seed_failed`), redacted with `env`'s secrets. Never throws: a
 * `message` that is not a string is logged as `String(value)`, one that cannot
 * be read as `[unreadable]`; a `name` follows `errorName`; a `stack` that is
 * not a non-empty string is left out; a `cause` follows `describeCause`.
 */
export function describeLoggedError(error: unknown, env: unknown): LoggedError {
	const secrets = secretValues(env);
	if (!isError(error)) return { name: "NonError", message: redactLogged(toText(error), secrets) };

	const name = errorName(error);
	const rawMessage = readField(error, "message");
	const message = rawMessage === UNREADABLE ? "[unreadable]" : toText(rawMessage);
	const stack = readField(error, "stack");
	const cause = describeCause(error, secrets);
	return {
		name: redactLogged(name, secrets),
		message: redactLogged(message, secrets),
		...(typeof stack === "string" && stack
			? { stack: redact(stack, secrets, stackParamSpans(stack, message)) }
			: {}),
		...(cause ? { cause } : {}),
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
		error: describeLoggedError(error, env),
	};
	// biome-ignore lint/suspicious/noConsole: this function is the log pipeline
	console.error(JSON.stringify(record));
}

/**
 * The one line of a health check that caught a failure (it answers a fixed
 * status, never `error`'s message): `{ message: "health_check_failed", check,
 * error }`, `check` what failed (`database`, `dataServiceBinding`), `error` as
 * the unhandled_error record's. Never throws.
 */
export function logHealthCheckFailure({
	check,
	error,
	env,
}: {
	check: string;
	error: unknown;
	env: unknown;
}): void {
	const line = { message: "health_check_failed", check, error: describeLoggedError(error, env) };
	// biome-ignore lint/suspicious/noConsole: this function is the health check's log pipeline
	console.error(JSON.stringify(line));
}

/** `error.cause.code` when it is a string; nothing when either cannot be read. */
function causeCode(error: Error): string | undefined {
	const cause = readField(error, "cause");
	if (typeof cause !== "object" || cause === null) return undefined;
	const code = readField(cause, "code");
	return typeof code === "string" ? code : undefined;
}

/**
 * Better Auth's `logger.log` (`createBetterAuth`): one JSON line per event it
 * publishes, `{ message: "auth_log", level, text, errorName?, errorCode? }`.
 * `text` is the first line of its message, cut before `Failed query:`;
 * `errorName` names the first `Error` among the other arguments as
 * `logUnhandledError` does (`errorName`), `errorCode` is that error's
 * `cause.code` when it is a string. Every other argument is dropped: they
 * carry a failed query's parameters (a session token, an email) and whatever
 * else Better Auth passed along. Never throws.
 */
export function logAuthEvent(level: string, message: unknown, ...args: unknown[]): void {
	const firstLine = toText(message).split(/[\r\n]/, 1)[0] ?? "";
	const cut = firstLine.indexOf(FAILED_QUERY.trimEnd());
	const error = args.find(isError);
	const code = error ? causeCode(error) : undefined;
	const line = JSON.stringify({
		message: "auth_log",
		level,
		text: cut === -1 ? firstLine : firstLine.slice(0, cut),
		...(error ? { errorName: redactLogged(errorName(error), []) } : {}),
		...(code === undefined ? {} : { errorCode: redactLogged(code, []) }),
	});
	switch (level) {
		case "error":
			// biome-ignore lint/suspicious/noConsole: this function is Better Auth's log pipeline
			console.error(line);
			return;
		case "warn":
			// biome-ignore lint/suspicious/noConsole: this function is Better Auth's log pipeline
			console.warn(line);
			return;
		default:
			// biome-ignore lint/suspicious/noConsole: this function is Better Auth's log pipeline
			console.log(line);
	}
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
