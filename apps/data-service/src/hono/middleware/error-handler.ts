import {
	type AppError,
	codeForStatus,
	type ErrorResponse,
	isAnswerableAppError,
	logUnhandledError,
} from "@repo/data-ops/errors";
import type { Context, MiddlewareHandler } from "hono";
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

/**
 * The `error` text of an `HTTPException` with nothing better to show: no
 * prepared `error`, no message, no prepared text. Its code comes from `codeForStatus`.
 */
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
	return STATUS_TEXT[status] ?? (status >= 500 ? INTERNAL_SERVER_ERROR : "Request failed");
}

function toContentfulStatusCode(code: number): ContentfulStatusCode {
	if (code >= 400 && code <= 599) return code as ContentfulStatusCode;
	return 500;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** `text` parsed as JSON, or `undefined` when it is not JSON (`JSON.parse` never returns `undefined`). */
function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/**
 * The body of the response an `HTTPException` was built from (`{ res }`): the
 * fields of a JSON object, and the text of a body that is not JSON.
 */
interface PreparedBody {
	fields: Record<string, unknown>;
	text: string;
}

/** Read once, as text, then parsed. JSON that is not an object gives neither fields nor text. */
async function preparedBody(err: HTTPException): Promise<PreparedBody> {
	if (!err.res) return { fields: {}, text: "" };
	let text: string;
	try {
		text = await err.res.text();
	} catch {
		return { fields: {}, text: "" };
	}
	const parsed = parseJson(text);
	if (parsed === undefined) return { fields: {}, text };
	return { fields: isRecord(parsed) ? parsed : {}, text: "" };
}

/**
 * Prepared headers the answer never takes: the request id, which stays this
 * request's, and the headers that describe the old body, not the JSON one sent
 * instead. A closed list: any other header is taken.
 */
const IGNORED_HEADERS = new Set([
	"x-request-id",
	"content-type",
	"content-length",
	"content-encoding",
	"content-language",
	"content-location",
	"content-disposition",
	"content-range",
	"transfer-encoding",
	"etag",
	"last-modified",
]);

/** The values of `Vary` lists, each once whatever its case, in the order they first appear. */
function varyValues(...lists: (string | null)[]): string[] {
	const values = new Map<string, string>();
	for (const list of lists) {
		for (const item of list?.split(",") ?? []) {
			const value = item.trim();
			if (value && !values.has(value.toLowerCase())) values.set(value.toLowerCase(), value);
		}
	}
	return [...values.values()];
}

/**
 * Adds the headers of the response an exception was built from to the ones
 * already set: every `Set-Cookie` beside the context's, `Vary` values merged
 * into its `Vary`, `IGNORED_HEADERS` left out, and any other header (a 429's
 * `Retry-After`) replacing one of the same name. `Headers` gives every name in
 * lower case, so case never matters.
 */
function addPreparedHeaders(c: Context, err: HTTPException): void {
	if (!err.res) return;
	const prepared = err.res.headers;
	// Iterating yields each cookie on its own, and `c.header` would keep only the last.
	for (const cookie of prepared.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
	for (const [name, value] of prepared) {
		if (name === "set-cookie" || IGNORED_HEADERS.has(name)) continue;
		if (name !== "vary") {
			c.header(name, value);
			continue;
		}
		const vary = varyValues(c.res.headers.get("vary"), value);
		if (vary.length) c.header("Vary", vary.join(", "));
	}
}

/**
 * A prepared JSON object's fields as sent, except four: `error` is its
 * non-empty `error`, else the exception's message, else the prepared text
 * (`bearerAuth`'s `Unauthorized`), else the status text; `code` is its
 * non-empty `code`, else the status's; `field` stays only when it is a string;
 * `requestId` is always this request's.
 */
async function httpExceptionBody(
	err: HTTPException,
	status: number,
	requestId: string,
): Promise<ErrorBody> {
	const { fields, text } = await preparedBody(err);
	const { field, ...sent } = fields;
	return {
		...sent,
		error: nonEmptyString(sent.error) ?? (err.message || text || statusText(status)),
		code: nonEmptyString(sent.code) ?? codeForStatus(status),
		...(typeof field === "string" ? { field } : {}),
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
 * deliberate answer the API chose to give, and so is every `AppError` with a
 * status from 400 to 599, which never reaches this. `route` is the matched
 * pattern (`/clients/:id`), never the URL, so nothing the caller sent reaches
 * the log. Index `-1` is the endpoint's pattern even when a `*` middleware
 * threw; the current handler's would be `/*`.
 */
function logServerError(c: Context, err: unknown, status: number, requestId: string): void {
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
 * `HTTPException`; anything else is unexpected, an `AppError` whose status is
 * not an integer from 400 to 599 included (a wiring mistake). Hono hands
 * `onError` only an `Error`; `catchNonError` hands it anything else thrown.
 */
export async function onErrorHandler(err: unknown, c: Context) {
	// `requestId()` runs first in app.ts and has already set the X-Request-Id header.
	const requestId = c.get("requestId") || "unknown";

	// A failure the code chose to answer with, under a status from 400 to 599: never logged.
	// An `AppError` with any other status falls through to the logged generic 500.
	if (isAnswerableAppError(err)) {
		return c.json(appErrorBody(err, requestId), toContentfulStatusCode(err.status));
	}

	if (err instanceof HTTPException) {
		const status = toContentfulStatusCode(err.status);
		logServerError(c, err, status, requestId);
		addPreparedHeaders(c, err);
		return c.json(await httpExceptionBody(err, status, requestId), status);
	}

	// The message stays in the log: a driver error carries SQL and its parameters.
	logServerError(c, err, 500, requestId);
	return c.json(
		{ error: INTERNAL_SERVER_ERROR, code: codeForStatus(500), requestId } satisfies ErrorBody,
		500,
	);
}

/**
 * Hono hands `onError` only an `Error`: a thrown string or any other value
 * passes it by, and the runtime answers its own 500, unlogged. Registered in
 * app.ts after the middlewares that only add headers (`requestId()`, secure
 * headers, CORS) and ahead of every other middleware and route, this hands such
 * a value to `onErrorHandler`, which logs it as `NonError` and answers the
 * generic 500, so that 500 carries the headers any other error response
 * carries. A value those header middlewares threw would escape it; they throw
 * none. An `Error` never gets here: Hono's own `onError` has already answered
 * it where it was thrown.
 */
export const catchNonError: MiddlewareHandler = async (c, next) => {
	try {
		await next();
	} catch (thrown) {
		if (thrown instanceof Error) throw thrown;
		c.res = await onErrorHandler(thrown, c);
	}
};
