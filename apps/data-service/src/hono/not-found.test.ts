/**
 * A request no route matches answers the contract's error body, written by
 * `onErrorHandler` like every other error: 404 `{ error: "Not Found", code:
 * "NOT_FOUND", requestId }`. Every way of not matching counts: an unknown path,
 * a known path with another method (404, not 405), a trailing slash. Middleware
 * that answers first still answers first: a preflight, a missing session.
 */

import { env } from "cloudflare:test";
import { ErrorResponseSchema } from "@repo/data-ops/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";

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

describe("an unmatched route answers the contract's 404 body", () => {
	it.each([
		{ method: "GET", path: "/nope", headers: {} },
		{ method: "GET", path: "/", headers: {} },
		{ method: "GET", path: "/health/", headers: {} },
		{ method: "POST", path: "/health/live", headers: {} },
		{ method: "PATCH", path: `/clients/${CLIENT_ID}`, headers: BEARER },
		{ method: "GET", path: `/clients/${CLIENT_ID}/nope`, headers: BEARER },
	])(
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
