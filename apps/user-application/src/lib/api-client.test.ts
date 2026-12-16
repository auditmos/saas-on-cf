import { AppError, codeForStatus } from "@repo/data-ops/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createClientApi,
	deleteClientApi,
	fetchClient,
	fetchClients,
	updateClientApi,
} from "./api-client";

function mockFetch(makeResponse: () => Response) {
	const spy = vi.fn().mockImplementation(async () => makeResponse());
	vi.stubGlobal("fetch", spy);
	return spy;
}

// The body data-service's onErrorHandler writes for a missing session.
const unauthorized = (): Response =>
	Response.json(
		{ error: "Unauthorized", code: "UNAUTHORIZED", requestId: "req-1" },
		{ status: 401 },
	);

const okClient = (): Response =>
	new Response(
		JSON.stringify({
			id: "00000000-0000-4000-8000-000000000000",
			name: "n",
			surname: "s",
			email: "e@e.com",
			active: true,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		}),
		{ status: 200, headers: { "Content-Type": "application/json" } },
	);

const okClientList = (): Response =>
	new Response(JSON.stringify({ data: [], pagination: { limit: 10, offset: 0, total: 0 } }), {
		status: 200,
		headers: { "Content-Type": "application/json" },
	});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("api-client carries auth via session cookie, never a bundled token", () => {
	it("sends credentials: include on every request (no bundled bearer)", async () => {
		const spy = mockFetch(okClient);

		await fetchClient("x");
		await createClientApi({
			name: "n",
			surname: "s",
			email: "e@e.com",
		} as Parameters<typeof createClientApi>[0]);
		await updateClientApi("x", { name: "n" } as Parameters<typeof updateClientApi>[1]);

		// fetchClients needs its own list-shaped response
		vi.unstubAllGlobals();
		const listSpy = mockFetch(okClientList);
		await fetchClients({ limit: 10, offset: 0 });

		for (const call of [...spy.mock.calls, ...listSpy.mock.calls]) {
			const init = call[1] as RequestInit;
			expect(init.credentials, "every browser fetch must include cookies").toBe("include");
		}
	});

	it("never attaches an Authorization header from the bundle", async () => {
		const spy = mockFetch(okClient);

		await fetchClient("x");
		await createClientApi({
			name: "n",
			surname: "s",
			email: "e@e.com",
		} as Parameters<typeof createClientApi>[0]);

		for (const call of spy.mock.calls) {
			const init = call[1] as RequestInit;
			const headers = new Headers(init.headers);
			expect(headers.has("Authorization"), "no bearer token must be sent from browser code").toBe(
				false,
			);
		}
	});
});

describe("api-client surfaces 401 from missing session cookie as a typed AppError", () => {
	it("fetchClient throws AppError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(fetchClient("x")).rejects.toBeInstanceOf(AppError);
		await expect(fetchClient("x")).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
	});

	it("fetchClients throws AppError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toBeInstanceOf(AppError);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("createClientApi throws AppError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		const input = { name: "n", surname: "s", email: "e@e.com" } as Parameters<
			typeof createClientApi
		>[0];
		await expect(createClientApi(input)).rejects.toBeInstanceOf(AppError);
		await expect(createClientApi(input)).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("updateClientApi throws AppError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		const input = { name: "n" } as Parameters<typeof updateClientApi>[1];
		await expect(updateClientApi("x", input)).rejects.toBeInstanceOf(AppError);
		await expect(updateClientApi("x", input)).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("deleteClientApi throws AppError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(deleteClientApi("x")).rejects.toBeInstanceOf(AppError);
		await expect(deleteClientApi("x")).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});
});

describe("api-client shows the message data-service sent", () => {
	const input = { name: "n", surname: "s", email: "e@e.com" } as Parameters<
		typeof createClientApi
	>[0];

	it("a thrown error's message reaches the caller", async () => {
		mockFetch(unauthorized);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toMatchObject({
			message: "Unauthorized",
			code: "UNAUTHORIZED",
			status: 401,
		});
	});

	it("a service error's message reaches the caller", async () => {
		mockFetch(() =>
			Response.json(
				{ error: "Email already exists", code: "CONFLICT", field: "email", requestId: "req-2" },
				{ status: 409 },
			),
		);
		await expect(createClientApi(input)).rejects.toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
		});
	});

	it("a validation failure's message reaches the caller, not the generic one", async () => {
		mockFetch(() =>
			Response.json(
				{
					error: "Name must be at most 30 characters",
					code: "VALIDATION",
					field: "name",
					requestId: "req-74",
				},
				{ status: 400 },
			),
		);
		const tooLong = { name: "A".repeat(31), surname: "s", email: "e@e.com" };

		await expect(createClientApi(tooLong)).rejects.toBeInstanceOf(AppError);
		await expect(createClientApi(tooLong)).rejects.toMatchObject({
			message: "Name must be at most 30 characters",
			code: "VALIDATION",
			status: 400,
		});
	});

	it("deleteClientApi passes the service error's message on too", async () => {
		mockFetch(() =>
			Response.json(
				{ error: "Client not found", code: "NOT_FOUND", requestId: "req-3" },
				{ status: 404 },
			),
		);
		await expect(deleteClientApi("x")).rejects.toMatchObject({
			message: "Client not found",
			code: "NOT_FOUND",
			status: 404,
		});
	});

	it("a body that is not an error envelope falls back to a generic message", async () => {
		mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
		await expect(createClientApi(input)).rejects.toMatchObject({
			message: "Request failed",
			code: codeForStatus(502),
			status: 502,
		});
	});
});
