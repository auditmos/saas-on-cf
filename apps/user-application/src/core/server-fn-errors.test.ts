import { AppError } from "@repo/data-ops/errors";
import { isNotFound, isRedirect, notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import { arrivesAs, arrivesWithoutAdapters, identify, invoke } from "@/test/server-fn-harness";

vi.mock("@tanstack/react-start", async (importOriginal) => {
	const { compileLikeStart } = await import("@/test/server-fn-harness");
	return compileLikeStart(await importOriginal<typeof import("@tanstack/react-start")>());
});

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }));

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: mockGetSession } }),
}));

/** Headers of the request every server function runs under; reset before each test. */
const request = vi.hoisted(() => ({ headers: {} as Record<string, string> }));

vi.mock("@tanstack/react-start/server", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getRequest: () =>
			new Request("https://app.example.com/_serverFn/test", {
				method: "POST",
				headers: request.headers,
			}),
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

// Only the queries: the schemas the validators parse with stay real.
vi.mock("@repo/data-ops/client", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ...dbSpies };
});

const APPROVED_SESSION = {
	user: { id: "user_1", email: "approved@example.com", approved: true },
};
const UNAPPROVED_SESSION = {
	user: { id: "user_2", email: "pending@example.com", approved: false },
};

const CLIENT = {
	id: "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01",
	name: "Ada",
	surname: "Lovelace",
	email: "ada@example.com",
};

const MODULES = {
	direct: {
		filename: "src/core/functions/clients/direct.ts",
		load: () => import("@/core/functions/clients/direct"),
	},
	binding: {
		filename: "src/core/functions/clients/binding.ts",
		load: () => import("@/core/functions/clients/binding"),
	},
} as const;

/** The exported server function `name`, with the identity the compiler gives it. */
async function serverFn(module: keyof typeof MODULES, name: string): Promise<unknown> {
	const { filename, load } = MODULES[module];
	const fn = ((await load()) as Record<string, unknown>)[name];
	return identify(fn, { name, filename });
}

/** A Drizzle error for a taken email: Postgres `23505` in `cause`, the SQL in `message`. */
function uniqueViolation(): Error {
	return new Error('Failed query: insert into "clients" … params: ada@example.com', {
		cause: Object.assign(new Error("duplicate key value violates unique constraint"), {
			code: "23505",
		}),
	});
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.clearAllMocks();
	resetTestEnv();
	request.headers = {};
	mockGetSession.mockResolvedValue(null);
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

interface Arrival {
	code: string;
	status: number;
	field?: string;
	message: string;
}

/** The outcome's error as the browser gets it is an `AppError` with exactly these fields. */
async function expectArrival(outcome: { error?: unknown }, expected: Arrival): Promise<string> {
	const { payload, error } = await arrivesAs(outcome.error);
	expect(error).toBeInstanceOf(AppError);
	expect(error).toMatchObject({
		code: expected.code,
		status: expected.status,
		message: expected.message,
	});
	if (expected.field === undefined) expect(Object.hasOwn(error as object, "field")).toBe(false);
	else expect((error as AppError).field).toBe(expected.field);
	return payload;
}

describe("appErrorAdapter — an AppError crosses the server-function boundary whole", () => {
	it("takes precedence over router-core's ShallowErrorPlugin", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
		});
	});

	it("keeps an AppError without a field free of a field key", async () => {
		const arrived = (await arrivesAs(new AppError("Client not found", "NOT_FOUND", 404))).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({ code: "NOT_FOUND", status: 404 });
		expect(Object.hasOwn(arrived as object, "field")).toBe(false);
	});

	it("without the adapter, ShallowErrorPlugin keeps only the message (the control)", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesWithoutAdapters(thrown)).error;

		expect(arrived).not.toBeInstanceOf(AppError);
		expect(arrived).toBeInstanceOf(Error);
		expect(arrived).not.toHaveProperty("code");
	});
});

// --- the acceptance table: an approved caller -------------------------------

interface Row {
	fn: string;
	situation: string;
	data: unknown;
	arrange: () => void;
	arrives: Arrival;
	logged: 0 | 1;
}

