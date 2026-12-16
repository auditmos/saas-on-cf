import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import { arrivesAs, errorOf, invoke } from "@/test/server-fn-harness";

// Handler bodies run only through the compiler shim; see `compileLikeStart`.
vi.mock("@tanstack/react-start", async (importOriginal) => {
	const { compileLikeStart } = await import("@/test/server-fn-harness");
	return compileLikeStart(await importOriginal<typeof import("@tanstack/react-start")>());
});

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }));

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: mockGetSession } }),
}));

vi.mock("@tanstack/react-start/server", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getRequest: () => new Request("https://app.example.com/_serverFn/test"),
		setResponseStatus: vi.fn(),
	};
});

const dbSpies = vi.hoisted(() => ({
	getClient: vi.fn(),
	getClients: vi.fn(),
	createClient: vi.fn(),
	updateClient: vi.fn(),
	deleteClient: vi.fn(),
}));

vi.mock("@repo/data-ops/client", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ...dbSpies };
});

const APPROVED_SESSION = {
	user: { id: "user_1", email: "approved@example.com", approved: true },
};

/** The id functions accept a UUID only (#85). */
const CLIENT_ID = "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01";

const EMPTY_LIST = {
	data: [],
	pagination: { total: 0, limit: 20, offset: 0, hasMore: false },
};

// --- the client-facing surface ---------------------------------------------

type Case = { name: string; kind: "read" | "mutation"; data: unknown };

const DIRECT_CASES: Case[] = [
	{ name: "getClientDirect", kind: "read", data: { id: CLIENT_ID } },
	{ name: "getClientsDirect", kind: "read", data: { limit: 20, offset: 0 } },
	{ name: "createClientDirect", kind: "mutation", data: { name: "A", email: "a@example.com" } },
	{ name: "updateClientDirect", kind: "mutation", data: { id: CLIENT_ID, data: { name: "B" } } },
	{ name: "deleteClientDirect", kind: "mutation", data: { id: CLIENT_ID } },
];

const BINDING_CASES: Case[] = [
	{ name: "getClientBinding", kind: "read", data: { id: CLIENT_ID } },
	{ name: "getClientsBinding", kind: "read", data: { limit: 20, offset: 0 } },
	{ name: "createClientBinding", kind: "mutation", data: { name: "A", email: "a@example.com" } },
	{ name: "updateClientBinding", kind: "mutation", data: { id: CLIENT_ID, data: { name: "B" } } },
	{ name: "deleteClientBinding", kind: "mutation", data: { id: CLIENT_ID } },
];

async function loadDirect(name: string) {
	const mod = (await import("@/core/functions/clients/direct")) as Record<string, unknown>;
	return mod[name];
}

async function loadBinding(name: string) {
	const mod = (await import("@/core/functions/clients/binding")) as Record<string, unknown>;
	return mod[name];
}

beforeEach(() => {
	vi.clearAllMocks();
	resetTestEnv();
	mockGetSession.mockResolvedValue(null);
});

describe("server-function boundary — anonymous callers", () => {
	it.each(DIRECT_CASES)(
		"$name ($kind, direct DB) rejects a request with no session and never touches the database",
		async ({ name, data }) => {
			const outcome = await invoke(await loadDirect(name), data);

			expect(errorOf(outcome).code, `${name} allowed an anonymous caller`).toBe("UNAUTHORIZED");
			for (const [query, spy] of Object.entries(dbSpies)) {
				expect(
					spy,
					`${name}: anonymous request reached the database via ${query}()`,
				).not.toHaveBeenCalled();
			}
		},
	);

	it.each(BINDING_CASES)(
		"$name ($kind, service binding) rejects a request with no session before the privileged token is attached",
		async ({ name, data }) => {
			const upstream = vi.fn();
			env.DATA_SERVICE = { fetch: upstream };

			const outcome = await invoke(await loadBinding(name), data);

			expect(errorOf(outcome).code, `${name} allowed an anonymous caller`).toBe("UNAUTHORIZED");
			expect(
				upstream,
				`${name}: the upstream service received a request, so the privileged bearer token was attached to an unauthenticated call`,
			).not.toHaveBeenCalled();
		},
	);
});

