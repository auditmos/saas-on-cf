import { readFileSync } from "node:fs";
import {
	AppError,
	codeForStatus,
	type ErrorCode,
	ErrorResponseSchema,
	InvariantError,
	isUniqueViolation,
	logUnhandledError,
	type Result,
	unwrap,
} from "./errors";

/**
 * The contract's status table (#72, point 2). Every row is a status a test can
 * name; the 4xx and 5xx ranges are probed at both ends.
 */
describe("codeForStatus", () => {
	it.each([
		[400, "VALIDATION"],
		[401, "UNAUTHORIZED"],
		[403, "FORBIDDEN"],
		[404, "NOT_FOUND"],
		[409, "CONFLICT"],
		[429, "RATE_LIMITED"],
		[402, "BAD_REQUEST"],
		[405, "BAD_REQUEST"],
		[418, "BAD_REQUEST"],
		[499, "BAD_REQUEST"],
		[500, "INTERNAL"],
		[503, "INTERNAL"],
		[599, "INTERNAL"],
	] satisfies [number, ErrorCode][])("maps %i to %s", (status, code) => {
		expect(codeForStatus(status)).toBe(code);
	});

	// Only a client error has a client-error code; anything else reaching an
	// error renderer is unexpected.
	it.each([0, 200, 302, 399, 600])("maps a status outside 4xx (%i) to INTERNAL", (status) => {
		expect(codeForStatus(status)).toBe("INTERNAL");
	});
});

describe("AppError", () => {
	it("carries the message, code, status and field it was built with", () => {
		const err = new AppError("Email already exists", "CONFLICT", 409, "email");

		expect(err).toBeInstanceOf(Error);
		expect(err).toMatchObject({
			name: "AppError",
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
		});
	});

	it("has no field when none was given", () => {
		expect(new AppError("Client not found", "NOT_FOUND", 404).field).toBeUndefined();
	});

	it("accepts the domain code NOT_APPROVED", () => {
		expect(new AppError("Account pending approval", "NOT_APPROVED", 403).code).toBe("NOT_APPROVED");
	});
});

describe("InvariantError", () => {
	it("is an Error but not an AppError, so the renderer treats it as unexpected", () => {
		const err = new InvariantError("database not initialised");

		expect(err).toBeInstanceOf(Error);
		expect(err).not.toBeInstanceOf(AppError);
		expect(err).toMatchObject({ name: "InvariantError", message: "database not initialised" });
	});
});

describe("unwrap", () => {
	it("returns the data of a successful result", () => {
		const result: Result<{ id: string }> = { ok: true, data: { id: "c-1" } };
		expect(unwrap(result)).toEqual({ id: "c-1" });
	});

	it("throws the AppError of a failed result, unchanged", () => {
		const error = new AppError("Client not found", "NOT_FOUND", 404);
		const result: Result<{ id: string }> = { ok: false, error };

		expect(() => unwrap(result)).toThrow(error);
	});
});

/**
 * The browser imports this module (`lib/api-client.ts` reads
 * `ErrorResponseSchema`), so it may pull in nothing but zod: no driver, no
 * node built-in, no other data-ops module.
 */
describe("errors.ts dependencies", () => {
	it("imports only from zod", () => {
		const source = readFileSync(`${import.meta.dirname}/errors.ts`, "utf8");
		const specifiers = [
			...source.matchAll(/\bfrom\s+["']([^"']+)["']/g),
			...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g),
			...source.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
		].map((m) => m[1]);

		expect(specifiers.length, "the schema needs zod").toBeGreaterThan(0);
		expect(specifiers.filter((s) => s !== "zod")).toEqual([]);
	});
});

/** The body every data-service error answers (#72, point 1). */
describe("ErrorResponseSchema", () => {
	it("reads error, code and requestId", () => {
		const body = { error: "Client not found", code: "NOT_FOUND", requestId: "req-1" };
		expect(ErrorResponseSchema.parse(body)).toEqual(body);
	});

	it("reads the field at fault when there is one", () => {
		const body = {
			error: "Email already exists",
			code: "CONFLICT",
			field: "email",
			requestId: "req-1",
		};
		expect(ErrorResponseSchema.parse(body)).toEqual(body);
	});

	it("accepts the extra fields of a prepared body, such as retryAfter", () => {
		const body = {
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: 60,
			requestId: "req-1",
		};
		expect(ErrorResponseSchema.safeParse(body).success).toBe(true);
	});

	it.each([
		["error", { code: "NOT_FOUND", requestId: "req-1" }],
		["code", { error: "Client not found", requestId: "req-1" }],
		["requestId", { error: "Client not found", code: "NOT_FOUND" }],
	])("rejects a body without %s", (_missing, body) => {
		expect(ErrorResponseSchema.safeParse(body).success).toBe(false);
	});

	it("rejects a body whose error is not a string, like zValidator's default 400", () => {
		const body = { error: { issues: [] }, code: "VALIDATION", requestId: "req-1" };
		expect(ErrorResponseSchema.safeParse(body).success).toBe(false);
	});

	it("rejects a body that is not an object", () => {
		expect(ErrorResponseSchema.safeParse("<html>Bad gateway</html>").success).toBe(false);
		expect(ErrorResponseSchema.safeParse(null).success).toBe(false);
	});
});

