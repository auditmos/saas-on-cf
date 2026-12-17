import { IdParamSchema } from "@repo/data-ops/client";
import { AppError } from "@repo/data-ops/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import { arrivesAs, identify, invoke } from "@/test/server-fn-harness";

// #85: a server function that takes a client id accepts only what
// data-service's own `IdParamSchema` accepts, before any query or request.

vi.mock("@tanstack/react-start", async (importOriginal) => {
	const { compileLikeStart } = await import("@/test/server-fn-harness");
	return compileLikeStart(await importOriginal<typeof import("@tanstack/react-start")>());
});

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({
		api: {
			getSession: async () => ({
				user: { id: "user_1", email: "approved@example.com", approved: true },
			}),
		},
	}),
}));

vi.mock("@tanstack/react-start/server", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getRequest: () => new Request("https://app.example.com/_serverFn/test", { method: "POST" }),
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

const UUID = "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01";
const CLIENT = { id: UUID, name: "Ada", surname: "Lovelace", email: "ada@example.com" };

type Module = "direct" | "binding";

const FILES = {
	direct: "src/core/functions/clients/direct.ts",
	binding: "src/core/functions/clients/binding.ts",
} as const;

async function serverFn(module: Module, name: string): Promise<unknown> {
	const mod =
		module === "direct"
			? await import("@/core/functions/clients/direct")
			: await import("@/core/functions/clients/binding");
	return identify((mod as Record<string, unknown>)[name], { name, filename: FILES[module] });
}

interface IdFunction {
	module: Module;
	fn: string;
	data: (id: unknown) => unknown;
	/** Asserts the query or request a valid `id` leads to, with that id unchanged. */
	reached: (id: string) => void;
}

const UPDATE = { name: "Grace" };

const fetchSpy = vi.fn(async (request: Request) =>
	request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(CLIENT),
);

function expectRequest(method: string, id: string): void {
	expect(fetchSpy).toHaveBeenCalledTimes(1);
	const request = fetchSpy.mock.calls[0]?.[0];
	expect(request?.method).toBe(method);
	expect(new URL(request?.url ?? "").pathname).toBe(`/clients/${id}`);
}

const ID_FUNCTIONS: IdFunction[] = [
	{
		module: "direct",
		fn: "getClientDirect",
		data: (id) => ({ id }),
		reached: (id) => expect(dbSpies.getClient).toHaveBeenCalledWith(id),
	},
	{
		module: "direct",
		fn: "updateClientDirect",
		data: (id) => ({ id, data: UPDATE }),
		reached: (id) => expect(dbSpies.updateClient).toHaveBeenCalledWith(id, UPDATE),
	},
	{
		module: "direct",
		fn: "deleteClientDirect",
		data: (id) => ({ id }),
		reached: (id) => expect(dbSpies.deleteClient).toHaveBeenCalledWith(id),
	},
	{
		module: "binding",
		fn: "getClientBinding",
		data: (id) => ({ id }),
		reached: (id) => expectRequest("GET", id),
	},
	{
		module: "binding",
		fn: "updateClientBinding",
		data: (id) => ({ id, data: UPDATE }),
		reached: (id) => expectRequest("PUT", id),
	},
	{
		module: "binding",
		fn: "deleteClientBinding",
		data: (id) => ({ id }),
		reached: (id) => expectRequest("DELETE", id),
	},
];

const byName = new Map(ID_FUNCTIONS.map((target) => [target.fn, target]));

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.clearAllMocks();
	resetTestEnv();
	env.DATA_SERVICE = { fetch: fetchSpy };
	dbSpies.getClient.mockResolvedValue(CLIENT);
	dbSpies.updateClient.mockResolvedValue({ ...CLIENT, ...UPDATE });
	dbSpies.deleteClient.mockResolvedValue(true);
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

async function expectInvalidId(outcome: { error?: unknown }, message: string): Promise<void> {
	const { error } = await arrivesAs(outcome.error);
	expect(error).toBeInstanceOf(AppError);
	expect(error).toMatchObject({ code: "VALIDATION", status: 400, field: "id", message });
}

function expectNoQueryOrRequest(): void {
	for (const [query, spy] of Object.entries(dbSpies)) {
		expect(spy, `a malformed id reached ${query}()`).not.toHaveBeenCalled();
	}
	expect(fetchSpy, "a malformed id reached data-service").not.toHaveBeenCalled();
}

describe("#85 — acceptance table: a malformed id answers VALIDATION before any query or request", () => {
	it.each([
		{ fn: "getClientDirect", id: "not-a-uuid" },
		{ fn: "updateClientDirect", id: "not-a-uuid" },
		{ fn: "deleteClientDirect", id: "not-a-uuid" },
		{ fn: "getClientBinding", id: "not-a-uuid" },
		{ fn: "updateClientBinding", id: "../health/live" },
		{ fn: "deleteClientBinding", id: "not-a-uuid" },
	])('$fn, id $id → VALIDATION 400 on id, "Invalid ID format", not logged', async ({ fn, id }) => {
		const target = byName.get(fn);
		expect(target, fn).toBeDefined();
		if (!target) return;

		const outcome = await invoke(await serverFn(target.module, fn), target.data(id));

		await expectInvalidId(outcome, "Invalid ID format");
		expectNoQueryOrRequest();
		expect(consoleError).not.toHaveBeenCalled();
	});
});

describe("#85 — a valid UUID behaves as before", () => {
	it.each(ID_FUNCTIONS)(
		"$fn, a UUID → no error, the id reaches the query or request",
		async (target) => {
			const outcome = await invoke(await serverFn(target.module, target.fn), target.data(UUID));

			expect(outcome.error).toBeUndefined();
			target.reached(UUID);
			expect(consoleError).not.toHaveBeenCalled();
		},
	);

	it("getClientDirect returns the row; getClientBinding the body", async () => {
		for (const fn of ["getClientDirect", "getClientBinding"]) {
			const module = fn.endsWith("Direct") ? "direct" : "binding";
			const outcome = await invoke(await serverFn(module, fn), { id: UUID });
			expect(outcome.result, fn).toEqual(CLIENT);
		}
	});
});

/**
 * The whole rule: every form an id can take, in every function that takes one.
 * What is valid is decided by `IdParamSchema`, data-service's own check, not by
 * a second copy of its grammar here.
 */
const ID_FORMS: { form: string; id: unknown }[] = [
	{ form: "a v4 UUID", id: UUID },
	{ form: "the same UUID in capitals", id: UUID.toUpperCase() },
	{ form: "the nil UUID", id: "00000000-0000-0000-0000-000000000000" },
	{ form: "a UUID with a bad variant", id: "5f0c7c1e-3b7a-4c55-1a8e-2f4b6d1c9e01" },
	{ form: "a UUID without hyphens", id: UUID.replaceAll("-", "") },
	{ form: "a word", id: "not-a-uuid" },
	{ form: "a relative path", id: "../health/live" },
	{ form: "a UUID followed by a path", id: `${UUID}/../../health/live` },
	{ form: "a UUID followed by a query", id: `${UUID}?limit=1` },
	{ form: "a UUID followed by a fragment", id: `${UUID}#x` },
	{ form: "a UUID with a leading space", id: ` ${UUID}` },
	{ form: "a UUID with a trailing newline", id: `${UUID}\n` },
	{ form: "an empty string", id: "" },
	{ form: "a number", id: 42 },
	{ form: "null", id: null },
	{ form: "no id", id: undefined },
];

describe("#85 — the rule: IdParamSchema decides, in all six functions", () => {
	const cases = ID_FUNCTIONS.flatMap((target) =>
		ID_FORMS.map(({ form, id }) => ({ ...target, form, id })),
	);

	it.each(cases)("$fn, $form", async ({ module, fn, data, reached, id }) => {
		const decided = IdParamSchema.safeParse({ id });

		const outcome = await invoke(await serverFn(module, fn), data(id));

		if (decided.success) {
			expect(outcome.error).toBeUndefined();
			reached(decided.data.id);
		} else {
			await expectInvalidId(outcome, decided.error.issues[0]?.message ?? "");
			expectNoQueryOrRequest();
		}
		expect(consoleError).not.toHaveBeenCalled();
	});

	it('every malformed string form answers "Invalid ID format"', () => {
		for (const { id } of ID_FORMS) {
			const decided = IdParamSchema.safeParse({ id });
			if (typeof id === "string" && !decided.success) {
				expect(decided.error.issues[0]?.message, JSON.stringify(id)).toBe("Invalid ID format");
			}
		}
	});
});
