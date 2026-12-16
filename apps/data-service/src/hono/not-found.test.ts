/**
 * A request no route matches answers the contract's error body, written by
 * `onErrorHandler` like every other error: 404 `{ error: "Not Found", code:
 * "NOT_FOUND", requestId }`. Every way of not matching counts: an unknown path,
 * a known path with another method (404, not 405), a trailing slash. Middleware
 * that answers first still answers first: a preflight, a missing session.
 */

import { env } from "cloudflare:test";
import { ErrorResponseSchema } from "@repo/data-ops/errors";
import { RATE_LIMIT_POLICY } from "@repo/data-ops/rate-limit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";

// No session: the lookup answers null, as Better Auth does without a valid session cookie.
vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: async () => null } }),
}));

afterEach(() => {
	vi.restoreAllMocks();
});

const TOKEN = "s2s-token-for-not-found-tests";
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const BROWSER = "http://localhost:3000";

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

function send(method: string, path: string, headers: Record<string, string> = {}) {
	return App.fetch(
		new Request(`http://localhost${path}`, {
			method,
			headers: { "cf-connecting-ip": randIp(), ...headers },
		}),
		{ ...env, API_TOKEN: TOKEN },
	);
}

const BEARER = { Authorization: `Bearer ${TOKEN}` };

/** The headers the rate limiter adds under `/clients`, as it did before #82. */
function metered(id: string): Record<string, string> {
	const rule = RATE_LIMIT_POLICY.find((r) => r.id === id);
	if (!rule) throw new Error(`the policy no longer declares ${id}`);
	return { "x-ratelimit-limit": String(rule.limit), "x-ratelimit-reset": String(rule.period) };
}

/** Every way of not matching: unknown path, root, trailing slash, wrong method, under the session check. */
const UNMATCHED = [
	{ method: "GET", path: "/nope", headers: {}, metering: {} },
	{ method: "GET", path: "/", headers: {}, metering: {} },
	{ method: "GET", path: "/health/", headers: {}, metering: {} },
	{ method: "POST", path: "/health/live", headers: {}, metering: {} },
	{
		method: "PATCH",
		path: `/clients/${CLIENT_ID}`,
		headers: BEARER,
		metering: metered("ds:clients:write"),
	},
	{
		method: "GET",
		path: `/clients/${CLIENT_ID}/nope`,
		headers: BEARER,
		metering: metered("ds:clients:read"),
	},
];

describe("an unmatched route answers the contract's 404 body", () => {
	it.each(UNMATCHED)(
		"$method $path: 404 NOT_FOUND as JSON, requestId the X-Request-Id header",
		async ({ method, path, headers }) => {
			const res = await send(method, path, headers);
			const requestId = res.headers.get("x-request-id");
			const body: unknown = await res.json();

			expect(res.status).toBe(404);
			expect(res.headers.get("content-type")).toMatch(/^application\/json\b/);
			expect(requestId).toBeTruthy();
			expect(body).toEqual({ error: "Not Found", code: "NOT_FOUND", requestId });
			expect(ErrorResponseSchema.safeParse(body).success).toBe(true);
		},
	);
});

/**
 * The headers an unmatched route carried before it had a JSON body: the CORS
 * headers for an allowed origin and every secure header. Only `content-type`
 * (and its length) changed, from text to JSON; `x-request-id` is the request's.
 */
const HEADERS_BEFORE_82 = {
	"access-control-allow-credentials": "true",
	"access-control-allow-origin": BROWSER,
	"access-control-expose-headers": "X-Total-Count,X-Request-Id",
	vary: "Origin",
	"content-security-policy": "default-src 'none'; frame-ancestors 'none'",
	"cross-origin-opener-policy": "same-origin",
	"cross-origin-resource-policy": "same-origin",
	"origin-agent-cluster": "?1",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
	"referrer-policy": "strict-origin-when-cross-origin",
	"strict-transport-security": "max-age=31536000; includeSubDomains",
	"x-content-type-options": "nosniff",
	"x-dns-prefetch-control": "off",
	"x-download-options": "noopen",
	"x-frame-options": "DENY",
	"x-permitted-cross-domain-policies": "none",
	"x-xss-protection": "0",
};

describe("an unmatched route's 404 headers and log", () => {
	it.each(UNMATCHED)(
		"$method $path carries the CORS and secure headers it carried before #82",
		async ({ method, path, headers: sent, metering }) => {
			const res = await send(method, path, { ...sent, origin: BROWSER });
			const headers = Object.fromEntries(res.headers);
			delete headers["content-type"];
			delete headers["content-length"];
			delete headers["x-request-id"];

			expect(res.status).toBe(404);
			expect(headers).toEqual({ ...HEADERS_BEFORE_82, ...metering });
		},
	);

	it.each(UNMATCHED)("$method $path writes no log record", async ({ method, path, headers }) => {
		const calls: unknown[][] = [];
		const record = (...args: unknown[]) => {
			calls.push(args);
		};
		for (const level of ["error", "warn", "log", "info", "debug"] as const) {
			vi.spyOn(console, level).mockImplementation(record);
		}

		const res = await send(method, path, headers);

		expect(res.status).toBe(404);
		expect(calls).toEqual([]);
	});
});

describe("the session check under /clients answers before routing", () => {
	it.each([
		{ method: "GET", path: "/clients" },
		{ method: "PATCH", path: `/clients/${CLIENT_ID}` },
		{ method: "GET", path: `/clients/${CLIENT_ID}/nope` },
		{ method: "GET", path: "/clients/" },
	])("$method $path with no bearer and no session: 401 UNAUTHORIZED", async ({ method, path }) => {
		const res = await send(method, path);

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: res.headers.get("x-request-id"),
		});
	});
});

describe("HEAD and OPTIONS on an unmatched route", () => {
	it("HEAD /nope answers 404 with no body", async () => {
		const res = await send("HEAD", "/nope");

		expect(res.status).toBe(404);
		expect(res.body).toBeNull();
		expect(await res.text()).toBe("");
	});

	it("OPTIONS /nope from an allowed origin still answers the 204 preflight", async () => {
		const res = await send("OPTIONS", "/nope", {
			origin: BROWSER,
			"access-control-request-method": "GET",
		});

		expect(res.status).toBe(204);
		expect(await res.text()).toBe("");
		expect(res.headers.get("access-control-allow-origin")).toBe(BROWSER);
		expect(res.headers.get("access-control-allow-methods")).toContain("GET");
	});
});
