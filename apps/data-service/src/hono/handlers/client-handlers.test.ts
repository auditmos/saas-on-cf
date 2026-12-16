import { env } from "cloudflare:test";
import { createClient, deleteClient, getClient, updateClient } from "@repo/data-ops/client";
import { ErrorResponseSchema } from "@repo/data-ops/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import clients from "./client-handlers";

vi.mock("@repo/data-ops/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@repo/data-ops/client")>()),
	getClient: vi.fn(),
	createClient: vi.fn(),
	updateClient: vi.fn(),
	deleteClient: vi.fn(),
}));

// No session: the lookup answers null, as Better Auth does without a valid session cookie.
vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: async () => null } }),
}));

const jsonBody = JSON.stringify({ name: "x", surname: "y", email: "a@b.com" });

function withWrongBearer(init: RequestInit = {}): RequestInit {
	return {
		...init,
		headers: { ...init.headers, Authorization: "Bearer wrong-token-not-the-real-one" },
	};
}

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

describe("client mutation routes require auth", () => {
	it("rejects POST /clients when bearer is wrong (and no cookie)", async () => {
		const res = await clients.fetch(
			new Request(
				"http://localhost/",
				withWrongBearer({
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: jsonBody,
				}),
			),
			env,
		);
		expect(res.status).toBe(401);
	});

	it("rejects PUT /clients/:id when bearer is wrong (and no cookie)", async () => {
		const res = await clients.fetch(
			new Request(
				"http://localhost/abc",
				withWrongBearer({
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ name: "x" }),
				}),
			),
			env,
		);
		expect(res.status).toBe(401);
	});

	it("rejects DELETE /clients/:id when bearer is wrong (and no cookie)", async () => {
		const res = await clients.fetch(
			new Request("http://localhost/abc", withWrongBearer({ method: "DELETE" })),
			env,
		);
		expect(res.status).toBe(401);
	});
});

describe("client read routes require auth", () => {
	it("rejects GET /clients when there is no session and no bearer", async () => {
		const res = await clients.fetch(new Request("http://localhost/?limit=10&offset=0"), env);
		expect(res.status).toBe(401);
	});

	it("rejects GET /clients/:id when there is no session and no bearer", async () => {
		const res = await clients.fetch(new Request("http://localhost/abc"), env);
		expect(res.status).toBe(401);
	});

	it("rejects GET /clients when the bearer is wrong", async () => {
		const res = await clients.fetch(
			new Request("http://localhost/?limit=10&offset=0", withWrongBearer()),
			env,
		);
		expect(res.status).toBe(401);
	});

	it("lets the service-to-service bearer through to the handler", async () => {
		// The frontend's binding path attaches API_TOKEN. Past the gate the handler
		// reaches for a database this test has not initialised, so the assertion is
		// "not turned away at the gate" rather than a specific success status.
		const res = await clients.fetch(
			new Request("http://localhost/?limit=10&offset=0", {
				headers: { Authorization: "Bearer s2s-token" },
			}),
			{ ...env, API_TOKEN: "s2s-token" },
		);
		expect(res.status).not.toBe(401);
	});
});

describe("no client-facing route is anonymously reachable", () => {
	// Wildcard entries are the router-level middleware registrations, not endpoints.
	const declaredRoutes = [
		...new Map(
			clients.routes
				.filter((r) => !r.path.includes("*") && r.method !== "ALL")
				.map((r) => [`${r.method} ${r.path}`, r]),
		).values(),
	];

	it("declares the five CRUD routes it is expected to guard", () => {
		expect(declaredRoutes.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
			"DELETE /:id",
			"GET /",
			"GET /:id",
			"POST /",
			"PUT /:id",
		]);
	});

	it.each(declaredRoutes.map((r) => [r.method, r.path] as const))(
		"returns 401 for anonymous %s %s",
		async (method, path) => {
			const hasBody = method === "POST" || method === "PUT";
			const res = await clients.fetch(
				new Request(`http://localhost${path.replace(":id", "abc")}`, {
					method,
					headers: { "Content-Type": "application/json", "cf-connecting-ip": randIp() },
					...(hasBody ? { body: jsonBody } : {}),
				}),
				env,
			);
			expect(res.status).toBe(401);
		},
	);
});

/**
 * A service's expected failure reaches the caller through the one renderer,
 * `onErrorHandler`, so it carries the request id like every other error body.
 * The database is the boundary: the data-ops query functions are replaced, the
 * services, `unwrap` and the renderer run for real.
 */
