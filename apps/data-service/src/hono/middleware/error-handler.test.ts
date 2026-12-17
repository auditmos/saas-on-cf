/**
 * A production failure has to be findable after the fact. These tests run in the
 * Workers runtime and force real failures through the global error handler, then
 * assert on what reaches the log pipeline: one structured record per unexpected
 * failure, carrying enough to attribute it to a request and a code path, and
 * carrying none of the caller's credentials.
 */

import { env } from "cloudflare:test";
import { AppError, ErrorResponseSchema, InvariantError } from "@repo/data-ops/errors";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onErrorHandler } from "./error-handler";

let logged: unknown[][] = [];

beforeEach(() => {
	logged = [];
	vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		logged.push(args);
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** A Worker whose only route fails the way the thing being tested fails. */
function workerThatThrows(err: unknown) {
	const app = new Hono<{ Bindings: Env }>();
	app.use("*", requestId());
	app.onError(onErrorHandler);
	app.get("/clients/:id", () => {
		throw err;
	});
	return app;
}

interface LoggedFailure {
	message: string;
	requestId: string;
	method: string;
	route: string;
	error: { name: string; message: string; stack?: string };
}

/** The single line `console.error` was handed: one JSON string (contract point 6). */
function onlyLine(): string {
	expect(logged, "exactly one log record per unexpected failure").toHaveLength(1);
	const args = logged[0] ?? [];
	expect(args, "the record is one argument").toHaveLength(1);
	const [line] = args;
	expect(typeof line, "the record is written with JSON.stringify").toBe("string");
	return line as string;
}

/** The single record the handler is expected to have emitted, parsed back. */
function onlyRecord(): LoggedFailure {
	return JSON.parse(onlyLine()) as LoggedFailure;
}

describe("an unexpected failure is written to the log as structured context", () => {
	it("emits one structured record when a route throws", async () => {
		const app = workerThatThrows(new Error("the database went away"));

		const res = await app.fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-42" } }),
			env,
		);

		expect(res.status).toBe(500);
		const record = onlyRecord();
		expect(record.message).toBe("unhandled_error");
	});

	it("carries enough to attribute the failure to a request", async () => {
		const app = workerThatThrows(new Error("the database went away"));

		await app.fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-42" } }),
			env,
		);

		const record = onlyRecord();
		expect(record.requestId, "joins the record to the request's other telemetry").toBe("req-42");
		expect(record.method).toBe("GET");
	});

	it("carries enough to attribute the failure to a code path", async () => {
		const app = workerThatThrows(new Error("the database went away"));

		await app.fetch(new Request("http://localhost/clients/c-1"), env);

		const record = onlyRecord();
		expect(record.route, "the matched route, not the requested URL").toBe("/clients/:id");
		expect(record.error.name).toBe("Error");
		expect(record.error.message).toBe("the database went away");
		expect(typeof record.error.stack, "the stack is the code path").toBe("string");
	});

	it("logs the endpoint's pattern when a * middleware throws before the route runs", async () => {
		const app = new Hono<{ Bindings: Env }>();
		app.use("*", requestId());
		app.onError(onErrorHandler);
		app.use("*", () => {
			throw new Error("the rate limiter's store went away");
		});
		app.get("/clients/:id", (c) => c.json({ id: c.req.param("id") }));

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(500);
		expect(onlyRecord().route, "the endpoint, not the middleware's /*").toBe("/clients/:id");
	});

	it("answers and logs an Error whose message is not a string, with a secret set", async () => {
		const app = workerThatThrows(Object.assign(new Error("x"), { message: { a: 1 } }));

		const res = await app.fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-43" } }),
			{ ...env, API_TOKEN: "12345678" } as Env,
		);

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({
			error: "Internal server error",
			code: "INTERNAL",
			requestId: "req-43",
		});
		expect(onlyRecord().error).toMatchObject({ name: "Error", message: "[object Object]" });
	});

	it("records the failure even when no correlation id was assigned", async () => {
		const app = new Hono<{ Bindings: Env }>();
		app.onError(onErrorHandler);
		app.get("/clients/:id", () => {
			throw new Error("boom");
		});

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(500);
		expect(onlyRecord().requestId, "an unattributable failure still gets written").toBe("unknown");
	});
});

