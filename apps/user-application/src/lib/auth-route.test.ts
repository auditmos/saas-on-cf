import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestIdOf } from "@/core/middleware/server-fn-errors";

const { mockBetterAuthHandler } = vi.hoisted(() => ({
	mockBetterAuthHandler: vi.fn(),
}));

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ handler: mockBetterAuthHandler }),
}));

async function loadRoute() {
	const mod = await import("../routes/api/auth.$");
	return mod.Route;
}

type Method = "GET" | "POST" | "PUT" | "DELETE" | "OPTIONS";

function getHandler(route: Awaited<ReturnType<typeof loadRoute>>, method: Method) {
	const handlers = (
		route.options as {
			server?: { handlers?: Record<string, unknown> };
		}
	).server?.handlers;
	const candidate = handlers?.[method] ?? handlers?.ANY;
	if (typeof candidate !== "function") {
		throw new Error(
			`No handler registered for ${method}; handlers=${JSON.stringify(Object.keys(handlers ?? {}))}`,
		);
	}
	return candidate as (ctx: { request: Request }) => Promise<Response> | Response;
}

describe("/api/auth/$ catch-all route", () => {
	beforeEach(() => {
		mockBetterAuthHandler.mockReset();
	});

	it.each<{ method: Method; path: string; status: number }>([
		{ method: "GET", path: "/api/auth/session", status: 200 },
		{ method: "POST", path: "/api/auth/sign-in/email", status: 200 },
		{ method: "PUT", path: "/api/auth/user/update", status: 200 },
		{ method: "DELETE", path: "/api/auth/sessions/abc123", status: 204 },
		{ method: "OPTIONS", path: "/api/auth/sign-in/email", status: 204 },
	])(
		"forwards $method $path to Better Auth's handler (preserves the original Request)",
		async ({ method, path, status }) => {
			const expected = new Response(null, { status });
			mockBetterAuthHandler.mockResolvedValueOnce(expected);

			const route = await loadRoute();
			const handler = getHandler(route, method);
			const request = new Request(`http://localhost${path}`, { method });

			const response = await handler({ request });

			expect(mockBetterAuthHandler).toHaveBeenCalledTimes(1);
			// Same Request reference — Better Auth reads the body stream; re-wrapping would break it.
			expect(mockBetterAuthHandler.mock.calls[0]?.[0]).toBe(request);
			expect(response).toBe(expected);
		},
	);
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * What Better Auth throws (`onAPIError.throw`) is logged once and answered 500
 * without a body, as its router did. The id is the one server functions give a
 * request (`requestIdOf`): its `cf-ray`, else a UUID drawn once. It reaches the
 * caller as `X-Request-Id`, so the id in the log record is one the caller has.
 */
describe("/api/auth/$ answers what Better Auth throws under the request's id", () => {
	let logged: string[];

	beforeEach(() => {
		mockBetterAuthHandler.mockReset();
		logged = [];
		vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
			logged.push(String(args[0]));
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		["its cf-ray", "8f1c2d3e4a5b6c7d-WAW"],
		["a UUID without cf-ray", null],
	])("the X-Request-Id header and the log record carry %s", async (_how, cfRay) => {
		mockBetterAuthHandler.mockRejectedValueOnce(
			new Error("Failed query: select 1 where email = $1\nparams: ada@example.com"),
		);
		const request = new Request("http://localhost/api/auth/sign-in/email", {
			method: "POST",
			headers: cfRay === null ? {} : { "cf-ray": cfRay },
		});

		const response = await getHandler(await loadRoute(), "POST")({ request });

		expect(response.status).toBe(500);
		expect(await response.text(), "no body, as Better Auth's router answered").toBe("");
		const id = response.headers.get("x-request-id");
		if (cfRay === null) expect(id).toMatch(UUID);
		else expect(id).toBe(cfRay);
		expect(logged, "one record").toHaveLength(1);
		expect(JSON.parse(logged[0] ?? "")).toMatchObject({
			message: "unhandled_error",
			requestId: id,
			method: "POST",
			route: "/api/auth/$",
		});
		expect(requestIdOf(request), "the id server functions give this request").toBe(id);
	});
});
