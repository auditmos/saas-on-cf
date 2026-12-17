import { NeonDbError } from "@neondatabase/serverless";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { logHealthCheckFailure, logUnhandledError } from "./errors";

/**
 * Contract point 6, amended 2026-12-17 (A6): the record's `error.cause` is
 * `{ name, message, code? }`, one level deep and without a stack, so a failed
 * Drizzle query keeps the database's reason, which its own message lacks.
 */
const USERNAME = "neondb_owner_x9";
const PASSWORD = "p@ss/word-1234";
const context = { requestId: "req-9", method: "GET", route: "/clients/:id" };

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

/** The one line written, parsed back from the string it was logged as. */
function onlyLine(): { error: Record<string, unknown> } & Record<string, unknown> {
	expect(logged, "exactly one line").toHaveLength(1);
	const args = logged[0] ?? [];
	expect(args, "one argument").toHaveLength(1);
	expect(typeof args[0], "a JSON string").toBe("string");
	return JSON.parse(args[0] as string);
}

function neonError(message: string, code?: string): NeonDbError {
	const error = new NeonDbError(message);
	error.code = code;
	return error;
}

function errorWithCause(cause: unknown): Error {
	return new Error("outer", { cause });
}

/** `errorWithCause`, its `cause` a getter that throws. */
function errorWithUnreadableCause(): Error {
	const error = new Error("outer");
	Object.defineProperty(error, "cause", {
		get() {
			throw new Error("unreadable");
		},
	});
	return error;
}

function causeOf(error: unknown, env: unknown = {}): unknown {
	logUnhandledError({ ...context, error, env });
	return onlyLine().error.cause;
}

describe("the record's error.cause", () => {
	it("keeps a failed query's database reason and its SQLSTATE, redacted", () => {
		const reason = `password authentication failed for user "${USERNAME}"`;
		const error = new DrizzleQueryError(
			"select * from clients where id = $1",
			["c-1"],
			neonError(reason, "28P01"),
		);

		logUnhandledError({
			...context,
			error,
			env: { DATABASE_USERNAME: USERNAME, DATABASE_PASSWORD: PASSWORD },
		});

		const line = onlyLine();
		expect(line.error.message).toBe(
			"Failed query: select * from clients where id = $1\nparams: [redacted]",
		);
		expect(line.error.cause).toEqual({
			name: "NeonDbError",
			message: 'password authentication failed for user "[redacted]"',
			code: "28P01",
		});
		expect(JSON.stringify(line)).not.toContain(USERNAME);
	});

	it("is left out when the error has no cause", () => {
		expect(onlyErrorKeys(new Error("no cause"))).toEqual(["name", "message", "stack"]);
	});

	it("is left out when the cause is undefined", () => {
		expect(onlyErrorKeys(errorWithCause(undefined))).toEqual(["name", "message", "stack"]);
	});

	function onlyErrorKeys(error: Error): string[] {
		logUnhandledError({ ...context, error, env: {} });
		return Object.keys(onlyLine().error);
	}

	it("is left out for a thrown non-Error, even one with a cause property", () => {
		logUnhandledError({ ...context, error: { cause: new Error("inner") }, env: {} });

		expect(onlyLine().error).toEqual({ name: "NonError", message: "[object Object]" });
	});

	it("is left out when reading the cause throws", () => {
		logUnhandledError({ ...context, error: errorWithUnreadableCause(), env: {} });

		expect(onlyLine().error).not.toHaveProperty("cause");
	});

	it("is one level deep, without a stack", () => {
		const inner = new Error("the socket closed");
		const cause = neonError("connection terminated", "08006");
		cause.cause = inner;

		expect(causeOf(errorWithCause(cause))).toEqual({
			name: "NeonDbError",
			message: "connection terminated",
			code: "08006",
		});
	});

	it("names a cause as the error is named: its constructor's name when its own is Error", () => {
		class DriverFailure extends Error {}

		expect(causeOf(errorWithCause(new DriverFailure("x")))).toEqual({
			name: "DriverFailure",
			message: "x",
		});
	});

	it.each([
		["a number", 23505],
		["undefined", undefined],
		["an object", { sqlstate: "23505" }],
	])("leaves out a code that is %s", (_case, code) => {
		const cause = Object.assign(new Error("x"), { code });

		expect(causeOf(errorWithCause(cause))).toEqual({ name: "Error", message: "x" });
	});

	it("logs a cause that is not an Error as NonError, its text redacted", () => {
		expect(
			causeOf(errorWithCause(`login ${USERNAME} refused`), { DATABASE_USERNAME: USERNAME }),
		).toEqual({ name: "NonError", message: "login [redacted] refused" });
	});

	it("redacts a secret in the cause's name and message, as written and percent-encoded", () => {
		const cause = new Error(`dial postgres://u:${encodeURIComponent(PASSWORD)}@h failed`);
		cause.name = `Failure${PASSWORD}`;

		expect(causeOf(errorWithCause(cause), { DATABASE_PASSWORD: PASSWORD })).toEqual({
			name: "Failure[redacted]",
			message: "dial postgres://u:[redacted]@h failed",
		});
	});

	it("redacts a failed query's parameters in the cause's message, the SQL kept", () => {
		const cause = new Error("Failed query: insert into t values ($1)\nparams: a@b.example");

		expect(causeOf(errorWithCause(cause))).toEqual({
			name: "Error",
			message: "Failed query: insert into t values ($1)\nparams: [redacted]",
		});
	});

	it("logs a cause's message whose getter throws as [unreadable]", () => {
		const cause = new Error("x");
		Object.defineProperty(cause, "message", {
			get() {
				throw new Error("no");
			},
		});

		expect(causeOf(errorWithCause(cause))).toEqual({ name: "Error", message: "[unreadable]" });
	});

	it("never throws for a cause it can neither read nor convert", () => {
		const { proxy, revoke } = Proxy.revocable(new Error("x"), {});
		revoke();

		let cause: unknown;
		expect(() => {
			cause = causeOf(errorWithCause(proxy));
		}).not.toThrow();
		expect(cause).toEqual({ name: "NonError", message: "[unprintable]" });
	});

	it("is the same in the health check's line", () => {
		const error = new DrizzleQueryError("select 1", [], neonError(`no user ${USERNAME}`, "28000"));

		logHealthCheckFailure({ check: "database", error, env: { DATABASE_USERNAME: USERNAME } });

		expect(onlyLine().error.cause).toEqual({
			name: "NeonDbError",
			message: "no user [redacted]",
			code: "28000",
		});
	});
});
