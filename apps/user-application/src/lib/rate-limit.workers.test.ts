/**
 * Runs in the Workers runtime. The rate limiter's state lives in the platform's
 * limiter binding, so a Node test would be asserting against a stub of the very
 * thing under test.
 */

import { env } from "cloudflare:workers";
import { RATE_LIMIT_POLICY, startInsideOneWindow } from "@repo/data-ops/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withRateLimit } from "./rate-limit";

// `requestIdOf` shares its module with the server-function boundary, whose
// Start import needs the entry the Vite plugin generates; nothing here calls it.
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => undefined }));

function serverFnRule() {
	const found = RATE_LIMIT_POLICY.find((r) => r.id === "ua:server-fn");
	if (!found) throw new Error("the policy no longer declares ua:server-fn");
	return found;
}

const RULE = serverFnRule();

const rendered = () => new Response("<html>app</html>", { status: 200 });

const serverFnRequest = (headers: Record<string, string>) =>
	new Request("https://app.example.com/_serverFn/getClients", { method: "POST", headers });

const call = (headers: Record<string, string>) =>
	withRateLimit(serverFnRequest(headers), env as unknown as Record<string, unknown>, async () =>
		rendered(),
	);

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

async function spendBudget(headers: Record<string, string>) {
	for (let i = 0; i < RULE.limit; i++) {
		const res = await call(headers);
		expect(res.status, `request #${i + 1} should pass`).toBe(200);
	}
}

describe("withRateLimit", () => {
	// The local limiter's window is aligned to the clock: a budget spent across its end starts again.
	beforeEach(() => startInsideOneWindow(RULE.period));

	it("lets an unmetered path straight through to the app", async () => {
		const res = await withRateLimit(
			new Request("https://app.example.com/assets/app.css"),
			env as unknown as Record<string, unknown>,
			async () => rendered(),
		);

		expect(res.status).toBe(200);
		expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
	});

	it("reports the policy's budget on allowed responses", async () => {
		const res = await call({ "cf-connecting-ip": randIp() });

		expect(res.status).toBe(200);
		expect(res.headers.get("X-RateLimit-Limit")).toBe(String(RULE.limit));
		expect(res.headers.get("X-RateLimit-Reset")).toBe(String(RULE.period));
	});

	it("throttles a server-function caller past the policy's threshold", async () => {
		const headers = { "cf-connecting-ip": randIp() };
		await spendBudget(headers);

		const blocked = await call(headers);
		expect(blocked.status).toBe(429);
	});

	it("returns the same throttled body the API returns, field for field", async () => {
		const headers = { "cf-connecting-ip": randIp() };
		await spendBudget(headers);

		const blocked = await call({ ...headers, "cf-ray": "8f1c2d3e4a5b6c7d-WAW" });

		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("Content-Type")).toContain("application/json");
		expect(await blocked.json()).toEqual({
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: RULE.period,
			requestId: "8f1c2d3e4a5b6c7d-WAW",
		});
		expect(blocked.headers.get("X-Request-Id")).toBe("8f1c2d3e4a5b6c7d-WAW");
		expect(blocked.headers.get("Retry-After")).toBe(String(RULE.period));
		expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0");
	});

	it("gives a throttled request without cf-ray one UUID, in its body and its X-Request-Id", async () => {
		const headers = { "cf-connecting-ip": randIp() };
		await spendBudget(headers);

		const blocked = await call(headers);

		const { requestId } = (await blocked.json()) as { requestId: string };
		expect(requestId).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		expect(blocked.headers.get("X-Request-Id")).toBe(requestId);
	});

	it("does not render the app once a caller is throttled", async () => {
		const headers = { "cf-connecting-ip": randIp() };
		await spendBudget(headers);

		let rendersAfterThrottle = 0;
		const res = await withRateLimit(
			serverFnRequest(headers),
			env as unknown as Record<string, unknown>,
			async () => {
				rendersAfterThrottle++;
				return rendered();
			},
		);

		expect(res.status).toBe(429);
		expect(rendersAfterThrottle).toBe(0);
	});

	it("gives two sessions independent budgets", async () => {
		const spent = { cookie: "better-auth.session_token=ua-session-spent" };
		await spendBudget(spent);
		expect((await call(spent)).status).toBe(429);

		const fresh = { cookie: "better-auth.session_token=ua-session-fresh" };
		expect((await call(fresh)).status).toBe(200);
	});

	it("does not let a session reset its budget by moving address", async () => {
		const cookie = "better-auth.session_token=ua-session-roaming";
		await spendBudget({ cookie, "cf-connecting-ip": "203.0.113.10" });

		const fromElsewhere = await call({ cookie, "cf-connecting-ip": "198.51.100.77" });
		expect(fromElsewhere.status).toBe(429);
	});

	it("does not let an address reset its budget by discarding cookies", async () => {
		const ip = randIp();
		await spendBudget({ "cf-connecting-ip": ip });
		expect((await call({ "cf-connecting-ip": ip })).status).toBe(429);

		expect((await call({ "cf-connecting-ip": ip, cookie: "theme=dark" })).status).toBe(429);
	});

	it("gives two anonymous addresses independent budgets", async () => {
		const spent = randIp();
		await spendBudget({ "cf-connecting-ip": spent });
		expect((await call({ "cf-connecting-ip": spent })).status).toBe(429);

		expect((await call({ "cf-connecting-ip": randIp() })).status).toBe(200);
	});
});
