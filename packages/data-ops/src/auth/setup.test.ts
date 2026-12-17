import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/neon-http";
import { auth_account, auth_session, auth_user, auth_verification } from "../drizzle/auth-schema";
import { logAuthEvent } from "../errors";
import { createBetterAuth } from "./setup";

/**
 * Better Auth's logger (#88): each event it publishes is one JSON line
 * `{ message: "auth_log", level, text, errorName?, errorCode? }`. `text` is the
 * first line of its message, cut before `Failed query:`; `errorName` names the
 * first `Error` among the other arguments as `logUnhandledError` does (its own
 * non-empty `name` unless "Error", else its class's name, else "Error"),
 * `errorCode` is that error's `cause.code` when it is a string. Every other
 * argument is dropped.
 * The calls go through Better Auth's own logger, built from `createBetterAuth`.
 */

type Level = "error" | "warn";

async function betterAuthLogger() {
	const auth = createBetterAuth({
		database: drizzleAdapter(drizzle("postgres://u:p@db.setup-test.invalid/db"), {
			provider: "pg",
			schema: { auth_user, auth_account, auth_session, auth_verification },
		}),
		secret: "setup-test-secret-0123456789abcdef0123",
		baseURL: "http://localhost",
	});
	return (await auth.$context).logger;
}

let logger: Awaited<ReturnType<typeof betterAuthLogger>>;
let written: { method: string; args: unknown[] }[] = [];

beforeAll(async () => {
	logger = await betterAuthLogger();
});

beforeEach(() => {
	written = [];
	for (const method of ["debug", "info", "log", "warn", "error"] as const) {
		vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
			written.push({ method, args });
		});
	}
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** The one line written, parsed; it must be a single string argument. */
function theRecord(): Record<string, unknown> {
	expect(written, "exactly one console line").toHaveLength(1);
	const [line] = written;
	expect(line?.args, "one argument").toHaveLength(1);
	expect(typeof line?.args[0], "a string").toBe("string");
	return JSON.parse(String(line?.args[0])) as Record<string, unknown>;
}

function withCause(name: string, cause: unknown): Error {
	return Object.assign(
		new Error("Failed query: select 1 where a = $1\nparams: ada@example.com", { cause }),
		{
			name,
		},
	);
}