describe("server-function boundary — positive control", () => {
	it("an approved session reaches the database (proves the anonymous assertions are not vacuous)", async () => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
		dbSpies.getClients.mockResolvedValue(EMPTY_LIST);

		const outcome = await invoke(await loadDirect("getClientsDirect"), { limit: 20, offset: 0 });

		expect(outcome.error).toBeUndefined();
		expect(dbSpies.getClients).toHaveBeenCalledTimes(1);
	});

	it("an approved session reaches the upstream service with the privileged token", async () => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
		const upstream = vi.fn(async (_request: Request) => Response.json(EMPTY_LIST));
		env.DATA_SERVICE = { fetch: upstream };

		const outcome = await invoke(await loadBinding("getClientsBinding"), { limit: 20, offset: 0 });

		expect(outcome.error).toBeUndefined();
		expect(upstream).toHaveBeenCalledTimes(1);
		const sent = upstream.mock.calls[0]?.[0];
		expect(sent?.headers.get("Authorization")).toBe("Bearer test-privileged-upstream-token");
	});
});

describe("server-function boundary — an upstream error arrives in the browser as an ApiError", () => {
	let consoleError: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
		consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
	});

	afterEach(() => {
		consoleError.mockRestore();
	});

	/** The outcome's error as the browser deserializes it, with its five fields. */
	async function arrival(outcome: { error?: unknown }) {
		const arrived = (await arrivesAs(outcome.error)).error;
		expect(arrived).toBeInstanceOf(ApiError);
		const { message, status, code, field, requestId } = arrived as ApiError;
		return { message, status, code, field, requestId };
	}

	it.each([
		{
			name: "createClientBinding",
			data: { name: "A", surname: "B", email: "a@example.com" },
			status: 409,
			body: { error: "Email already exists", code: "CONFLICT", field: "email", requestId: "r-3" },
			arrives: {
				message: "Email already exists",
				status: 409,
				code: "CONFLICT",
				field: "email",
				requestId: "r-3",
			},
		},
		{
			name: "deleteClientBinding",
			data: { id: CLIENT_ID },
			status: 429,
			body: { error: "Too many requests", code: "RATE_LIMITED", retryAfter: 60, requestId: "r-6" },
			arrives: {
				message: "Too many requests",
				status: 429,
				code: "RATE_LIMITED",
				field: undefined,
				requestId: "r-6",
			},
		},
	])(
		"$name: a $status body arrives with all five fields, and nothing is logged",
		async ({ name, data, status, body, arrives }) => {
			env.DATA_SERVICE = { fetch: async () => Response.json(body, { status }) };

			const outcome = await invoke(await loadBinding(name), data);

			expect(await arrival(outcome)).toEqual(arrives);
			expect(consoleError).not.toHaveBeenCalled();
		},
	);

	it.each([
		{ name: "getClientBinding", data: { id: CLIENT_ID }, fallback: "Failed to fetch client" },
		{
			name: "getClientsBinding",
			data: { limit: 20, offset: 0 },
			fallback: "Failed to fetch clients",
		},
		{
			name: "createClientBinding",
			data: { name: "A", surname: "B", email: "a@example.com" },
			fallback: "Failed to create client",
		},
		{
			name: "updateClientBinding",
			data: { id: CLIENT_ID, data: { name: "B" } },
			fallback: "Failed to update client",
		},
		{ name: "deleteClientBinding", data: { id: CLIENT_ID }, fallback: "Failed to delete client" },
	])(
		"$name: an HTML 502 arrives with '$fallback' and the header's request id",
		async ({ name, data, fallback }) => {
			env.DATA_SERVICE = {
				fetch: async () =>
					new Response("<html>Bad gateway</html>", {
						status: 502,
						headers: { "X-Request-Id": "r-7" },
					}),
			};

			const outcome = await invoke(await loadBinding(name), data);

			expect(await arrival(outcome)).toEqual({
				message: fallback,
				status: 502,
				code: undefined,
				field: undefined,
				requestId: "r-7",
			});
			expect(consoleError).not.toHaveBeenCalled();
		},
	);
});

