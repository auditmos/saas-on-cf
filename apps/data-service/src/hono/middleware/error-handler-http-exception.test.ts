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

	it("keeps a prepared field that is the empty string", async () => {
		const { body } = await answerTo(prepared(400, json({ error: "Bad", field: "" })));

		expect(body).toEqual({ error: "Bad", code: "VALIDATION", field: "", requestId: "req-7" });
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

type HeaderList = [name: string, value: string][];

/** Where a middleware puts the headers it sets before the throw: Hono's `cors` writes `c.res.headers`. */
type Store = "c.header" | "c.res.headers";

/**
 * The answer to a 429 prepared with `preparedHeaders`, thrown by the route after
 * a middleware set `before` in `store`.
 */
async function answerWithHeaders(
	before: HeaderList,
	preparedHeaders: HeaderList,
	store: Store = "c.header",
): Promise<Response> {
	const app = new Hono<{ Bindings: Env }>();
	app.use("*", requestId());
	app.onError(onErrorHandler);
	app.use("*", async (c, next) => {
		for (const [name, value] of before) {
			if (store === "c.res.headers") c.res.headers.append(name, value);
			else c.header(name, value, { append: true });
		}
		await next();
	});
	app.get("/clients/:id", () => {
		const headers = new Headers();
		for (const [name, value] of preparedHeaders) headers.append(name, value);
		throw new HTTPException(429, {
			res: new Response(json({ error: "slow down" }), { status: 429, headers }),
		});
	});
	const res = await app.fetch(
		new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
		env,
	);
	const text = await res.clone().text();
	expect(JSON.parse(text)).toEqual({
		error: "slow down",
		code: "RATE_LIMITED",
		requestId: "req-7",
	});
	expect(res.headers.get("content-type")).toMatch(/^application\/json/);
	const length = res.headers.get("content-length");
	if (length !== null) expect(Number(length)).toBe(new TextEncoder().encode(text).length);
	return res;
}

const STORES: Store[] = ["c.header", "c.res.headers"];

/**
 * An `HTTPException` built from a prepared response (`{ res }`) adds that
 * response's headers to the ones set before the throw, the same in the three
 * Hono templates: every prepared `Set-Cookie` beside the context's; `Vary`
 * merged, each value once whatever its case, first spelling and order kept;
 * `X-Request-Id` and the old body's headers ignored; any other header replaces
 * one of the same name. `Headers` lowercases every name, so case never matters.
 */
describe("an HTTPException's prepared headers", () => {
	it.each(STORES)(
		"appends two prepared Set-Cookie beside the one set before (%s)",
		async (store) => {
			const res = await answerWithHeaders(
				[["Set-Cookie", "ctx=0"]],
				[
					["Set-Cookie", "a=1; Path=/; HttpOnly; Expires=Wed, 21 Oct 2015 07:28:00 GMT"],
					["set-cookie", "b=2"],
				],
				store,
			);

			expect(res.headers.getSetCookie()).toEqual([
				"ctx=0",
				"a=1; Path=/; HttpOnly; Expires=Wed, 21 Oct 2015 07:28:00 GMT",
				"b=2",
			]);
		},
	);

	it.each(STORES)("keeps a prepared cookie whose name was set before (%s)", async (store) => {
		const res = await answerWithHeaders(
			[
				["Set-Cookie", "a=0; Path=/"],
				["Set-Cookie", "ctx=0"],
			],
			[["Set-Cookie", "a=1; Path=/"]],
			store,
		);

		expect(res.headers.getSetCookie()).toEqual(["a=0; Path=/", "ctx=0", "a=1; Path=/"]);
	});

	it("keeps two prepared Set-Cookie when none was set before", async () => {
		const res = await answerWithHeaders(
			[],
			[
				["Set-Cookie", "a=1"],
				["Set-Cookie", "b=2"],
			],
		);

		expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	it.each<[string, HeaderList, HeaderList, string | null]>([
		["takes a prepared Vary when none was set", [], [["Vary", "Accept"]], "Accept"],
		["adds nothing for an empty prepared Vary", [], [["Vary", ""]], null],
		[
			"adds a prepared Vary to the one set before",
			[["Vary", "Origin"]],
			[["vary", "Accept"]],
			"Origin, Accept",
		],
		[
			"adds each value once, whatever its case, keeping the first spelling",
			[["Vary", "Origin, Accept-Encoding"]],
			[["VARY", "accept-encoding ,Accept,, Origin"]],
			"Origin, Accept-Encoding, Accept",
		],
		[
			"adds every prepared Vary line",
			[["Vary", "Origin"]],
			[
				["Vary", "Accept"],
				["Vary", "Cookie"],
			],
			"Origin, Accept, Cookie",
		],
		["adds * as one more value", [["Vary", "Origin"]], [["Vary", "*"]], "Origin, *"],
		[
			"keeps the Vary set before when the prepared one is empty",
			[["Vary", "Origin"]],
			[["Vary", ""]],
			"Origin",
		],
	])("%s", async (_case, before, preparedHeaders, vary) => {
		for (const store of STORES) {
			const res = await answerWithHeaders(before, preparedHeaders, store);
			expect(res.headers.get("vary"), store).toBe(vary);
		}
	});

	it.each<HeaderList[number]>([
		["Content-Encoding", "gzip"],
		["Content-Language", "pl"],
		["Content-Location", "/old"],
		["Content-Disposition", 'attachment; filename="old.txt"'],
		["Content-Range", "bytes 0-1/2"],
		["Transfer-Encoding", "chunked"],
		["ETag", '"abc"'],
		["Last-Modified", "Wed, 21 Oct 2015 07:28:00 GMT"],
	])("ignores a prepared %s, which describes the old body", async (name, value) => {
		const res = await answerWithHeaders([], [[name, value]]);

		expect(res.headers.get(name)).toBeNull();
	});

	it.each<HeaderList[number]>([
		["Content-Type", "text/plain"],
		["Content-Length", "999"],
		["X-Request-Id", "upstream"],
	])("ignores a prepared %s", async (name, value) => {
		const res = await answerWithHeaders([], [[name, value]]);

		expect(res.headers.get("x-request-id")).toBe("req-7");
	});

	it.each<HeaderList[number]>([
		["Retry-After", "60"],
		["X-RateLimit-Limit", "10"],
		["X-RateLimit-Remaining", "0"],
		["WWW-Authenticate", 'Bearer realm=""'],
	])("a prepared %s replaces the one set before", async (name, value) => {
		for (const store of STORES) {
			const res = await answerWithHeaders([[name, "before"]], [[name, value]], store);
			expect(res.headers.get(name), store).toBe(value);
		}
	});
});