/** Case, level, message, other arguments, the record's fields after `message` and `level`. */
const ROWS: [string, Level, string, unknown[], Record<string, string>][] = [
	[
		"an internal server error",
		"error",
		"INTERNAL_SERVER_ERROR",
		[withCause("Error", { code: "23505" })],
		{ text: "INTERNAL_SERVER_ERROR", errorName: "Error", errorCode: "23505" },
	],
	["a failed query as the message", "error", "Failed query: x\nparams: y", [], { text: "" }],
	[
		"a second line and an object",
		"warn",
		"line one\nline two",
		[{ email: "ada@example.com" }],
		{ text: "line one" },
	],
	// Further positions the rule decides.
	[
		"text before a failed query",
		"error",
		"wrapped: Failed query: x\nparams: y",
		[],
		{ text: "wrapped: " },
	],
	[
		"a failed query on a later line",
		"error",
		"first\nFailed query: x\nparams: y",
		[],
		{ text: "first" },
	],
	["a failed query with no space after the colon", "error", "Failed query:x", [], { text: "" }],
	["a CRLF line break", "warn", "line one\r\nline two", [], { text: "line one" }],
	["a lone CR", "warn", "line one\rline two", [], { text: "line one" }],
	["an empty message", "warn", "", [], { text: "" }],
	[
		"strings and objects among the arguments are dropped",
		"error",
		"m",
		["Failed query: x\nparams: y", { token: "t" }, 42, null, undefined],
		{ text: "m" },
	],
	[
		"the first Error among the arguments",
		"error",
		"m",
		[
			{ a: 1 },
			new TypeError("t", { cause: { code: "08006" } }),
			new RangeError("r", { cause: { code: "23505" } }),
		],
		{ text: "m", errorName: "TypeError", errorCode: "08006" },
	],
	[
		"a Drizzle error: its message never",
		"error",
		"DrizzleQueryError",
		[withCause("DrizzleQueryError", { code: "08006", message: "params: ada@example.com" })],
		{ text: "DrizzleQueryError", errorName: "DrizzleQueryError", errorCode: "08006" },
	],
	["an Error without a cause", "error", "m", [new Error("x")], { text: "m", errorName: "Error" }],
	[
		"a cause without a code",
		"error",
		"m",
		[withCause("Error", new Error("c"))],
		{ text: "m", errorName: "Error" },
	],
	[
		"a numeric code",
		"error",
		"m",
		[withCause("Error", { code: 23505 })],
		{ text: "m", errorName: "Error" },
	],
	[
		"a cause that is a string",
		"error",
		"m",
		[withCause("Error", "23505")],
		{ text: "m", errorName: "Error" },
	],
	["a null cause", "error", "m", [withCause("Error", null)], { text: "m", errorName: "Error" }],
	[
		"a code on the error itself, not its cause",
		"error",
		"m",
		[Object.assign(new Error("x"), { code: "23505" })],
		{ text: "m", errorName: "Error" },
	],
	// `errorName` follows `logUnhandledError`'s name: the own non-empty name unless
	// it is "Error", else the class's name, else "Error".
	[
		"a name that is not a string gives the class's name",
		"error",
		"m",
		[Object.assign(new RangeError("x"), { name: 42 })],
		{ text: "m", errorName: "RangeError" },
	],
	[
		"an empty name gives the class's name",
		"error",
		"m",
		[Object.assign(new TypeError("x"), { name: "" })],
		{ text: "m", errorName: "TypeError" },
	],
	[
		"a subclass that leaves the inherited Error gives its class's name",
		"error",
		"m",
		[new (class AuthStoreError extends Error {})("x")],
		{ text: "m", errorName: "AuthStoreError" },
	],
	[
		"an own Error on a subclass gives its class's name",
		"error",
		"m",
		[Object.assign(new (class AuthStoreError extends Error {})("x"), { name: "Error" })],
		{ text: "m", errorName: "AuthStoreError" },
	],
	[
		"a class without a name gives Error",
		"error",
		"m",
		[new ((() => class extends Error {})())("x")],
		{ text: "m", errorName: "Error" },
	],
	[
		"a name that holds a failed query",
		"error",
		"m",
		[Object.assign(new Error("x"), { name: "Failed query: x\nparams: y" })],
		{ text: "m", errorName: "Failed query: x\nparams: [redacted]" },
	],
	[
		"a code that holds a failed query",
		"error",
		"m",
		[withCause("Error", { code: "Failed query: x\nparams: y" })],
		{ text: "m", errorName: "Error", errorCode: "Failed query: x\nparams: [redacted]" },
	],
];

describe("Better Auth's logger writes one auth_log line", () => {
	it.each(ROWS)("%s", (_case, level, message, args, fields) => {
		logger[level](message, ...args);

		expect(theRecord()).toEqual({ message: "auth_log", level, ...fields });
	});

	it.each([
		["error", "error"],
		["warn", "warn"],
	] as const)("a %s goes to console.%s", (level, method) => {
		logger[level]("m");

		expect(written.map((w) => w.method)).toEqual([method]);
	});

	it("never throws: a name or a cause whose getter throws, a revoked Proxy", () => {
		const throwing = new TypeError("x");
		Object.defineProperty(throwing, "name", {
			get() {
				throw new Error("name getter");
			},
		});
		Object.defineProperty(throwing, "cause", {
			get() {
				throw new Error("cause getter");
			},
		});
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();

		logger.error("m", proxy, throwing);

		expect(theRecord()).toEqual({
			message: "auth_log",
			level: "error",
			text: "m",
			errorName: "TypeError",
		});
	});

	it("never throws: a name and a constructor whose getters throw give Error", () => {
		const throwing = new TypeError("x");
		for (const key of ["name", "constructor"]) {
			Object.defineProperty(throwing, key, {
				get() {
					throw new Error(`${key} getter`);
				},
			});
		}

		logger.error("m", throwing);

		expect(theRecord()).toEqual({
			message: "auth_log",
			level: "error",
			text: "m",
			errorName: "Error",
		});
	});

	it("keeps Better Auth's default level: info, success and debug are not written", () => {
		logger.info("info");
		logger.success("success");
		logger.debug("debug");

		expect(written).toEqual([]);
	});

	it.each(["info", "debug"])(
		"an %s event, were the level lowered, goes to console.log",
		(level) => {
			logAuthEvent(level, "line one\nline two", { email: "ada@example.com" });

			expect(written.map((w) => w.method)).toEqual(["log"]);
			expect(theRecord()).toEqual({ message: "auth_log", level, text: "line one" });
		},
	);
});
