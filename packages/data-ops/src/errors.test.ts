import { readFileSync } from "node:fs";
import { z } from "zod";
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
	validationError,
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

	it("has no field key when none was given", () => {
		const err = new AppError("Client not found", "NOT_FOUND", 404);

		expect(err.field).toBeUndefined();
		expect("field" in err).toBe(false);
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
 * The one mapping from a Zod failure to the error body (#72, point 5): the
 * first issue's own message, and its path joined by "." as the field.
 */
describe("validationError", () => {
	function failureOf(schema: z.ZodType, input: unknown): z.ZodError {
		const result = schema.safeParse(input);
		if (result.success) throw new Error("expected the input to fail its schema");
		return result.error;
	}

	it("answers 400 VALIDATION with the first issue's message, not Zod's error.message", () => {
		const schema = z.object({
			name: z.string().min(1, "Name is required"),
			email: z.email("Invalid email format"),
		});
		const zodError = failureOf(schema, { name: "", email: "x" });

		const err = validationError(zodError);

		expect(zodError.issues).toHaveLength(2);
		expect(err).toBeInstanceOf(AppError);
		expect(err).toMatchObject({
			message: "Name is required",
			code: "VALIDATION",
			status: 400,
			field: "name",
		});
		expect(err.message).not.toBe(zodError.message);
		expect(err.message).not.toBe(z.prettifyError(zodError));
	});

	it("joins a nested schema's path with '.'", () => {
		const schema = z.object({
			address: z.object({ zip: z.string().length(5, "Zip has 5 digits") }),
		});

		const err = validationError(failureOf(schema, { address: { zip: "1" } }));

		expect(err.message).toBe("Zip has 5 digits");
		expect(err.field).toBe("address.zip");
	});

	it("joins a numeric segment the same way", () => {
		const schema = z.object({
			items: z.array(z.object({ name: z.string().min(1, "Name is required") })),
		});

		const err = validationError(failureOf(schema, { items: [{ name: "" }] }));

		expect(err.field).toBe("items.0.name");
	});

	it("leaves field out of the object when the path is empty", () => {
		const schema = z.object({ name: z.string().optional() }).refine((data) => data.name, {
			error: "At least one field required",
		});

		const err = validationError(failureOf(schema, {}));

		expect(err.message).toBe("At least one field required");
		expect(Object.hasOwn(err, "field")).toBe(false);
		expect("field" in err).toBe(false);
	});

	it("answers Zod's generic message with no field for an error without issues", () => {
		const err = validationError(new z.ZodError([]));

		expect(err).toMatchObject({ message: "Invalid input", code: "VALIDATION", status: 400 });
		expect("field" in err).toBe(false);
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

	it.each([
		"DATABASE_PASSWORD",
		"DATABASE_USERNAME",
		"API_TOKEN",
		"BETTER_AUTH_SECRET",
		"DATA_SERVICE_API_TOKEN",
	])("redacts the value of %s in the message and the stack", (key) => {
		const secret = "s3cret-value-1234";
		const error = new Error(`connect failed with ${secret}`);

		logUnhandledError({ ...context, env: { [key]: secret }, error });

		const record = onlyRecord();
		expect(record.error.message).toBe("connect failed with [redacted]");
		expect(record.error.stack).toContain("[redacted]");
		expect(JSON.stringify(record)).not.toContain(secret);
	});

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

	/**
	 * The rule (#73, round 1): whatever is thrown, the logger writes exactly one
	 * record that parses, with `name` and `message` strings, `stack` a string or
	 * absent, and every secret redacted, and it never throws itself. A field
	 * that is not a string is logged as `String(value)`; one that cannot be read
	 * as `[unreadable]`, one that cannot be converted as `[unprintable]`; a
	 * `stack` that is not a string is left out.
	 */
	describe("whatever is thrown, writes one safe record and never throws", () => {
		const SECRET = "12345678";
		const UNREADABLE = Symbol("a getter that throws");

		/** Every value a field of a thrown `Error` can hold at runtime. */
		const FORMS: [string, unknown][] = [
			["undefined", undefined],
			["null", null],
			["a number", 42],
			["a bigint", 10n],
			["a symbol", Symbol("s")],
			["an object", { a: 1 }],
			["an array", [1, 2]],
			["an object String() cannot convert", Object.create(null)],
			["a string holding the secret", `leaked ${SECRET}`],
			["a getter that throws", UNREADABLE],
		];
		const FIELDS = ["name", "message", "stack"] as const;

		function errorWith(field: (typeof FIELDS)[number], form: unknown): Error {
			const error = new Error(`failed with ${SECRET}`);
			Object.defineProperty(
				error,
				field,
				form === UNREADABLE
					? {
							configurable: true,
							get() {
								throw new Error(`unreadable ${SECRET}`);
							},
						}
					: { configurable: true, writable: true, value: form },
			);
			return error;
		}

		function revokedProxy(): unknown {
			const { proxy, revoke } = Proxy.revocable(new Error(`revoked ${SECRET}`), {});
			revoke();
			return proxy;
		}

		/** Whole thrown values, `Error` or not. */
		const WHOLE: [string, () => unknown][] = [
			["a revoked Proxy (instanceof throws)", revokedProxy],
			[
				"a Proxy whose getPrototypeOf trap throws",
				() =>
					new Proxy(new Error(`x ${SECRET}`), {
						getPrototypeOf() {
							throw new Error("trap");
						},
					}),
			],
			[
				"a Proxy of an Error whose get trap throws",
				() =>
					new Proxy(new Error(`x ${SECRET}`), {
						get() {
							throw new Error("trap");
						},
					}),
			],
			["a DOMException", () => new DOMException(`aborted ${SECRET}`, "AbortError")],
			["an AggregateError", () => new AggregateError([new Error("a")], `many ${SECRET}`)],
			["an Error subclass", () => new InvariantError(`not initialised ${SECRET}`)],
			["undefined", () => undefined],
			["a bigint", () => 10n],
			["a symbol", () => Symbol(SECRET)],
			["a function", () => () => SECRET],
			["Object.create(null)", () => Object.create(null)],
			[
				"an object whose toString and valueOf throw",
				() => ({
					toString() {
						throw new Error("no");
					},
					valueOf() {
						throw new Error("no");
					},
				}),
			],
			[
				"an object whose Symbol.toPrimitive throws",
				() => ({
					[Symbol.toPrimitive]() {
						throw new Error("no");
					},
				}),
			],
			["a string holding the secret", () => `leaked ${SECRET}`],
		];

		const CASES: [string, () => unknown][] = [
			...FIELDS.flatMap((field) =>
				FORMS.map(([form, value]): [string, () => unknown] => [
					`an Error whose ${field} is ${form}`,
					() => errorWith(field, value),
				]),
			),
			...WHOLE,
		];

		describe.each([
			["no secret set", {}],
			["a secret set", { API_TOKEN: SECRET }],
		])("with %s", (envName, env) => {
			it.each(CASES)("%s", (_case, makeError) => {
				expect(() => logUnhandledError({ ...context, env, error: makeError() })).not.toThrow();

				const line = onlyRecordLine();
				const record = JSON.parse(line) as { error: Record<string, unknown> };
				expect(typeof record.error.name).toBe("string");
				expect(typeof record.error.message).toBe("string");
				expect(["string", "undefined"]).toContain(typeof record.error.stack);
				if (envName === "a secret set") expect(line).not.toContain(SECRET);
			});
		});

		function onlyRecordLine(): string {
			expect(logged, "exactly one record").toHaveLength(1);
			const args = logged[0] ?? [];
			expect(args, "one argument").toHaveLength(1);
			expect(typeof args[0], "a JSON string").toBe("string");
			return args[0] as string;
		}

		it.each([
			["message", { a: 1 }, "message", "[object Object]"],
			["message", undefined, "message", "undefined"],
			["message", 10n, "message", "10"],
			["name", Symbol("s"), "name", "Symbol(s)"],
			["name", Object.create(null), "name", "[object Object]"],
			["message", UNREADABLE, "message", "[unreadable]"],
		] as const)("logs a %s of %o as String(value)", (field, form, key, expected) => {
			logUnhandledError({ ...context, error: errorWith(field, form) });

			expect(onlyRecord().error[key]).toBe(expected);
		});

		it("leaves out a stack that is not a string", () => {
			logUnhandledError({ ...context, error: errorWith("stack", { frames: [] }) });

			expect(onlyRecord().error).not.toHaveProperty("stack");
		});

		it("logs a value it can neither read nor convert as [unprintable]", () => {
			logUnhandledError({ ...context, error: revokedProxy() });

			expect(onlyRecord().error).toEqual({ name: "NonError", message: "[unprintable]" });
		});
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
