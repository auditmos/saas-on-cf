import { AppError } from "@repo/data-ops/errors";
import { isRedirect, redirect } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { ApiError } from "@/core/errors";
import { serverFnErrors } from "@/core/middleware/server-fn-errors";

/**
 * Contract point 8: every `AppError` that crosses `serverFnErrors` carries the
 * request's id, the one the log record holds, so a user has something to
 * quote. The id is the request's `cf-ray`, else a UUID drawn once per request.
 */

const CF_RAY = "8f1c2d3e4a5b6c7d-WAW";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The request Start is serving; `getRequest()` returns it, as Start's request context would. */
const serving = vi.hoisted(() => ({ request: new Request("https://app.example.com/") }));

vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => serving.request }));

/** Starts a new request to a server function, with `cfRay` as its `cf-ray` header, or none. */
function startRequest(cfRay: string | null): void {
	const headers: Record<string, string> = cfRay === null ? {} : { "cf-ray": cfRay };
	serving.request = new Request("https://app.example.com/_serverFn/fn-id", {
		method: "POST",
		headers,
	});
}

type ServerOptions = Parameters<NonNullable<typeof serverFnErrors.options.server>>[0];

/** Runs `serverFnErrors` as Start does for the server function `name`, `next` standing for the rest of the chain. */
function runBoundary(next: () => Promise<unknown>, name = "getClientDirect"): Promise<unknown> {
	const server = serverFnErrors.options.server;
	if (!server) throw new TypeError("serverFnErrors has no server function");
	const options = {
		data: undefined,
		context: {},
		next,
		method: "POST",
		serverFnMeta: { id: name, name, filename: "src/core/functions/clients/direct.ts" },
		signal: new AbortController().signal,
	};
	return Promise.resolve(server(options as unknown as ServerOptions));
}

/** What the boundary throws when the rest of the chain throws `value`. */
async function thrownFor(value: unknown, name?: string): Promise<unknown> {
	return thrownBy(async () => {
		throw value;
	}, name);
}

async function thrownBy(next: () => Promise<unknown>, name?: string): Promise<unknown> {
	try {
		await runBoundary(next, name);
	} catch (error) {
		return error;
	}
	return expect.fail("serverFnErrors resolved; expected it to throw");
}

/** `innermost` reached through `depth` outer server functions, each with its own boundary. */
function calling(depth: number, innermost: () => Promise<unknown>): () => Promise<unknown> {
	let call = innermost;
	for (let level = depth; level > 0; level--) {
		const inner = call;
		call = () => runBoundary(inner, `inner${level}`);
	}
	return call;
}

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
	startRequest(CF_RAY);
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function loggedRecord(): { requestId: string; route: string; [key: string]: unknown } {
	expect(consoleError).toHaveBeenCalledTimes(1);
	return JSON.parse(String(consoleError.mock.calls[0]?.[0]));
}

/** The id another boundary gives in the current request. */
async function idOfThisRequest(): Promise<string | undefined> {
	const probe = await thrownFor(new AppError("probe", "NOT_FOUND", 404));
	return (probe as AppError).requestId;
}

