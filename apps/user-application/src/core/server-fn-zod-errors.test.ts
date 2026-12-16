import { ClientCreateRequestSchema } from "@repo/data-ops/client";
import { AppError } from "@repo/data-ops/errors";
import { createServerFn } from "@tanstack/react-start";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import { arrivesAs, identify, invoke } from "@/test/server-fn-harness";

// Only a server function's validator decides that the caller sent bad input
// (#84). A `ZodError` from a handler means the server's own data is wrong.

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

const CF_RAY = "8f1c2d3e4a5b6c7d-WAW";

vi.mock("@tanstack/react-start/server", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getRequest: () =>
			new Request("https://app.example.com/_serverFn/test", {
				method: "POST",
				headers: { "cf-ray": "8f1c2d3e4a5b6c7d-WAW" },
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

// Only the queries: the schemas the validators and handlers parse with stay real.
vi.mock("@repo/data-ops/client", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, ...dbSpies };
});

const MODULES = {
	direct: {
		filename: "src/core/functions/clients/direct.ts",
		load: () => import("@/core/functions/clients/direct"),
	},
	binding: {
		filename: "src/core/functions/clients/binding.ts",
		load: () => import("@/core/functions/clients/binding"),
	},
	example: {
		filename: "src/core/functions/example-functions.ts",
		load: () => import("@/core/functions/example-functions"),
	},
} as const;

type Module = keyof typeof MODULES;

/** The exported server function `name`, with the identity the compiler gives it. */
async function serverFn(module: Module, name: string): Promise<unknown> {
	const { filename, load } = MODULES[module];
	const fn = ((await load()) as Record<string, unknown>)[name];
	return identify(fn, { name, filename });
}

const CLIENT = {
	id: "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01",
	name: "Ada",
	surname: "Lovelace",
	email: "ada@example.com",
};
/** A stored row `ClientSchema` rejects. */
const BAD_ROW = { ...CLIENT, email: "not-an-email" };
const CREATE = { name: "Ada", surname: "Lovelace", email: "ada@example.com" };

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.clearAllMocks();
	resetTestEnv();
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

const INTERNAL: Arrival = { code: "INTERNAL", status: 500, message: "Internal server error" };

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

/** The one `console.error` call, as logged and parsed. */
function loggedRecord(): { raw: string; record: Record<string, unknown> } {
	expect(consoleError).toHaveBeenCalledTimes(1);
	const raw = String(consoleError.mock.calls[0]?.[0]);
	return { raw, record: JSON.parse(raw) };
}

function expectNothingReached(): void {
	for (const [query, spy] of Object.entries(dbSpies)) {
		expect(spy, `invalid input reached ${query}()`).not.toHaveBeenCalled();
	}
}

describe("#84 — who throws the ZodError decides what arrives", () => {
	it("a function's validator (createClientDirect, 31-character name) → VALIDATION 400 on name, not logged", async () => {
		const outcome = await invoke(await serverFn("direct", "createClientDirect"), {
			...CREATE,
			name: "a".repeat(31),
		});

		await expectArrival(outcome, {
			code: "VALIDATION",
			status: 400,
			field: "name",
			message: "Name must be at most 30 characters",
		});
		expect(consoleError).not.toHaveBeenCalled();
		expectNothingReached();
	});

	it("a 30-character name passes the validator and reaches createClient as parsed", async () => {
		const name = "a".repeat(30);
		dbSpies.createClient.mockResolvedValue({ ...CLIENT, name });

		const outcome = await invoke(await serverFn("direct", "createClientDirect"), {
			...CREATE,
			name,
		});

		expect(outcome.error).toBeUndefined();
		expect(dbSpies.createClient).toHaveBeenCalledWith({ ...CREATE, name });
		expect(consoleError).not.toHaveBeenCalled();
	});

	it.each([
		{
			module: "direct" as const,
			fn: "getClientDirect",
			situation: "getClient returns a row with email not-an-email",
			data: { id: CLIENT.id },
			arrange: () => dbSpies.getClient.mockResolvedValue(BAD_ROW),
		},
		{
			module: "direct" as const,
			fn: "createClientDirect",
			situation: "createClient returns such a row",
			data: CREATE,
			arrange: () => dbSpies.createClient.mockResolvedValue(BAD_ROW),
		},
		{
			module: "direct" as const,
			fn: "updateClientDirect",
			situation: "updateClient returns such a row",
			data: { id: CLIENT.id, data: { name: "Grace" } },
			arrange: () => {
				dbSpies.getClient.mockResolvedValue(CLIENT);
				dbSpies.updateClient.mockResolvedValue(BAD_ROW);
			},
		},
		{
			module: "binding" as const,
			fn: "getClientBinding",
			situation: "data-service answers 200 with such a body",
			data: { id: CLIENT.id },
			arrange: () => {
				env.DATA_SERVICE = { fetch: async () => Response.json(BAD_ROW, { status: 200 }) };
			},
		},
	])("$fn, $situation → INTERNAL 500, logged once", async ({ module, fn, data, arrange }) => {
		arrange();

		const outcome = await invoke(await serverFn(module, fn), data);

		const payload = await expectArrival(outcome, INTERNAL);
		expect(payload).not.toContain("Invalid email address");
		expect(payload).not.toContain("not-an-email");
		const { raw, record } = loggedRecord();
		expect(record).toMatchObject({
			message: "unhandled_error",
			requestId: CF_RAY,
			method: "POST",
			route: `serverFn:${fn}`,
			error: { name: "ZodError" },
		});
		expect(raw).not.toContain("not-an-email");
	});
});

describe("#84 — every validator opts in, so bad input stays VALIDATION", () => {
	const ID_TOO_SHORT = "Too small: expected string to have >=1 characters";
	/** An id is checked by data-service's `IdParamSchema` (#85). */
	const ID_FORMAT = "Invalid ID format";
	const NAME_TOO_LONG = "Too big: expected string to have <=30 characters";

	it.each([
		...(["direct", "binding"] as const).flatMap((module) => {
			const suffix = module === "direct" ? "Direct" : "Binding";
			return [
				{ module, fn: `getClient${suffix}`, data: { id: "" }, field: "id", message: ID_FORMAT },
				{
					module,
					fn: `getClients${suffix}`,
					data: { limit: 0, offset: 0 },
					field: "limit",
					message: "Too small: expected number to be >=1",
				},
				{
					module,
					fn: `createClient${suffix}`,
					data: { ...CREATE, name: "a".repeat(31) },
					field: "name",
					message: "Name must be at most 30 characters",
				},
				{
					module,
					fn: `updateClient${suffix}`,
					data: { id: CLIENT.id, data: { name: "a".repeat(31) } },
					field: "data.name",
					message: NAME_TOO_LONG,
				},
				{
					module,
					fn: `deleteClient${suffix}`,
					data: { id: "" },
					field: "id",
					message: ID_FORMAT,
				},
			];
		}),
		{
			module: "example" as const,
			fn: "examplefunction",
			data: { exampleKey: "" },
			field: "exampleKey",
			message: ID_TOO_SHORT,
		},
	])(
		"$fn, invalid $field → VALIDATION 400, not logged",
		async ({ module, fn, data, field, message }) => {
			// The binding is left unstubbed: reaching it would throw and be logged.
			const outcome = await invoke(await serverFn(module, fn), data);

			await expectArrival(outcome, { code: "VALIDATION", status: 400, field, message });
			expect(consoleError).not.toHaveBeenCalled();
			expectNothingReached();
		},
	);
});

describe("#84 — a validator that does not opt in fails safe", () => {
	it.each([
		{
			source: "data-ops's ClientCreateRequestSchema",
			parse: (data: unknown) => ClientCreateRequestSchema.parse(data),
		},
		{
			source: "the app's own z.object",
			parse: (data: unknown) => z.object({ name: z.string().max(30) }).parse(data),
		},
	])("a validator calling $source .parse → INTERNAL 500, logged once", async ({ parse }) => {
		const notOptedIn = createServerFn({ method: "POST" })
			.validator((data: unknown) => parse(data))
			.handler(async () => "unreached");
		identify(notOptedIn, { name: "notOptedIn", filename: "src/core/server-fn-zod-errors.test.ts" });

		const outcome = await invoke(notOptedIn, { ...CREATE, name: "a".repeat(31) });

		await expectArrival(outcome, INTERNAL);
		const { record } = loggedRecord();
		expect(record).toMatchObject({ route: "serverFn:notOptedIn", error: { name: "ZodError" } });
	});
});
