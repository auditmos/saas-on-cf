/**
 * The body of a thrown `HTTPException` (contract points 1–2), the same in the
 * three Hono templates. `error`: the prepared JSON object's non-empty `error`;
 * else the exception's non-empty message; else the prepared body's text when it
 * is not JSON and not empty; else the status text. `code`: the prepared JSON's
 * non-empty `code`, else the status's. `field`: the prepared JSON's, only when
 * it is a string. Every other prepared field passes through; `requestId` is
 * always the request's.
 */

import { env } from "cloudflare:test";
import { Hono } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onErrorHandler } from "./error-handler";

beforeEach(() => {
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

async function answerTo(err: HTTPException) {
	const app = new Hono<{ Bindings: Env }>();
	app.use("*", requestId());
	app.onError(onErrorHandler);
	app.get("/clients/:id", () => {
		throw err;
	});
	const res = await app.fetch(
		new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
		env,
	);
	return { res, body: (await res.json()) as Record<string, unknown> };
}

/** An `HTTPException` built from a prepared response with `body` as its text. */
function prepared(status: 400 | 401 | 403 | 418 | 429 | 503, body: string, message?: string) {
	return new HTTPException(status, { message, res: new Response(body, { status }) });
}

const json = (value: unknown) => JSON.stringify(value);

describe("an HTTPException's error text", () => {
	it.each<[string, HTTPException, string]>([
		[
			"the prepared JSON's error wins over the message",
			prepared(429, json({ error: "Too many requests" }), "slow down"),
			"Too many requests",
		],
		[
			"an empty prepared error gives the message",
			prepared(429, json({ error: "" }), "slow down"),
			"slow down",
		],
		[
			"an empty prepared error and no message give the status text",
			prepared(429, json({ error: "" })),
			"Too Many Requests",
		],
		[
			"a prepared error that is not a string gives the message",
			prepared(403, json({ error: 1 }), "nope"),
			"nope",
		],
		[
			"the message wins over a text body",
			prepared(401, "Token expired", "Sign in again"),
			"Sign in again",
		],
		["a text body when there is no message", prepared(418, "I'm a teapot"), "I'm a teapot"],
		["an empty text body gives the status text", prepared(401, ""), "Unauthorized"],
		["JSON that is not an object is not text", prepared(400, json("just a string")), "Bad Request"],
		["a JSON array is not text either", prepared(403, json(["x"])), "Forbidden"],
	])("%s", async (_case, err, error) => {
		expect((await answerTo(err)).body.error).toBe(error);
	});

	it.each([
		[400, "Bad Request"],
		[401, "Unauthorized"],
		[403, "Forbidden"],
		[404, "Not Found"],
		[409, "Conflict"],
		[429, "Too Many Requests"],
		[405, "Request failed"],
		[418, "Request failed"],
		[422, "Request failed"],
		[500, "Internal server error"],
		[503, "Internal server error"],
	] as const)("a status-only %i reads %s", async (status, error) => {
		expect((await answerTo(new HTTPException(status))).body.error).toBe(error);
	});

	it("is bearerAuth's own text: its prepared body is not JSON", async () => {
		const app = new Hono<{ Bindings: Env }>();
		app.use("*", requestId());
		app.onError(onErrorHandler);
		app.use("*", bearerAuth({ token: "the-right-token" }));
		app.get("/clients/:id", (c) => c.json({ id: c.req.param("id") }));

		const res = await app.fetch(new Request("http://localhost/clients/c-1"), env);

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: expect.any(String),
		});
		expect(res.headers.get("WWW-Authenticate")).toMatch(/^Bearer/);
	});
});

describe("an HTTPException's code and field", () => {
	it.each<[string, HTTPException, string]>([
		["the prepared JSON's code", prepared(403, json({ code: "NOT_APPROVED" })), "NOT_APPROVED"],
		["an empty prepared code gives the status's", prepared(403, json({ code: "" })), "FORBIDDEN"],
		[
			"a prepared code that is not a string gives the status's",
			prepared(429, json({ code: 7 })),
			"RATE_LIMITED",
		],
		["a text body gives the status's", prepared(418, "I'm a teapot"), "BAD_REQUEST"],
	])("code: %s", async (_case, err, code) => {
		expect((await answerTo(err)).body.code).toBe(code);
	});

	it("keeps a prepared field that is a string", async () => {
		const { body } = await answerTo(prepared(400, json({ error: "Taken", field: "email" })));

		expect(body).toEqual({
			error: "Taken",
			code: "VALIDATION",
			field: "email",
			requestId: "req-7",
		});
	});

	it.each<[string, unknown]>([
		["a number", 42],
		["null", null],
		["an object", { path: "email" }],
		["an array", ["email"]],
		["a boolean", true],
	])("leaves out a prepared field that is %s", async (_case, field) => {
		const { body } = await answerTo(prepared(400, json({ error: "Bad", field })));

		expect(body).toEqual({ error: "Bad", code: "VALIDATION", requestId: "req-7" });
	});

	it("passes other prepared fields through, but never the prepared requestId", async () => {
		const { res, body } = await answerTo(
			prepared(429, json({ error: "Too many requests", retryAfter: 60, requestId: "inner" })),
		);

		expect(res.status).toBe(429);
		expect(body).toEqual({
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: 60,
			requestId: "req-7",
		});
	});
});
