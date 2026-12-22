/**
 * #52: sign-in and sign-up are throttled at the edge, through the Worker entry.
 *
 * Runs in the Workers runtime: the defect was a counter held in isolate memory,
 * which a Node test cannot tell from the platform's binding.
 */

import { RATE_LIMIT_POLICY, startInsideOneWindow } from "@repo/data-ops/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ reached: 0 }));
vi.mock("@tanstack/react-start/server-entry", () => ({
	default: {
		fetch: async () => {
			app.reached++;
			return new Response("{}", { status: 401 });
		},
	},
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => undefined }));
vi.mock("@repo/data-ops/database/setup", () => ({ initDatabase: () => {}, getDb: () => ({}) }));
vi.mock("@repo/data-ops/auth/server", () => ({ setAuth: () => {} }));

function authRule() {
	const found = RATE_LIMIT_POLICY.find((r) => r.id === "ua:auth:write");
	if (!found) throw new Error("the policy no longer declares ua:auth:write");
	return found;
}

const RULE = authRule();

let nextAddress = 0;
const freshAddress = () => `10.52.0.${++nextAddress}`;

/** Imports the entry anew: module state starts empty, as it does in another isolate. */
async function freshEntry() {
	vi.resetModules();
	return (await import("../server")).default;
}

async function post(path: string, headers: Record<string, string>, email = "ada@example.com") {
	const server = await freshEntry();
	return server.fetch(
		new Request(`https://app.example.com/api/auth/${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify({ email, password: "correct-horse" }),
		}),
	);
}

describe("the authentication endpoints", () => {
	beforeEach(async () => {
		app.reached = 0;
		await startInsideOneWindow(RULE.period);
	});

	it.each(["sign-in/email", "sign-up/email"])(
		"%s: passes up to the threshold, then answers the shared 429 without reaching the app",
		async (path) => {
			const headers = { "cf-connecting-ip": freshAddress() };
			for (let i = 0; i < RULE.limit; i++) {
				expect((await post(path, headers)).status, `request #${i + 1}`).toBe(401);
			}

			const blocked = await post(path, { ...headers, "cf-ray": "8f1c2d3e4a5b6c7d-WAW" });

			expect(blocked.status).toBe(429);
			expect(blocked.headers.get("Retry-After")).toBe(String(RULE.period));
			expect(await blocked.json()).toEqual({
				error: "Too many requests",
				code: "RATE_LIMITED",
				retryAfter: RULE.period,
				requestId: "8f1c2d3e4a5b6c7d-WAW",
			});
			expect(app.reached).toBe(RULE.limit);
		},
	);

	it("a new session cookie and another account per request buy no fresh budget", async () => {
		const ip = freshAddress();
		const attempt = (i: number) =>
			post(
				"sign-in/email",
				{ "cf-connecting-ip": ip, cookie: `better-auth.session_token=forged-${i}` },
				`user-${i}@example.com`,
			);
		for (let i = 0; i < RULE.limit; i++) await attempt(i);

		expect((await attempt(RULE.limit)).status).toBe(429);
	});

	it("another address keeps its own budget", async () => {
		const spent = { "cf-connecting-ip": freshAddress() };
		for (let i = 0; i <= RULE.limit; i++) await post("sign-in/email", spent);

		const other = await post("sign-in/email", { "cf-connecting-ip": freshAddress() });
		expect(other.status).toBe(401);
	});
});