const CONFLICT: Arrival = {
	code: "CONFLICT",
	status: 409,
	field: "email",
	message: "Email already exists",
};
const NOT_FOUND: Arrival = { code: "NOT_FOUND", status: 404, message: "Client not found" };
const INTERNAL: Arrival = { code: "INTERNAL", status: 500, message: "Internal server error" };

const ROWS: Row[] = [
	{
		fn: "createClientDirect",
		situation: "taken email",
		data: { name: "Ada", surname: "Lovelace", email: "ada@example.com" },
		arrange: () => dbSpies.createClient.mockRejectedValue(uniqueViolation()),
		arrives: CONFLICT,
		logged: 0,
	},
	{
		fn: "updateClientDirect",
		situation: "taken email",
		data: { id: CLIENT.id, data: { email: "ada@example.com" } },
		arrange: () => {
			dbSpies.getClient.mockResolvedValue(CLIENT);
			dbSpies.updateClient.mockRejectedValue(uniqueViolation());
		},
		arrives: CONFLICT,
		logged: 0,
	},
	{
		fn: "updateClientDirect",
		situation: "unknown id",
		data: { id: CLIENT.id, data: { name: "Grace" } },
		arrange: () => dbSpies.getClient.mockResolvedValue(null),
		arrives: NOT_FOUND,
		logged: 0,
	},
	{
		fn: "updateClientDirect",
		situation: "getClient finds the row, updateClient returns nothing",
		data: { id: CLIENT.id, data: { name: "Grace" } },
		arrange: () => {
			dbSpies.getClient.mockResolvedValue(CLIENT);
			dbSpies.updateClient.mockResolvedValue(null);
		},
		arrives: NOT_FOUND,
		logged: 0,
	},
	{
		fn: "deleteClientDirect",
		situation: "unknown id",
		data: { id: CLIENT.id },
		arrange: () => dbSpies.getClient.mockResolvedValue(null),
		arrives: NOT_FOUND,
		logged: 0,
	},
	{
		fn: "deleteClientDirect",
		situation: "getClient finds the row, deleteClient returns false",
		data: { id: CLIENT.id },
		arrange: () => {
			dbSpies.getClient.mockResolvedValue(CLIENT);
			dbSpies.deleteClient.mockResolvedValue(false);
		},
		arrives: NOT_FOUND,
		logged: 0,
	},
	{
		fn: "createClientDirect",
		situation: "a 31-character name",
		data: { name: "a".repeat(31), surname: "Lovelace", email: "ada@example.com" },
		arrange: () => {},
		arrives: {
			code: "VALIDATION",
			status: 400,
			field: "name",
			message: "Name must be at most 30 characters",
		},
		logged: 0,
	},
	{
		fn: "updateClientDirect",
		situation: "{ id, data: { name: <31 characters> } }",
		data: { id: CLIENT.id, data: { name: "a".repeat(31) } },
		arrange: () => {},
		arrives: {
			code: "VALIDATION",
			status: 400,
			field: "data.name",
			message: "Too big: expected string to have <=30 characters",
		},
		logged: 0,
	},
	{
		fn: "createClientDirect",
		situation: "createClient throws a query error",
		data: { name: "Ada", surname: "Lovelace", email: "ada@example.com" },
		arrange: () =>
			dbSpies.createClient.mockRejectedValue(
				new Error("Failed query: insert … params: ada@example.com"),
			),
		arrives: INTERNAL,
		logged: 1,
	},
];

describe("server-function errors — what the browser receives", () => {
	beforeEach(() => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
	});

	it.each(ROWS)(
		"$fn, $situation → $arrives.code $arrives.status (logged: $logged)",
		async ({ fn, data, arrange, arrives, logged }) => {
			arrange();

			const outcome = await invoke(await serverFn("direct", fn), data);

			await expectArrival(outcome, arrives);
			expect(consoleError).toHaveBeenCalledTimes(logged);
		},
	);
});

// --- the acceptance table: any protected function ----------------------------