describe("server-function boundary — an account awaiting approval", () => {
	const UNAPPROVED_SESSION = {
		user: { id: "user_2", email: "pending@example.com", approved: false },
	};

	beforeEach(() => {
		mockGetSession.mockResolvedValue(UNAPPROVED_SESSION);
	});

	it.each(DIRECT_CASES)(
		"$name (direct DB) rejects an unapproved account and never touches the database",
		async ({ name, data }) => {
			const outcome = await invoke(await loadDirect(name), data);

			expect(errorOf(outcome).code).toBe("NOT_APPROVED");
			for (const [query, spy] of Object.entries(dbSpies)) {
				expect(
					spy,
					`${name}: unapproved request reached the database via ${query}()`,
				).not.toHaveBeenCalled();
			}
		},
	);

	it.each(BINDING_CASES)(
		"$name (service binding) rejects an unapproved account before the privileged token is attached",
		async ({ name, data }) => {
			const upstream = vi.fn();
			env.DATA_SERVICE = { fetch: upstream };

			const outcome = await invoke(await loadBinding(name), data);

			expect(errorOf(outcome).code).toBe("NOT_APPROVED");
			expect(upstream).not.toHaveBeenCalled();
		},
	);

	it("is distinguishable from the unauthenticated case in both code and HTTP status", async () => {
		const { setResponseStatus } = await import("@tanstack/react-start/server");
		const statusSpy = vi.mocked(setResponseStatus);

		mockGetSession.mockResolvedValue(null);
		const anonymous = await invoke(await loadDirect("getClientsDirect"), { limit: 20, offset: 0 });
		const anonymousStatus = statusSpy.mock.calls.at(-1)?.[0];

		mockGetSession.mockResolvedValue(UNAPPROVED_SESSION);
		const pending = await invoke(await loadDirect("getClientsDirect"), { limit: 20, offset: 0 });
		const pendingStatus = statusSpy.mock.calls.at(-1)?.[0];

		expect(errorOf(anonymous).code).toBe("UNAUTHORIZED");
		expect(anonymousStatus).toBe(401);

		expect(errorOf(pending).code).toBe("NOT_APPROVED");
		expect(pendingStatus).toBe(403);

		// The whole point: a caller awaiting approval must not be told they are
		// signed out, or the interface shows them a signed-out experience.
		expect(errorOf(pending).code).not.toBe(errorOf(anonymous).code);
	});
});

// --- the session read, against real Better Auth -------------------------------

/**
 * Every test above stubs getSession, so none of them sees how the request is
 * handed to Better Auth. Here the stub forwards to a real instance. Its
 * in-memory adapter is never reached: a request with no session cookie is
 * answered before any lookup.
 */
async function forwardToRealBetterAuth() {
	const [{ createBetterAuth }, { memoryAdapter }] = await Promise.all([
		import("@repo/data-ops/auth/setup"),
		import("better-auth/adapters/memory"),
	]);
	const auth = createBetterAuth({
		database: memoryAdapter({}),
		secret: "test-secret-long-enough-for-better-auth",
		baseURL: "https://app.example.com",
	});
	mockGetSession.mockImplementation((input) =>
		auth.api.getSession(input as Parameters<typeof auth.api.getSession>[0]),
	);
}

describe("session read — a signed-out request, real Better Auth", () => {
	beforeEach(forwardToRealBetterAuth);

	it("getAuthView tells the protected layout's guard that the caller is signed out", async () => {
		const { getAuthView } = await import("@/core/functions/auth/session");

		const outcome = await invoke(getAuthView, undefined, { asPublic: true });

		expect(outcome.error).toBeUndefined();
		expect(outcome.result).toEqual({ view: "signed-out", email: null });
	});

	it("a protected server function rejects the caller as unauthenticated", async () => {
		const outcome = await invoke(await loadDirect("getClientDirect"), { id: CLIENT_ID });

		expect(errorOf(outcome).code, errorOf(outcome).message).toBe("UNAUTHORIZED");
	});
});