describe("expected, handled responses are not logged as unexpected failures", () => {
	it("does not log an HTTPException the app raised deliberately", async () => {
		const app = workerThatThrows(new HTTPException(401, { message: "Unauthorized" }));

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(401);
		expect(logged, "a 401 is an answer, not a failure").toHaveLength(0);
	});

	it("does not log a successful response", async () => {
		const app = new Hono<{ Bindings: Env }>();
		app.use("*", requestId());
		app.onError(onErrorHandler);
		app.get("/clients/:id", (c) => c.json({ id: c.req.param("id") }));

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(200);
		expect(logged).toHaveLength(0);
	});

	it("still logs an HTTPException that resolves to a server error", async () => {
		const app = workerThatThrows(new HTTPException(503, { message: "no capacity" }));

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(503);
		expect(onlyRecord()).toMatchObject({
			message: "unhandled_error",
			error: { name: "HTTPException" },
		});
	});
});

/**
 * Every error body the handler writes has the shape `ErrorResponseSchema` reads:
 * `error` and `code` like a service's Result failure, plus the request's id.
 */
describe("every thrown error reaches the caller as { error, code, requestId }", () => {
	async function bodyOf(err: unknown) {
		const res = await workerThatThrows(err).fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
			env,
		);
		return { res, body: (await res.json()) as Record<string, unknown> };
	}

	it("answers an HTTPException with its message and a code for its status", async () => {
		const { res, body } = await bodyOf(new HTTPException(401, { message: "Unauthorized" }));

		expect(res.status).toBe(401);
		expect(body).toEqual({ error: "Unauthorized", code: "UNAUTHORIZED", requestId: "req-7" });
		expect(res.headers.get("x-request-id")).toBe("req-7");
	});

	it("names the status when an HTTPException carries no message", async () => {
		const { res, body } = await bodyOf(new HTTPException(403));

		expect(res.status).toBe(403);
		expect(body).toEqual({ error: "Forbidden", code: "FORBIDDEN", requestId: "req-7" });
	});

	it("keeps the body fields and headers of an HTTPException built from a response", async () => {
		const app = new Hono<{ Bindings: Env }>();
		app.use("*", requestId());
		app.onError(onErrorHandler);
		app.get("/clients", () => {
			throw new HTTPException(429, {
				res: Response.json(
					{ error: "Too many requests", code: "RATE_LIMITED", retryAfter: 60 },
					{ status: 429, headers: { "Retry-After": "60" } },
				),
			});
		});

		const res = await app.fetch(
			new Request("http://localhost/clients", { headers: { "x-request-id": "req-8" } }),
			env,
		);

		expect(res.status).toBe(429);
		expect(await res.json()).toEqual({
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: 60,
			requestId: "req-8",
		});
		expect(res.headers.get("Retry-After")).toBe("60");
		expect(res.headers.get("content-type")).toMatch(/^application\/json/);
	});

	it.each([
		[400, "VALIDATION"],
		[401, "UNAUTHORIZED"],
		[403, "FORBIDDEN"],
		[404, "NOT_FOUND"],
		[409, "CONFLICT"],
		[429, "RATE_LIMITED"],
		[405, "BAD_REQUEST"],
		[418, "BAD_REQUEST"],
		[500, "INTERNAL"],
		[503, "INTERNAL"],
	] as const)("answers an HTTPException with status %i as code %s", async (status, code) => {
		const { res, body } = await bodyOf(new HTTPException(status));

		expect(res.status).toBe(status);
		expect(body.code).toBe(code);
		expect(body.requestId).toBe("req-7");
	});

	it("keeps the code of a prepared JSON body over the status table", async () => {
		const { res, body } = await bodyOf(
			new HTTPException(403, {
				res: Response.json(
					{ error: "Account pending approval", code: "NOT_APPROVED" },
					{ status: 403 },
				),
			}),
		);

		expect(res.status).toBe(403);
		expect(body).toEqual({
			error: "Account pending approval",
			code: "NOT_APPROVED",
			requestId: "req-7",
		});
	});

	it("answers an AppError with its message, code, field and status", async () => {
		const { res, body } = await bodyOf(
			new AppError("Email already exists", "CONFLICT", 409, "email"),
		);

		expect(res.status).toBe(409);
		expect(body).toEqual({
			error: "Email already exists",
			code: "CONFLICT",
			field: "email",
			requestId: "req-7",
		});
		expect(res.headers.get("x-request-id")).toBe("req-7");
		expect(logged, "an AppError is an answer, not a failure").toHaveLength(0);
	});

	it("leaves field out of the body when the AppError has none", async () => {
		const { res, body } = await bodyOf(new AppError("Client not found", "NOT_FOUND", 404));

		expect(res.status).toBe(404);
		expect(body).toEqual({ error: "Client not found", code: "NOT_FOUND", requestId: "req-7" });
	});

	it.each([500, 502, 503])("never logs an AppError, even one answering %i", async (status) => {
		const { res, body } = await bodyOf(new AppError("Upstream unavailable", "INTERNAL", status));

		expect(res.status).toBe(status);
		expect(body).toEqual({ error: "Upstream unavailable", code: "INTERNAL", requestId: "req-7" });
		expect(logged, "an AppError is an answer the code chose, whatever its status").toHaveLength(0);
	});

	it("answers an InvariantError like any unexpected error: a logged, generic 500", async () => {
		const { res, body } = await bodyOf(new InvariantError("database not initialised"));

		expect(res.status).toBe(500);
		expect(body).toEqual({ error: "Internal server error", code: "INTERNAL", requestId: "req-7" });
		expect(logged).toHaveLength(1);
	});

	it("writes only bodies ErrorResponseSchema reads, whatever was thrown", async () => {
		const statuses = [400, 401, 403, 404, 409, 429, 405, 418, 500, 503] as const;
		const thrown: Error[] = [
			new AppError("Client not found", "NOT_FOUND", 404),
			new AppError("Email already exists", "CONFLICT", 409, "email"),
			new InvariantError("database not initialised"),
			...statuses.map((status) => new HTTPException(status)),
			new HTTPException(403, {
				res: Response.json(
					{ error: "Account pending approval", code: "NOT_APPROVED" },
					{ status: 403 },
				),
			}),
			new HTTPException(429, {
				res: Response.json(
					{ error: "Too many requests", code: "RATE_LIMITED", retryAfter: 60 },
					{ status: 429, headers: { "Retry-After": "60" } },
				),
			}),
			new Error("Failed query: select * from clients\nparams: ada@example.com"),
		];

		for (const err of thrown) {
			const { body } = await bodyOf(err);
			const parsed = ErrorResponseSchema.safeParse(body);
			expect(parsed.success, `${err.name}: ${JSON.stringify(body)}`).toBe(true);
			expect(parsed.data?.requestId).toBe("req-7");
		}
	});

	it("answers an unexpected Error with a generic 500, keeping its SQL, not its parameters, for the log", async () => {
		// Drizzle's message carries the SQL and its parameters, which can be personal data.
		const leaky = "Failed query: select * from clients where email = $1\nparams: ada@example.com";
		const thrown = new Error(leaky);

		const res = await workerThatThrows(thrown).fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
			env,
		);
		const text = await res.text();

		expect(res.status).toBe(500);
		expect(JSON.parse(text)).toEqual({
			error: "Internal server error",
			code: "INTERNAL",
			requestId: "req-7",
		});
		expect(text).not.toContain("select");
		expect(text).not.toContain("ada@example.com");

		expect(logged, "console.error is called once").toHaveLength(1);
		// The SQL and the stack frames stay in the log, the parameters do not (#88).
		const redacted = "Failed query: select * from clients where email = $1\nparams: [redacted]";
		expect(JSON.parse(onlyLine()), "the log still has the detail").toEqual({
			message: "unhandled_error",
			requestId: "req-7",
			method: "GET",
			route: "/clients/:id",
			error: { name: "Error", message: redacted, stack: thrown.stack?.replace(leaky, redacted) },
		});
		expect(onlyLine()).not.toContain("ada@example.com");
	});
});

