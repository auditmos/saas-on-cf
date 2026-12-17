import { env } from "cloudflare:test";
import { ErrorResponseSchema } from "@repo/data-ops/errors";
import { RATE_LIMIT_POLICY, startInsideOneWindow } from "@repo/data-ops/rate-limit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";

// No session: the lookup answers null, as Better Auth does without a valid session cookie.
vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: async () => null } }),
}));

const rule = (id: string) => {
	const found = RATE_LIMIT_POLICY.find((r) => r.id === id);
	if (!found) throw new Error(`the policy no longer declares ${id}`);
	return found;
};

const READ = rule("ds:clients:read");
const WRITE = rule("ds:clients:write");

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

const jsonBody = JSON.stringify({ name: "x", surname: "y", email: "a@b.com" });

/** Wrong on purpose: metering must happen before the session check, not after it. */
const WRONG_BEARER = "Bearer wrong-token-not-the-real-one";

// The local limiter's window is aligned to the clock: a budget spent across its end starts again,
// so every describe that spends one starts its tests inside one window.
describe("the API meters reads", () => {
	beforeEach(() => startInsideOneWindow(READ.period));

	it("throttles the client list endpoint past the policy's threshold", async () => {
		const ip = randIp();
		const get = () =>
			App.fetch(
				new Request("http://localhost/clients?limit=10&offset=0", {
					headers: { "cf-connecting-ip": ip, Authorization: WRONG_BEARER },
				}),
				env,
			);

		for (let i = 0; i < READ.limit; i++) {
			expect((await get()).status, `read #${i + 1} should reach auth and 401`).toBe(401);
		}

		expect((await get()).status).toBe(429);
	});

	it("throttles the client detail endpoint on the same budget as the list", async () => {
		const ip = randIp();
		const fetchPath = (path: string) =>
			App.fetch(
				new Request(`http://localhost${path}`, {
					headers: { "cf-connecting-ip": ip, Authorization: WRONG_BEARER },
				}),
				env,
			);

		for (let i = 0; i < READ.limit; i++) {
			expect((await fetchPath("/clients")).status).toBe(401);
		}

		expect((await fetchPath("/clients/abc")).status).toBe(429);
	});
});

describe("the API still meters mutations after the migration off the legacy binding", () => {
	beforeEach(() => startInsideOneWindow(WRITE.period));

	it("throttles POST /clients past the policy's threshold", async () => {
		const ip = randIp();
		const post = () =>
			App.fetch(
				new Request("http://localhost/clients", {
					method: "POST",
					headers: {
						"cf-connecting-ip": ip,
						Authorization: WRONG_BEARER,
						"Content-Type": "application/json",
					},
					body: jsonBody,
				}),
				env,
			);

		for (let i = 0; i < WRITE.limit; i++) {
			expect((await post()).status, `write #${i + 1} should reach auth and 401`).toBe(401);
		}

		expect((await post()).status).toBe(429);
	});

	it("keeps the write budget separate from the read budget", async () => {
		const ip = randIp();
		const post = () =>
			App.fetch(
				new Request("http://localhost/clients", {
					method: "POST",
					headers: {
						"cf-connecting-ip": ip,
						Authorization: WRONG_BEARER,
						"Content-Type": "application/json",
					},
					body: jsonBody,
				}),
				env,
			);

		for (let i = 0; i < WRITE.limit; i++) await post();
		expect((await post()).status, "writes are spent").toBe(429);

		const read = await App.fetch(
			new Request("http://localhost/clients?limit=10&offset=0", {
				headers: { "cf-connecting-ip": ip, Authorization: WRONG_BEARER },
			}),
			env,
		);
		expect(read.status, "reads have their own budget").toBe(401);
	});
});

