/**
 * The Worker entry (`server.ts`) in the Workers runtime, where the rate
 * limiter's binding is real. Every response it returns carries the security
 * headers, the throttled 429 included (2026-12-17).
 */

import { RATE_LIMIT_POLICY, startInsideOneWindow } from "@repo/data-ops/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import server from "./server";

// The renderer is the entry the Vite plugin generates; the database and auth are
// external boundaries. Only their initialisation is stubbed: no request here reaches them.
vi.mock("@tanstack/react-start/server-entry", () => ({
	default: { fetch: async () => new Response("<html>app</html>", { status: 200 }) },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => undefined }));
vi.mock("@repo/data-ops/database/setup", () => ({ initDatabase: () => {}, getDb: () => ({}) }));
vi.mock("@repo/data-ops/auth/server", () => ({ setAuth: () => {} }));

function serverFnRule() {
	const found = RATE_LIMIT_POLICY.find((r) => r.id === "ua:server-fn");
	if (!found) throw new Error("the policy no longer declares ua:server-fn");
	return found;
}

const RULE = serverFnRule();

const SECURITY_HEADERS = [
	"X-Content-Type-Options",
	"Strict-Transport-Security",
	"Referrer-Policy",
	"X-Frame-Options",
	"Permissions-Policy",
	"Content-Security-Policy",
];

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

const serverFn = (headers: Record<string, string>) =>
	server.fetch(
		new Request("https://app.example.com/_serverFn/getClients", { method: "POST", headers }),
	);

describe("the Worker entry", () => {
	beforeEach(() => startInsideOneWindow(RULE.period));

	it("answers a throttled request's 429 with the security headers every response carries", async () => {
		const headers = { "cf-connecting-ip": randIp() };
		const allowed = await serverFn(headers);
		expect(allowed.status).toBe(200);
		for (let i = 1; i < RULE.limit; i++) await serverFn(headers);

		const blocked = await serverFn({ ...headers, "cf-ray": "8f1c2d3e4a5b6c7d-WAW" });

		expect(blocked.status).toBe(429);
		for (const name of SECURITY_HEADERS) {
			expect(allowed.headers.get(name), name).not.toBeNull();
			expect(blocked.headers.get(name), name).toBe(allowed.headers.get(name));
		}
		expect(blocked.headers.get("X-Request-Id")).toBe("8f1c2d3e4a5b6c7d-WAW");
		expect(blocked.headers.get("Retry-After")).toBe(String(RULE.period));
		expect(await blocked.json()).toMatchObject({
			code: "RATE_LIMITED",
			requestId: "8f1c2d3e4a5b6c7d-WAW",
		});
	});

	it("keeps the rate-limit headers on an allowed response", async () => {
		const res = await serverFn({ "cf-connecting-ip": randIp() });

		expect(res.status).toBe(200);
		expect(res.headers.get("X-RateLimit-Limit")).toBe(String(RULE.limit));
		expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
	});
});
