/**
 * A thrown value that is not an `Error` (contract point 6, 2026-12-17). Hono 5
 * hands it to `onError` wrapped in an `Error` of its own; the record must name
 * what was thrown, not the wrapper. Through the real `App`: it answers the JSON
 * 500 with the request's id, and logs one `NonError` record.
 */

import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";

const SECRET = "pscale_pw_do_not_log_this";

// Probe routes on the real App, registered before its router is built by the first request.
App.get("/probe/route-throws", () => {
	throw "the route threw a string";
});
App.use("/probe/middleware-throws/*", () => {
	throw "the middleware threw a string";
});
App.get("/probe/middleware-throws/:id", (c) => c.json({ id: c.req.param("id") }));
App.get("/probe/secret-throws", () => {
	throw `connect failed with ${SECRET}`;
});
App.get("/probe/object-throws", () => {
	throw { reason: "not an Error" };
});
App.get("/probe/undefined-throws", () => {
	throw undefined;
});
App.get("/probe/error-with-cause", () => {
	throw new Error("lookup failed", { cause: "timeout" });
});
App.get("/probe/throws", (c) => {
	if (c.req.query("as") === "error") throw new Error("the route threw an Error");
	throw "the route threw a string";
});

/** Every header but `content-length`, which differs with the body's length. */
function headerSet(res: Response): [string, string][] {
	return [...res.headers].filter(([name]) => name !== "content-length");
}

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

describe("a thrown value that is not an Error", () => {
	it.each([
		["a route handler", "/probe/route-throws", "/probe/route-throws", "the route threw a string"],
		[
			"a middleware",
			"/probe/middleware-throws/c-1",
			"/probe/middleware-throws/:id",
			"the middleware threw a string",
		],
	])(
		"from %s: the JSON 500 with the request's id, one NonError record",
		async (_from, path, route, thrown) => {
			const res = await App.fetch(
				new Request(`http://localhost${path}`, { headers: { "x-request-id": "req-7" } }),
				env,
			);

			expect(res.status).toBe(500);
			expect(await res.json()).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId: "req-7",
			});
			expect(res.headers.get("x-request-id")).toBe("req-7");
			expect(logged, "one record").toHaveLength(1);
			expect(JSON.parse(logged[0]?.[0] as string)).toEqual({
				message: "unhandled_error",
				requestId: "req-7",
				method: "GET",
				route,
				error: { name: "NonError", message: thrown },
			});
		},
	);

	it("answers with the security and CORS headers an Error's 500 carries (2026-12-17)", async () => {
		const fetchProbe = (as: string) =>
			App.fetch(
				new Request(`http://localhost/probe/throws?as=${as}`, {
					headers: { "x-request-id": "req-9", origin: "http://localhost:3000" },
				}),
				env,
			);

		const fromError = await fetchProbe("error");
		const fromString = await fetchProbe("string");

		expect(fromError.status).toBe(500);
		expect(fromString.status).toBe(500);
		expect(fromError.headers.get("content-security-policy")).not.toBeNull();
		expect(fromError.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
		expect(headerSet(fromString)).toEqual(headerSet(fromError));
	});

	it.each([
		["an object", "/probe/object-throws", "[object Object]"],
		["undefined", "/probe/undefined-throws", "undefined"],
	])("logs %s as a NonError too", async (_what, path, message) => {
		const res = await App.fetch(new Request(`http://localhost${path}`), env);

		expect(res.status).toBe(500);
		expect(logged).toHaveLength(1);
		expect(JSON.parse(logged[0]?.[0] as string).error).toEqual({ name: "NonError", message });
	});

	it("keeps an Error the code threw with a cause that is not an Error", async () => {
		await App.fetch(new Request("http://localhost/probe/error-with-cause"), env);

		expect(logged).toHaveLength(1);
		expect(JSON.parse(logged[0]?.[0] as string).error).toMatchObject({
			name: "Error",
			message: "lookup failed",
			cause: { name: "NonError", message: "timeout" },
		});
	});

	it("redacts a secret the thrown value carries", async () => {
		const res = await App.fetch(new Request("http://localhost/probe/secret-throws"), {
			...env,
			DATABASE_PASSWORD: SECRET,
		} as Env);

		expect(res.status).toBe(500);
		expect(logged).toHaveLength(1);
		const line = logged[0]?.[0] as string;
		expect(JSON.parse(line).error).toEqual({
			name: "NonError",
			message: "connect failed with [redacted]",
		});
		expect(line).not.toContain(SECRET);
	});
});