/**
 * Contract point 6: one record per unexpected error, written as a JSON string,
 * with the values of secret env vars (8+ characters) replaced.
 */
describe("logUnhandledError", () => {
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

	const context = { requestId: "req-9", method: "GET", route: "/clients/:id", env: {} };

	/** The one record written, parsed back from the string it was logged as. */
	function onlyRecord(): Record<string, unknown> & { error: Record<string, unknown> } {
		expect(logged, "exactly one record").toHaveLength(1);
		const args = logged[0] ?? [];
		expect(args, "one argument").toHaveLength(1);
		expect(typeof args[0], "a JSON string").toBe("string");
		return JSON.parse(args[0] as string);
	}

	it("writes the contract's record as one JSON string", () => {
		const error = new Error("the database went away");

		logUnhandledError({ ...context, error });

		expect(onlyRecord()).toEqual({
			message: "unhandled_error",
			requestId: "req-9",
			method: "GET",
			route: "/clients/:id",
			error: { name: "Error", message: "the database went away", stack: error.stack },
		});
	});

	it("keeps the name of an Error subclass", () => {
		logUnhandledError({ ...context, error: new InvariantError("not initialised") });

		expect(onlyRecord().error.name).toBe("InvariantError");
	});

	it.each(["DATABASE_PASSWORD", "DATABASE_USERNAME", "API_TOKEN", "BETTER_AUTH_SECRET"])(
		"redacts the value of %s in the message and the stack",
		(key) => {
			const secret = "s3cret-value-1234";
			const error = new Error(`connect failed with ${secret}`);

			logUnhandledError({ ...context, env: { [key]: secret }, error });

			const record = onlyRecord();
			expect(record.error.message).toBe("connect failed with [redacted]");
			expect(record.error.stack).toContain("[redacted]");
			expect(JSON.stringify(record)).not.toContain(secret);
		},
	);

	it("redacts a secret of exactly 8 characters", () => {
		logUnhandledError({
			...context,
			env: { API_TOKEN: "abcd1234" },
			error: new Error("token abcd1234"),
		});

		expect(onlyRecord().error.message).toBe("token [redacted]");
	});

	it("leaves a 7-character value alone: it would match too much unrelated text", () => {
		logUnhandledError({ ...context, env: { API_TOKEN: "abc1234" }, error: new Error("abc1234") });

		expect(onlyRecord().error.message).toBe("abc1234");
	});

	it("redacts no env var outside the secret list", () => {
		logUnhandledError({
			...context,
			env: { DATABASE_HOST: "ep-cool-host.neon.tech" },
			error: new Error("cannot reach ep-cool-host.neon.tech"),
		});

		expect(onlyRecord().error.message).toBe("cannot reach ep-cool-host.neon.tech");
	});

	it.each([
		["a string", "boom", "boom"],
		["a number", 42, "42"],
		["null", null, "null"],
		["an object", { reason: "x" }, "[object Object]"],
	])("logs a thrown %s with String(value) as its message", (_kind, value, message) => {
		logUnhandledError({ ...context, error: value });

		expect(onlyRecord().error).toEqual({ name: "NonError", message });
	});

	it("does not throw for a value String() cannot convert", () => {
		expect(() =>
			logUnhandledError({ ...context, error: Object.create(null) as unknown }),
		).not.toThrow();
		expect(onlyRecord().error).toEqual({ name: "NonError", message: "[object Object]" });
	});

	it("redacts a secret inside a non-Error value too", () => {
		logUnhandledError({
			...context,
			env: { DATABASE_PASSWORD: "npg_secret_pw" },
			error: "auth failed for npg_secret_pw",
		});

		expect(onlyRecord().error.message).toBe("auth failed for [redacted]");
	});

	it("redacts nothing when env is not an object", () => {
		logUnhandledError({ ...context, env: undefined, error: new Error("boom") });

		expect(onlyRecord().error.message).toBe("boom");
	});
});

describe("isUniqueViolation", () => {
	it("returns true for a DrizzleQueryError-shape with cause.code 23505", () => {
		const cause = Object.assign(new Error("duplicate key value violates unique constraint"), {
			code: "23505",
		});
		const error = new Error("Failed query: insert into ...", { cause });

		expect(isUniqueViolation(error)).toBe(true);
	});

	it("returns false when cause.code is a different pg error code", () => {
		const cause = Object.assign(new Error("foreign key violation"), { code: "23503" });
		const error = new Error("Failed query", { cause });

		expect(isUniqueViolation(error)).toBe(false);
	});

	it("returns false when the error has no cause", () => {
		expect(isUniqueViolation(new Error("Failed query"))).toBe(false);
	});

	it("returns false when cause is not an Error instance", () => {
		const error = new Error("Failed query", { cause: "raw string cause" });
		expect(isUniqueViolation(error)).toBe(false);
	});

	it("returns false for non-Error inputs", () => {
		expect(isUniqueViolation(null)).toBe(false);
		expect(isUniqueViolation(undefined)).toBe(false);
		expect(isUniqueViolation("23505")).toBe(false);
		expect(isUniqueViolation({ cause: { code: "23505" } })).toBe(false);
	});
});
