import { describe, expect, it, vi } from "vitest";

/**
 * A server function is called with the session cookie, so a page on another
 * site must not be able to call one. `start.tsx` registers TanStack Start's CSRF
 * middleware for server-function requests; this runs the registered middleware,
 * not a copy of its options.
 */

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: vi.fn() } }),
}));

type HandlerType = "serverFn" | "router";

interface RequestMiddleware {
	options: {
		server: (ctx: {
			request: Request;
			pathname: string;
			handlerType: HandlerType;
			context: Record<string, unknown>;
			next: () => Promise<Response>;
		}) => Promise<Response> | Response;
	};
}

const ORIGIN = "https://app.example.com";

/** Runs the app's request middleware in order; `handled` says whether the request reached its handler. */
async function send(handlerType: HandlerType, headers: Record<string, string>) {
	const { startInstance } = await import("@/start");
	const { requestMiddleware } = await startInstance.getOptions();
	const chain = (requestMiddleware ?? []) as unknown as RequestMiddleware[];
	const pathname = handlerType === "serverFn" ? "/_serverFn/test" : "/dashboard";
	const request = new Request(`${ORIGIN}${pathname}`, { method: "POST", headers });
	let handled = false;

	const run = async (index: number): Promise<Response> => {
		const middleware = chain[index];
		if (!middleware) {
			handled = true;
			return new Response("handled");
		}
		return middleware.options.server({
			request,
			pathname,
			handlerType,
			context: {},
			next: () => run(index + 1),
		});
	};

	const response = await run(0);
	return { status: response.status, handled };
}

describe("server functions refuse cross-site requests", () => {
	it("registers request middleware at all", async () => {
		const { startInstance } = await import("@/start");
		const { requestMiddleware } = await startInstance.getOptions();
		expect(requestMiddleware?.length).toBeGreaterThan(0);
	});

	it.each([
		["Sec-Fetch-Site: cross-site", { "Sec-Fetch-Site": "cross-site" }],
		["Sec-Fetch-Site: same-site (a sibling subdomain)", { "Sec-Fetch-Site": "same-site" }],
		["another site's Origin", { Origin: "https://evil.example" }],
		["another site's Referer", { Referer: "https://evil.example/page" }],
		["no origin information at all", {}],
	] as const)("answers 403 without running the function: %s", async (_name, headers) => {
		expect(await send("serverFn", headers)).toEqual({ status: 403, handled: false });
	});

	it.each([
		["Sec-Fetch-Site: same-origin", { "Sec-Fetch-Site": "same-origin" }],
		["the app's own Origin", { Origin: ORIGIN }],
		["the app's own Referer", { Referer: `${ORIGIN}/dashboard` }],
	] as const)("lets the app's own call through: %s", async (_name, headers) => {
		expect(await send("serverFn", headers)).toEqual({ status: 200, handled: true });
	});

	it("leaves pages and API routes alone: Better Auth checks its own origin", async () => {
		expect(await send("router", { "Sec-Fetch-Site": "cross-site" })).toEqual({
			status: 200,
			handled: true,
		});
	});
});