describe("serverFnErrors — the request id on the client's error", () => {
	it.each([
		["the request's cf-ray", CF_RAY],
		["a UUID without cf-ray", null],
	])(
		"an AppError passes unchanged but for requestId, %s, and is not logged",
		async (_how, cfRay) => {
			startRequest(cfRay);
			const appError = new AppError("Client not found", "NOT_FOUND", 404);

			const thrown = await thrownFor(appError);

			expect(thrown).toBe(appError);
			expect(appError).toMatchObject({ code: "NOT_FOUND", status: 404 });
			if (cfRay === null) expect(appError.requestId).toMatch(UUID);
			else expect(appError.requestId).toBe(cfRay);
			expect(consoleError).not.toHaveBeenCalled();
		},
	);

	it.each([
		["directly", 0, CF_RAY],
		["directly", 0, null],
		["through one outer server function", 1, CF_RAY],
		["through one outer server function", 1, null],
		["through two outer server functions", 2, CF_RAY],
		["through two outer server functions", 2, null],
	])(
		"an Error thrown %s (depth %i), cf-ray %s: one record, under the client's id",
		async (_how, depth, cfRay) => {
			startRequest(cfRay);

			const thrown = await thrownBy(
				calling(depth, async () => {
					throw new Error("Failed query: select … params: ada@example.com");
				}),
			);

			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown).toMatchObject({ code: "INTERNAL", status: 500 });
			const { requestId } = thrown as AppError;
			const record = loggedRecord();
			expect(record.route).toBe(
				depth === 0 ? "serverFn:getClientDirect" : `serverFn:inner${depth}`,
			);
			expect(record.requestId).toBe(requestId);
			if (cfRay === null) expect(requestId).toMatch(UUID);
			else expect(requestId).toBe(cfRay);
			expect(await idOfThisRequest()).toBe(requestId);
		},
	);

	it("draws a new UUID for each request without cf-ray", async () => {
		const ids = new Set<string | undefined>();
		for (let n = 0; n < 3; n++) {
			startRequest(null);
			ids.add(await idOfThisRequest());
		}

		expect(ids.size).toBe(3);
	});

	it("leaves an ApiError's own requestId, data-service's, as it is", async () => {
		const apiError = new ApiError("Client not found", 404, "NOT_FOUND", undefined, "ds-req-1");

		const thrown = await thrownFor(apiError);

		expect(thrown).toBe(apiError);
		expect(apiError.requestId).toBe("ds-req-1");
		expect(consoleError).not.toHaveBeenCalled();
	});

	it("leaves a redirect() without a requestId", async () => {
		const thrown = await thrownFor(redirect({ to: "/signin" }));

		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).not.toHaveProperty("requestId");
	});
});

/** Contract point 6 (2026-12-17): only a status from 400 to 599 makes an `AppError` an answer. */
describe("serverFnErrors — an AppError whose status is not an integer from 400 to 599", () => {
	it.each([600, 200, 302, 399, 404.5])(
		"status %d: logged once, then replaced by INTERNAL 500 under the record's id",
		async (status) => {
			const thrown = await thrownFor(new AppError("Client not found", "NOT_FOUND", status, "id"));

			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown).toMatchObject({
				message: "Internal server error",
				code: "INTERNAL",
				status: 500,
				requestId: CF_RAY,
			});
			expect(thrown).not.toHaveProperty("field");
			expect(loggedRecord()).toMatchObject({
				message: "unhandled_error",
				requestId: CF_RAY,
				method: "POST",
				route: "serverFn:getClientDirect",
				error: { name: "AppError", message: "Client not found" },
			});
		},
	);

	it.each([400, 404, 500, 503, 599])("status %d: passes as it is, not logged", async (status) => {
		const appError = new AppError("Upstream unavailable", "INTERNAL", status);

		expect(await thrownFor(appError)).toBe(appError);
		expect(appError).toMatchObject({ status, requestId: CF_RAY });
		expect(consoleError).not.toHaveBeenCalled();
	});
});

/** Contract point 6 (2026-12-17): unlike Hono's `onError`, the boundary catches whatever is thrown. */
describe("serverFnErrors — a thrown value that is not an Error", () => {
	it.each([
		[
			"a string",
			"Failed query: select …\nparams: ada@example.com",
			"Failed query: select …\nparams: [redacted]",
		],
		["undefined", undefined, "undefined"],
		["an object", { reason: "x" }, "[object Object]"],
	])(
		"%s: one NonError record, then INTERNAL 500 under the record's id",
		async (_what, value, message) => {
			const thrown = await thrownFor(value);

			expect(thrown).toBeInstanceOf(AppError);
			expect(thrown).toMatchObject({ code: "INTERNAL", status: 500, requestId: CF_RAY });
			expect(loggedRecord()).toMatchObject({
				requestId: CF_RAY,
				route: "serverFn:getClientDirect",
				error: { name: "NonError", message },
			});
		},
	);
});
