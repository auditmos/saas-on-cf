/**
 * An `AppError` reaching `onErrorHandler` (contract point 6, 2026-12-17). One
 * whose status is an integer from 400 to 599 is an answer the code chose: its
 * own body under its status, never logged. Any other status is a wiring
 * mistake, like an `InvariantError`: one record, and the generic 500.
 */

import { env } from "cloudflare:test";
import { AppError } from "@repo/data-ops/errors";
import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onErrorHandler } from "./error-handler";

let logged: unknown[][] = [];

beforeEach(() => {
	logged = [];
	vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		logged.push(args);
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

async function answerTo(err: AppError) {
	const app = new Hono<{ Bindings: Env }>();
	app.use("*", requestId());
	app.onError(onErrorHandler);
	app.get("/clients/:id", () => {
		throw err;
	});
	const res = await app.fetch(
		new Request("http://localhost/clients/c-1", { headers: { "x-request-id": "req-7" } }),
		env,
	);
	return { res, body: (await res.json()) as Record<string, unknown> };
}

describe("an AppError whose status is not an integer from 400 to 599", () => {
	it.each([600, 200, 302, 399, 404.5, Number.NaN])(
		"status %d: one record, and the generic 500 with the request's id",
		async (status) => {
			const { res, body } = await answerTo(
				new AppError("Client not found", "NOT_FOUND", status, "id"),
			);

			expect(res.status).toBe(500);
			expect(body).toEqual({
				error: "Internal server error",
				code: "INTERNAL",
				requestId: "req-7",
			});
			expect(res.headers.get("x-request-id")).toBe("req-7");
			expect(logged, "a wiring mistake is logged once").toHaveLength(1);
			expect(JSON.parse(logged[0]?.[0] as string)).toMatchObject({
				message: "unhandled_error",
				requestId: "req-7",
				method: "GET",
				route: "/clients/:id",
				error: { name: "AppError", message: "Client not found" },
			});
		},
	);
});

describe("an AppError whose status is an integer from 400 to 599", () => {
	it.each([400, 404, 499, 500, 503, 599])(
		"status %d: its own body under its status, not logged",
		async (status) => {
			const { res, body } = await answerTo(
				new AppError("Upstream unavailable", "INTERNAL", status),
			);

			expect(res.status).toBe(status);
			expect(body).toEqual({ error: "Upstream unavailable", code: "INTERNAL", requestId: "req-7" });
			expect(logged).toHaveLength(0);
		},
	);
});

describe("an AppError's field", () => {
	it("keeps an empty field: a string is present, the empty string included", async () => {
		const { res, body } = await answerTo(new AppError("Invalid input", "VALIDATION", 400, ""));

		expect(res.status).toBe(400);
		expect(body).toEqual({
			error: "Invalid input",
			code: "VALIDATION",
			field: "",
			requestId: "req-7",
		});
	});
});