/**
 * The `X-Request-Id` header of every error answer is the request's own id,
 * whatever headers a prepared response carries; its other headers are kept.
 */
describe("an error answer's X-Request-Id is the request's id", () => {
	const ROWS: {
		name: string;
		thrown: () => HTTPException;
		status: number;
		kept?: Record<string, string>;
	}[] = [
		{
			name: "502 whose response has its own X-Request-Id",
			thrown: () =>
				new HTTPException(502, {
					res: Response.json(
						{ error: "up" },
						{ status: 502, headers: { "X-Request-Id": "inner" } },
					),
				}),
			status: 502,
		},
		{
			name: "429 whose response has its own x-request-id and Retry-After",
			thrown: () =>
				new HTTPException(429, {
					res: Response.json(
						{ error: "Too many requests" },
						{ status: 429, headers: { "x-request-id": "inner", "Retry-After": "1" } },
					),
				}),
			status: 429,
			kept: { "Retry-After": "1" },
		},
		{
			name: "429 whose response has only Retry-After",
			thrown: () =>
				new HTTPException(429, {
					res: Response.json(
						{ error: "Too many requests" },
						{ status: 429, headers: { "Retry-After": "1" } },
					),
				}),
			status: 429,
			kept: { "Retry-After": "1" },
		},
		{ name: "403 without a response", thrown: () => new HTTPException(403), status: 403 },
	];

	it.each(ROWS)("$name", async ({ thrown, status, kept = {} }) => {
		const res = await workerThatThrows(thrown()).fetch(
			new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
			env,
		);

		expect(res.status).toBe(status);
		expect(res.headers.get("x-request-id")).toBe("req-7");
		expect(((await res.json()) as { requestId: unknown }).requestId).toBe("req-7");
		for (const [name, value] of Object.entries(kept)) {
			expect(res.headers.get(name), `keeps ${name}`).toBe(value);
		}
		if (status >= 500) expect(onlyRecord().requestId).toBe("req-7");
		else expect(logged, "a 4xx is not logged").toHaveLength(0);
	});
});