describe("the API keys limits by caller identity", () => {
	beforeEach(() => startInsideOneWindow(READ.period));

	const spendReads = (headers: Record<string, string>) =>
		App.fetch(
			new Request("http://localhost/clients?limit=10&offset=0", {
				headers: { ...headers, Authorization: WRONG_BEARER },
			}),
			env,
		);

	it("gives two sessions independent budgets", async () => {
		const sessionA = { cookie: "better-auth.session_token=app-test-session-a" };
		const sessionB = { cookie: "better-auth.session_token=app-test-session-b" };

		for (let i = 0; i < READ.limit; i++) await spendReads(sessionA);
		expect((await spendReads(sessionA)).status).toBe(429);

		expect((await spendReads(sessionB)).status).toBe(401);
	});

	it("does not let a session reset its budget by moving address", async () => {
		const cookie = "better-auth.session_token=app-test-session-roaming";

		for (let i = 0; i < READ.limit; i++) {
			await spendReads({ cookie, "cf-connecting-ip": "203.0.113.10" });
		}

		const fromElsewhere = await spendReads({ cookie, "cf-connecting-ip": "198.51.100.77" });
		expect(fromElsewhere.status).toBe(429);
	});

	it("does not let an address reset its budget by discarding cookies", async () => {
		const ip = randIp();

		for (let i = 0; i < READ.limit; i++) await spendReads({ "cf-connecting-ip": ip });
		expect((await spendReads({ "cf-connecting-ip": ip })).status).toBe(429);

		const cookieless = await spendReads({ "cf-connecting-ip": ip, cookie: "theme=dark" });
		expect(cookieless.status).toBe(429);
	});

	it("gives two anonymous addresses independent budgets", async () => {
		const spent = randIp();

		for (let i = 0; i < READ.limit; i++) await spendReads({ "cf-connecting-ip": spent });
		expect((await spendReads({ "cf-connecting-ip": spent })).status).toBe(429);

		expect((await spendReads({ "cf-connecting-ip": randIp() })).status).toBe(401);
	});
});

/**
 * Middleware rejections go through `onErrorHandler`, so a browser can read them:
 * the body carries the request id and the response carries the CORS headers.
 */
describe("a rejected request reaches the caller as a readable error", () => {
	beforeEach(() => startInsideOneWindow(READ.period));

	const BROWSER = "http://localhost:3000";

	const fromBrowser = (ip: string, id: string) =>
		App.fetch(
			new Request("http://localhost/clients", {
				headers: { "cf-connecting-ip": ip, origin: BROWSER, "x-request-id": id },
			}),
			env,
		);

	it("answers a missing session with the request id and CORS headers", async () => {
		const res = await fromBrowser(randIp(), "req-401");

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: "req-401",
		});
		expect(res.headers.get("x-request-id")).toBe("req-401");
		expect(res.headers.get("access-control-allow-origin")).toBe(BROWSER);
	});

	it("answers a throttled caller with the policy's body, the request id and CORS headers", async () => {
		const ip = randIp();
		for (let i = 0; i < READ.limit; i++) await fromBrowser(ip, `req-${i}`);

		const res = await fromBrowser(ip, "req-429");
		const body: unknown = await res.json();

		expect(res.status).toBe(429);
		expect(body).toEqual({
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: READ.period,
			requestId: "req-429",
		});
		expect(ErrorResponseSchema.safeParse(body).success, "the policy's 429 is a contract body").toBe(
			true,
		);
		expect(res.headers.get("Retry-After")).toBe(String(READ.period));
		expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
		expect(res.headers.get("x-request-id")).toBe("req-429");
		expect(res.headers.get("access-control-allow-origin")).toBe(BROWSER);
	});
});

describe("a wiring mistake answers the generic 500", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	// Only `DataService`'s constructor calls `initDatabase`; `App` alone never does.
	it("GET /clients/:id before initDatabase: 500 INTERNAL, one record naming InvariantError", async () => {
		const lines: unknown[][] = [];
		vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
			lines.push(args);
		});
		const token = "s2s-token-for-invariant-tests";

		const res = await App.fetch(
			new Request("http://localhost/clients/11111111-1111-4111-8111-111111111111", {
				headers: {
					Authorization: `Bearer ${token}`,
					"cf-connecting-ip": randIp(),
					"x-request-id": "req-invariant",
				},
			}),
			{ ...env, API_TOKEN: token },
		);

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({
			error: "Internal server error",
			code: "INTERNAL",
			requestId: "req-invariant",
		});
		expect(lines, "one log record").toHaveLength(1);
		const record = JSON.parse(String(lines[0]?.[0])) as {
			route: string;
			error: { name: string; message: string };
		};
		expect(record.route).toBe("/clients/:id");
		expect(record.error).toMatchObject({
			name: "InvariantError",
			message: "Database not initialized",
		});
	});
});
