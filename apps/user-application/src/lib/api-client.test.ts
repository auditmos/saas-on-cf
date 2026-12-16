import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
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

describe("api-client surfaces 401 from missing session cookie as a typed ApiError", () => {
	it("fetchClient throws ApiError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(fetchClient("x")).rejects.toBeInstanceOf(ApiError);
		await expect(fetchClient("x")).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
	});

	it("fetchClients throws ApiError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toBeInstanceOf(ApiError);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("createClientApi throws ApiError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		const input = { name: "n", surname: "s", email: "e@e.com" } as Parameters<
			typeof createClientApi
		>[0];
		await expect(createClientApi(input)).rejects.toBeInstanceOf(ApiError);
		await expect(createClientApi(input)).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("updateClientApi throws ApiError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		const input = { name: "n" } as Parameters<typeof updateClientApi>[1];
		await expect(updateClientApi("x", input)).rejects.toBeInstanceOf(ApiError);
		await expect(updateClientApi("x", input)).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});

	it("deleteClientApi throws ApiError(status=401) when backend rejects", async () => {
		mockFetch(unauthorized);
		await expect(deleteClientApi("x")).rejects.toBeInstanceOf(ApiError);
		await expect(deleteClientApi("x")).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHORIZED",
		});
	});
});

describe("api-client keeps what data-service sent", () => {
	const input = { name: "n", surname: "s", email: "e@e.com" } as Parameters<
		typeof createClientApi
	>[0];

	it("a thrown error's message and request id reach the caller", async () => {
		mockFetch(unauthorized);
		await expect(fetchClients({ limit: 10, offset: 0 })).rejects.toMatchObject({
			message: "Unauthorized",
			code: "UNAUTHORIZED",
			status: 401,
			requestId: "req-1",
		});
	});

	it("a service error's message, field and request id reach the caller", async () => {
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
			field: "email",
			requestId: "req-2",
		});
	});

	it("updateClientApi keeps the field and request id too", async () => {
		mockFetch(() =>
			Response.json(
				{ error: "Email already exists", code: "CONFLICT", field: "email", requestId: "req-4" },
				{ status: 409 },
			),
		);
		await expect(updateClientApi("x", { email: "e@e.com" })).rejects.toMatchObject({
			code: "CONFLICT",
			status: 409,
			field: "email",
			requestId: "req-4",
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

		await expect(createClientApi(tooLong)).rejects.toBeInstanceOf(ApiError);
		await expect(createClientApi(tooLong)).rejects.toMatchObject({
			message: "Name must be at most 30 characters",
			code: "VALIDATION",
			status: 400,
			field: "name",
			requestId: "req-74",
		});
	});

	it("deleteClientApi passes the service error's message and request id on too", async () => {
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
			requestId: "req-3",
		});
	});

	it.each([
		{ call: "fetchClients", run: () => fetchClients({ limit: 10, offset: 0 }) },
		{ call: "createClientApi", run: () => createClientApi(input) },
		{ call: "updateClientApi", run: () => updateClientApi("x", { name: "n" }) },
	])(
		"$call: an HTML 502 gives 'Request failed', the status and the header's request id",
		async ({ run }) => {
			mockFetch(
				() =>
					new Response("<html>Bad gateway</html>", {
						status: 502,
						headers: { "X-Request-Id": "req-5" },
					}),
			);
			const error = await run().catch((thrown: unknown) => thrown);

			expect(error).toBeInstanceOf(ApiError);
			expect(error).toMatchObject({ message: "Request failed", status: 502, requestId: "req-5" });
			expect((error as ApiError).code).toBeUndefined();
		},
	);

	it("deleteClientApi: an HTML 502 gives 'Failed to delete client'", async () => {
		mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
		await expect(deleteClientApi("x")).rejects.toMatchObject({
			message: "Failed to delete client",
			status: 502,
		});
	});
});