/** Each case reads the JSON line `logUnhandledError` wrote, as the log pipeline sees it. */
describe("the log record carries no credentials and no caller data", () => {
	const SESSION = "better-auth.session_token=a-real-looking-session-value";
	const BEARER = "Bearer the-callers-api-token";

	async function failWithACredentialedRequest() {
		const app = workerThatThrows(new Error("boom"));
		await app.fetch(
			new Request("http://localhost/clients/c-1?email=person%40example.com&q=secret-query", {
				headers: {
					Authorization: BEARER,
					cookie: SESSION,
					"cf-connecting-ip": "203.0.113.9",
				},
			}),
			env,
		);
		return onlyLine();
	}

	it("does not carry the Authorization header", async () => {
		expect(await failWithACredentialedRequest()).not.toContain("the-callers-api-token");
	});

	it("does not carry cookies", async () => {
		expect(await failWithACredentialedRequest()).not.toContain("a-real-looking-session-value");
	});

	it("does not carry the query string", async () => {
		const serialised = await failWithACredentialedRequest();
		expect(serialised).not.toContain("person@example.com");
		expect(serialised).not.toContain("secret-query");
	});

	it("does not carry the caller's address", async () => {
		expect(await failWithACredentialedRequest()).not.toContain("203.0.113.9");
	});

	it("redacts a secret that leaked into the error message itself", async () => {
		const secret = "pscale_pw_do_not_log_this";
		const app = workerThatThrows(new Error(`connect ECONNREFUSED with password ${secret}`));

		await app.fetch(new Request("http://localhost/clients/c-1"), {
			...env,
			DATABASE_PASSWORD: secret,
		} as Env);

		const serialised = onlyLine();
		expect(serialised, "an upstream driver can echo the credential it was given").not.toContain(
			secret,
		);
		expect(serialised).toContain("[redacted]");
	});
});
