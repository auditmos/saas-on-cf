import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onErrorHandler } from "./error-handler";
import { type GetSession, sessionAuth } from "./session-auth";

afterEach(() => {
	vi.restoreAllMocks();
});

const BEARER = "test-bearer-1234";

const noSession: GetSession = async () => null;

// Wired like app.ts: a rejection reaches the caller through onErrorHandler.
function buildApp(getSession: GetSession = noSession) {
	const app = new Hono<{ Bindings: Env }>();
	app.use("*", requestId());
	app.onError(onErrorHandler);
	app.use("/protected", sessionAuth({ bearer: BEARER, getSession }));
	app.get("/protected", (c) => c.text("ok"));
	return app;
}

describe("sessionAuth middleware", () => {
	it("rejects requests with no Authorization header and no session", async () => {
		const app = buildApp();
		const res = await app.fetch(new Request("http://localhost/protected"));
		expect(res.status).toBe(401);
	});

	it("allows requests bearing the configured token", async () => {
		const app = buildApp();
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { Authorization: `Bearer ${BEARER}` },
			}),
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("ok");
	});

	it("rejects requests bearing a wrong token, with the request id", async () => {
		const app = buildApp();
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { Authorization: "Bearer wrong-token", "x-request-id": "req-401" },
			}),
		);
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			error: "Unauthorized",
			code: "UNAUTHORIZED",
			requestId: "req-401",
		});
	});

	it("allows requests carrying the session cookie of an approved account", async () => {
		const sessionFromCookie: GetSession = async (req) =>
			req.headers.get("cookie")?.includes("better-auth.session_token=valid")
				? { user: { approved: true } }
				: null;
		const app = buildApp(sessionFromCookie);
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { cookie: "better-auth.session_token=valid" },
			}),
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("ok");
	});

	it("rejects a signed-in account that is not approved yet", async () => {
		const pendingSession: GetSession = async () => ({
			user: { approved: false },
		});
		const app = buildApp(pendingSession);
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { cookie: "better-auth.session_token=valid", "x-request-id": "req-403" },
			}),
		);
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({
			error: "Account pending approval",
			code: "NOT_APPROVED",
			requestId: "req-403",
		});
	});

	it("rejects a session that does not say the account is approved", async () => {
		const app = buildApp(async () => ({ user: {} }));
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { cookie: "better-auth.session_token=valid" },
			}),
		);
		expect(res.status).toBe(403);
	});

	it("rejects a token that differs from the configured one only in its last character", async () => {
		const app = buildApp();
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { Authorization: `Bearer ${BEARER.slice(0, -1)}5` },
			}),
		);
		expect(res.status).toBe(401);
	});

	it("rejects requests when getSession returns null", async () => {
		const app = buildApp(noSession);
		const res = await app.fetch(
			new Request("http://localhost/protected", {
				headers: { cookie: "better-auth.session_token=expired" },
			}),
		);
		expect(res.status).toBe(401);
	});

	it("rejects requests when getSession throws (auth subsystem error)", async () => {
		const throwingSession: GetSession = async () => {
			throw new Error("Auth not initialized");
		};
		vi.spyOn(console, "error").mockImplementation(() => {});
		const app = buildApp(throwingSession);
		const res = await app.fetch(
			new Request("http://localhost/protected", { headers: { "x-request-id": "req-500" } }),
		);
		expect(res.status, "a failed lookup is not a missing session").toBe(500);
		expect(await res.json()).toEqual({
			error: "Internal server error",
			code: "INTERNAL",
			requestId: "req-500",
		});
	});
});