const PROTECTED: Array<{ module: keyof typeof MODULES; fn: string; data: unknown }> = [
	{ module: "direct", fn: "getClientDirect", data: { id: CLIENT.id } },
	{ module: "direct", fn: "getClientsDirect", data: { limit: 20, offset: 0 } },
	{
		module: "direct",
		fn: "createClientDirect",
		data: { name: "A", surname: "B", email: "a@x.io" },
	},
	{ module: "direct", fn: "updateClientDirect", data: { id: CLIENT.id, data: { name: "B" } } },
	{ module: "direct", fn: "deleteClientDirect", data: { id: CLIENT.id } },
	{ module: "binding", fn: "getClientBinding", data: { id: CLIENT.id } },
	{ module: "binding", fn: "getClientsBinding", data: { limit: 20, offset: 0 } },
	{
		module: "binding",
		fn: "createClientBinding",
		data: { name: "A", surname: "B", email: "a@x.io" },
	},
	{ module: "binding", fn: "updateClientBinding", data: { id: CLIENT.id, data: { name: "B" } } },
	{ module: "binding", fn: "deleteClientBinding", data: { id: CLIENT.id } },
];

describe("server-function errors — the auth middleware's failures", () => {
	it.each(PROTECTED)(
		"$fn, signed out → UNAUTHORIZED 401, not logged",
		async ({ module, fn, data }) => {
			mockGetSession.mockResolvedValue(null);

			const outcome = await invoke(await serverFn(module, fn), data);

			await expectArrival(outcome, {
				code: "UNAUTHORIZED",
				status: 401,
				message: "Authentication required",
			});
			expect(consoleError).not.toHaveBeenCalled();
		},
	);

	it.each(PROTECTED)(
		"$fn, awaiting approval → NOT_APPROVED 403, not logged",
		async ({ module, fn, data }) => {
			mockGetSession.mockResolvedValue(UNAPPROVED_SESSION);

			const outcome = await invoke(await serverFn(module, fn), data);

			await expectArrival(outcome, {
				code: "NOT_APPROVED",
				status: 403,
				message: "Account pending approval",
			});
			expect(consoleError).not.toHaveBeenCalled();
		},
	);

	it.each(PROTECTED)(
		"$fn, getSession throws → INTERNAL 500, logged once under its name",
		async ({ module, fn, data }) => {
			const sessionQueryError =
				"Failed query: select … from auth_session … params: ada@example.com";
			mockGetSession.mockRejectedValue(new Error(sessionQueryError));
			request.headers = { "cf-ray": "8f1c2d3e4a5b6c7d-WAW" };

			const outcome = await invoke(await serverFn(module, fn), data);

			const payload = await expectArrival(outcome, INTERNAL);
			expect(payload).not.toContain("Failed query");
			expect(payload).not.toContain("ada@example.com");
			expect(loggedRecord()).toEqual({
				message: "unhandled_error",
				requestId: "8f1c2d3e4a5b6c7d-WAW",
				method: "POST",
				route: `serverFn:${fn}`,
				error: { name: "Error", message: sessionQueryError, stack: expect.any(String) },
			});
		},
	);
});

/** The one `console.error` call, parsed. */
function loggedRecord(): Record<string, unknown> {
	expect(consoleError).toHaveBeenCalledTimes(1);
	return JSON.parse(String(consoleError.mock.calls[0]?.[0]));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("serverFnErrors — an unexpected error", () => {
	const QUERY_ERROR = "Failed query: insert … params: ada@example.com";
	const CREATE = { name: "Ada", surname: "Lovelace", email: "ada@example.com" };

	beforeEach(() => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
		dbSpies.createClient.mockRejectedValue(new Error(QUERY_ERROR));
	});

	it("sends neither the SQL nor its parameters to the browser", async () => {
		const outcome = await invoke(await serverFn("direct", "createClientDirect"), CREATE);

		const payload = await expectArrival(outcome, INTERNAL);
		expect(payload).not.toContain("Failed query");
		expect(payload).not.toContain("insert");
		expect(payload).not.toContain("ada@example.com");
	});

	it("logs the contract's record once, with the request's cf-ray as requestId", async () => {
		request.headers = { "cf-ray": "8f1c2d3e4a5b6c7d-WAW" };

		await invoke(await serverFn("direct", "createClientDirect"), CREATE);

		const record = loggedRecord();
		expect(record).toEqual({
			message: "unhandled_error",
			requestId: "8f1c2d3e4a5b6c7d-WAW",
			method: "POST",
			route: "serverFn:createClientDirect",
			error: { name: "Error", message: QUERY_ERROR, stack: expect.any(String) },
		});
	});

	it("logs a fresh UUID as requestId when the request has no cf-ray", async () => {
		await invoke(await serverFn("direct", "createClientDirect"), CREATE);

		expect(loggedRecord().requestId).toMatch(UUID);
	});

	it("logs serverFn:unknown when the function has no name", async () => {
		const anonymous = createServerFn().handler(async () => {
			throw new Error("boom");
		});

		const outcome = await invoke(anonymous, undefined);

		await expectArrival(outcome, INTERNAL);
		expect(loggedRecord().route).toBe("serverFn:unknown");
	});

	// user-application's secrets, as its worker-configuration.d.ts declares them.
	it.each([
		"DATABASE_PASSWORD",
		"DATABASE_USERNAME",
		"BETTER_AUTH_SECRET",
		"DATA_SERVICE_API_TOKEN",
	])("redacts the Worker's %s from the log's message and stack", async (key) => {
		const secret = `${key.toLowerCase()}-dummy-123`;
		env[key] = secret;
		dbSpies.createClient.mockRejectedValue(new Error(`rejected ${secret}`));

		await invoke(await serverFn("direct", "createClientDirect"), CREATE);

		const { error } = loggedRecord() as { error: { message: string; stack: string } };
		expect(error.message).toBe("rejected [redacted]");
		expect(error.stack).toContain("rejected [redacted]");
		expect(JSON.stringify(error)).not.toContain(secret);
	});
});

