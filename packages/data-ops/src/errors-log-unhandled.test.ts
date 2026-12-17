import { InvariantError, logHealthCheckFailure, logUnhandledError } from "./errors";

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
		"DATABASE_HOST",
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
			env: { ALLOWED_ORIGINS: "https://app.example.com" },
			error: new Error("origin https://app.example.com refused"),
		});

		expect(onlyRecord().error.message).toBe("origin https://app.example.com refused");
	});

	/**
	 * `name` is the error's own; where that says nothing (not a non-empty string,
	 * or the "Error" a subclass such as Hono's `HTTPException` inherits), its
	 * class's name; "Error" when the class has no usable name either.
	 */
	describe("the logged name", () => {
		class HTTPException extends Error {}

		function withName(error: Error, name: unknown): Error {
			Object.defineProperty(error, "name", { configurable: true, writable: true, value: name });
			return error;
		}

		function unreadableName(error: Error): Error {
			Object.defineProperty(error, "name", {
				get() {
					throw new Error("no name");
				},
			});
			return error;
		}

		function withConstructor(error: Error, errorClass: unknown): Error {
			Object.defineProperty(error, "constructor", { configurable: true, value: errorClass });
			return error;
		}

		const subclass = () => new HTTPException("x");

		it.each<[string, string, () => unknown]>([
			["a subclass that leaves the inherited Error", "HTTPException", subclass],
			["an own name", "UpstreamError", () => withName(subclass(), "UpstreamError")],
			["an empty name", "HTTPException", () => withName(subclass(), "")],
			["a number as name", "HTTPException", () => withName(subclass(), 42)],
			["a symbol as name", "HTTPException", () => withName(subclass(), Symbol("s"))],
			[
				"Object.create(null) as name",
				"HTTPException",
				() => withName(subclass(), Object.create(null)),
			],
			["a name whose getter throws", "HTTPException", () => unreadableName(subclass())],
			["a plain Error", "Error", () => new Error("x")],
			["a class without a name", "Error", () => withConstructor(new Error("x"), class {})],
			["a constructor that is not a function", "Error", () => withConstructor(new Error("x"), 1)],
			[
				"no name and no class",
				"Error",
				() => withConstructor(withName(new Error("x"), ""), undefined),
			],
		])("%s → %s", (_case, name, thrown) => {
			logUnhandledError({ ...context, error: thrown() });

			expect(onlyRecord().error.name).toBe(name);
		});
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
	 * record that parses, with `name` and `message` strings, `stack` a non-empty
	 * string or absent, and every secret redacted, and it never throws itself. A field
	 * that is not a string is logged as `String(value)`; one that cannot be read
	 * as `[unreadable]`, one that cannot be converted as `[unprintable]`; a
	 * `stack` that is not a non-empty string is left out.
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
			["message", UNREADABLE, "message", "[unreadable]"],
		] as const)("logs a %s of %o as String(value)", (field, form, key, expected) => {
			logUnhandledError({ ...context, error: errorWith(field, form) });

			expect(onlyRecord().error[key]).toBe(expected);
		});

		it("leaves out a stack that is not a string", () => {
			logUnhandledError({ ...context, error: errorWith("stack", { frames: [] }) });

			expect(onlyRecord().error).not.toHaveProperty("stack");
		});

		it("leaves out a stack that is the empty string", () => {
			logUnhandledError({ ...context, error: errorWith("stack", "") });

			expect(onlyRecord().error).not.toHaveProperty("stack");
		});

		it("logs a value it can neither read nor convert as [unprintable]", () => {
			logUnhandledError({ ...context, error: revokedProxy() });

			expect(onlyRecord().error).toEqual({ name: "NonError", message: "[unprintable]" });
		});
	});
});

describe("logHealthCheckFailure", () => {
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

	it("writes one JSON line, its error described and redacted as the unhandled_error record's", () => {
		const error = new TypeError("connect failed for 12345678");

		logHealthCheckFailure({ check: "dataServiceBinding", error, env: { API_TOKEN: "12345678" } });

		expect(logged).toHaveLength(1);
		expect(JSON.parse(logged[0]?.[0] as string)).toEqual({
			message: "health_check_failed",
			check: "dataServiceBinding",
			error: {
				name: "TypeError",
				message: "connect failed for [redacted]",
				stack: error.stack?.replace("12345678", "[redacted]"),
			},
		});
	});

	it("never throws, whatever was thrown", () => {
		const { proxy, revoke } = Proxy.revocable(new Error("x"), {});
		revoke();

		expect(() => logHealthCheckFailure({ check: "x", error: proxy, env: undefined })).not.toThrow();
		expect(JSON.parse(logged[0]?.[0] as string).error).toEqual({
			name: "NonError",
			message: "[unprintable]",
		});
	});
});