describe("a service's expected failure answers the contract body", () => {
	const TOKEN = "s2s-token-for-error-tests";
	const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
	const EXISTING_ID = "11111111-1111-4111-8111-111111111111";
	const ADA = { id: EXISTING_ID, name: "Ada", surname: "Lovelace", email: "ada@example.com" };
	const NOT_FOUND = { error: "Client not found", code: "NOT_FOUND", requestId: "req-73" };
	const TAKEN_EMAIL = {
		error: "Email already exists",
		code: "CONFLICT",
		field: "email",
		requestId: "req-73",
	};

	/** What Drizzle throws for a duplicate email: the pg error sits in `cause`. */
	const uniqueViolation = () =>
		new Error("Failed query: insert into clients ... params: ada@example.com", {
			cause: Object.assign(new Error("duplicate key value"), { code: "23505" }),
		});

	function callApi(method: string, path: string, body?: unknown) {
		return App.fetch(
			new Request(`http://localhost/clients${path}`, {
				method,
				headers: {
					Authorization: `Bearer ${TOKEN}`,
					"cf-connecting-ip": randIp(),
					"x-request-id": "req-73",
					...(body === undefined ? {} : { "Content-Type": "application/json" }),
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			}),
			{ ...env, API_TOKEN: TOKEN },
		);
	}

	beforeEach(() => {
		vi.mocked(getClient).mockReset();
		vi.mocked(createClient).mockReset();
		vi.mocked(updateClient).mockReset();
		vi.mocked(deleteClient).mockReset();
	});

	it("GET /clients/<unknown uuid> answers 404 NOT_FOUND", async () => {
		vi.mocked(getClient).mockResolvedValue(null);

		const res = await callApi("GET", `/${UNKNOWN_ID}`);

		expect(res.status).toBe(404);
		expect(await res.json()).toEqual(NOT_FOUND);
		expect(res.headers.get("x-request-id")).toBe("req-73");
	});

	it("PUT /clients/<unknown uuid> with a valid body answers 404 NOT_FOUND", async () => {
		vi.mocked(updateClient).mockResolvedValue(null);

		const res = await callApi("PUT", `/${UNKNOWN_ID}`, { name: "Ada" });

		expect(res.status).toBe(404);
		expect(await res.json()).toEqual(NOT_FOUND);
	});

	it("DELETE /clients/<unknown uuid> answers 404 NOT_FOUND", async () => {
		vi.mocked(deleteClient).mockResolvedValue(false);

		const res = await callApi("DELETE", `/${UNKNOWN_ID}`);

		expect(res.status).toBe(404);
		expect(await res.json()).toEqual(NOT_FOUND);
	});

	it("DELETE /clients/<existing id> answers 204 with no body", async () => {
		vi.mocked(deleteClient).mockResolvedValue(true);

		const res = await callApi("DELETE", `/${EXISTING_ID}`);

		expect(res.status).toBe(204);
		expect(await res.text()).toBe("");
		expect(deleteClient).toHaveBeenCalledWith(EXISTING_ID);
	});

	it("POST /clients with a taken email answers 409 CONFLICT on field email", async () => {
		vi.mocked(createClient).mockRejectedValue(uniqueViolation());

		const res = await callApi("POST", "", {
			name: "Ada",
			surname: "Lovelace",
			email: "ada@example.com",
		});

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual(TAKEN_EMAIL);
	});

	it("PUT /clients/:id with a taken email answers 409 CONFLICT on field email", async () => {
		vi.mocked(updateClient).mockRejectedValue(uniqueViolation());

		const res = await callApi("PUT", `/${EXISTING_ID}`, { email: "ada@example.com" });

		expect(res.status).toBe(409);
		expect(await res.json()).toEqual(TAKEN_EMAIL);
	});

	it("answers every failure of the table with a body ErrorResponseSchema reads", async () => {
		vi.mocked(getClient).mockResolvedValue(null);
		vi.mocked(updateClient).mockResolvedValueOnce(null).mockRejectedValueOnce(uniqueViolation());
		vi.mocked(deleteClient).mockResolvedValue(false);
		vi.mocked(createClient).mockRejectedValue(uniqueViolation());

		const responses = [
			await callApi("GET", `/${UNKNOWN_ID}`),
			await callApi("PUT", `/${UNKNOWN_ID}`, { name: "Ada" }),
			await callApi("DELETE", `/${UNKNOWN_ID}`),
			await callApi("POST", "", { name: "Ada", surname: "Lovelace", email: "ada@example.com" }),
			await callApi("PUT", `/${EXISTING_ID}`, { email: "ada@example.com" }),
		];

		expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 409, 409]);
		for (const res of responses) {
			const body: unknown = await res.json();
			expect(ErrorResponseSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
		}
	});

	it("answers a database failure with a generic 500 and logs the matched route", async () => {
		const leaky = "Failed query: select * from clients where id = $1\nparams: ada@example.com";
		vi.mocked(getClient).mockRejectedValue(new Error(leaky));
		const lines: unknown[][] = [];
		const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
			lines.push(args);
		});

		const res = await callApi("GET", `/${EXISTING_ID}`);
		const text = await res.text();
		spy.mockRestore();

		expect(res.status).toBe(500);
		expect(JSON.parse(text)).toEqual({
			error: "Internal server error",
			code: "INTERNAL",
			requestId: "req-73",
		});
		expect(text).not.toContain("select");
		expect(text).not.toContain("ada@example.com");
		expect(lines).toHaveLength(1);
		expect(JSON.parse(String(lines[0]?.[0]))).toMatchObject({
			message: "unhandled_error",
			requestId: "req-73",
			method: "GET",
			route: "/clients/:id",
			// The SQL stays in the log, its parameters do not (#88).
			error: {
				name: "Error",
				message: "Failed query: select * from clients where id = $1\nparams: [redacted]",
			},
		});
	});

	it("still answers a found client with 200 and a created one with 201", async () => {
		vi.mocked(getClient).mockResolvedValue(ADA);
		vi.mocked(createClient).mockResolvedValue(ADA);

		const read = await callApi("GET", `/${EXISTING_ID}`);
		const created = await callApi("POST", "", {
			name: "Ada",
			surname: "Lovelace",
			email: "ada@example.com",
		});

		expect(read.status).toBe(200);
		expect(await read.json()).toEqual(ADA);
		expect(created.status).toBe(201);
		expect(await created.json()).toEqual(ADA);
	});
});

// Rate limiting moved to the app boundary when the policy module took ownership
// of every threshold. Its tests live in `../app.test.ts`, which is where the
// limiter is now registered — this router no longer meters anything itself.