describe("serverFnErrors — a wiring mistake (InvariantError)", () => {
	it("getClientDirect before initDatabase arrives as INTERNAL 500 and is logged once", async () => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
		// The real query, so the real getDb() throws: nothing in this file calls initDatabase.
		const real =
			await vi.importActual<typeof import("@repo/data-ops/client")>("@repo/data-ops/client");
		dbSpies.getClient.mockImplementation(real.getClient);
		request.headers = { "cf-ray": "8f1c2d3e4a5b6c7d-WAW" };

		const outcome = await invoke(await serverFn("direct", "getClientDirect"), { id: CLIENT.id });

		const payload = await expectArrival(outcome, INTERNAL);
		expect(payload).not.toContain("Database not initialized");
		expect(loggedRecord()).toEqual({
			message: "unhandled_error",
			requestId: "8f1c2d3e4a5b6c7d-WAW",
			method: "POST",
			route: "serverFn:getClientDirect",
			error: {
				name: "InvariantError",
				message: "Database not initialized",
				stack: expect.any(String),
			},
		});
	});
});

describe("serverFnErrors — what it lets through", () => {
	beforeEach(() => {
		mockGetSession.mockResolvedValue(APPROVED_SESSION);
	});

	it("gives back a handler's redirect() unchanged, and logs nothing", async () => {
		const thrown = redirect({ to: "/signin" });
		const fn = createServerFn().handler(async () => {
			throw thrown;
		});

		const outcome = await invoke(fn, undefined);

		expect(outcome.error).toBe(thrown);
		expect(isRedirect(outcome.error)).toBe(true);
		expect(outcome.error).not.toBeInstanceOf(AppError);
		expect(consoleError).not.toHaveBeenCalled();
	});

	it("gives back a handler's notFound() unchanged, and logs nothing", async () => {
		const thrown = notFound();
		const fn = createServerFn().handler(async () => {
			throw thrown;
		});

		const outcome = await invoke(fn, undefined);

		expect(outcome.error).toBe(thrown);
		expect(isNotFound(outcome.error)).toBe(true);
		expect(consoleError).not.toHaveBeenCalled();
	});

	it.each([
		{ fn: "createClientDirect", data: { name: "a".repeat(31), surname: "B", email: "a@x.io" } },
		{ fn: "updateClientDirect", data: { id: CLIENT.id, data: { name: "a".repeat(31) } } },
	])("$fn rejects invalid input before the database", async ({ fn, data }) => {
		const outcome = await invoke(await serverFn("direct", fn), data);

		expect(outcome.error).toMatchObject({ code: "VALIDATION" });
		for (const [query, spy] of Object.entries(dbSpies)) {
			expect(spy, `invalid input reached ${query}()`).not.toHaveBeenCalled();
		}
	});
});
