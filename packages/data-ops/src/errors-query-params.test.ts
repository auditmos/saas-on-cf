import { logUnhandledError } from "./errors";

/**
 * The query-parameter rule (#88): no query parameter reaches a log line. A
 * failed Drizzle query's message is `Failed query: <SQL>\nparams: <values>`. In
 * any logged text holding `Failed query: ` followed by `\nparams: `, everything
 * after the first such `params: ` is `[redacted]`; the SQL stays. A stack keeps
 * its frames: each verbatim occurrence of the message loses only its own
 * parameters. A stack without the message verbatim loses everything after
 * `params: `.
 */
describe("logUnhandledError redacts every query parameter", () => {
	let logged: unknown[] = [];

	beforeEach(() => {
		logged = [];
		vi.spyOn(console, "error").mockImplementation((line: unknown) => {
			logged.push(line);
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	type LoggedError = { name: string; message: string; stack?: string };

	function logAndRead(error: unknown, env: Record<string, string> = {}): LoggedError {
		logUnhandledError({ requestId: "req-1", method: "GET", route: "/clients/:id", env, error });
		expect(logged, "exactly one record").toHaveLength(1);
		return (JSON.parse(String(logged[0])) as { error: LoggedError }).error;
	}

	const FRAME_LIKE = "Failed query: select 1 where a = $1\nparams: a,b\n    at fake (x.ts:1:1)";

	/** Case, logged text, what the log holds. The issue's table comes first. */
	const ROWS: [string, string, string][] = [
		[
			"a failed query",
			"Failed query: select 1 where a = $1\nparams: ada@example.com",
			"Failed query: select 1 where a = $1\nparams: [redacted]",
		],
		[
			"parameters that look like a stack frame",
			FRAME_LIKE,
			"Failed query: select 1 where a = $1\nparams: [redacted]",
		],
		[
			"a failed query after other text",
			"wrapped: Failed query: x\nparams: y",
			"wrapped: Failed query: x\nparams: [redacted]",
		],
		["no failed query", "no params: here", "no params: here"],
		// Further positions the rule decides.
		["params with no failed query", "a\nparams: y", "a\nparams: y"],
		[
			"params only before the failed query",
			"a\nparams: y Failed query: x",
			"a\nparams: y Failed query: x",
		],
		[
			"a failed query without a params line",
			"Failed query: x params: y",
			"Failed query: x params: y",
		],
		["empty parameters", "Failed query: x\nparams: ", "Failed query: x\nparams: [redacted]"],
		[
			"params before and after",
			"a\nparams: 1 Failed query: x\nparams: 2",
			"a\nparams: 1 Failed query: x\nparams: [redacted]",
		],
		[
			"two failed queries",
			"Failed query: a\nparams: 1 Failed query: b\nparams: 2",
			"Failed query: a\nparams: [redacted]",
		],
		[
			"a second params line inside the parameters",
			"Failed query: x\nparams: 1\nparams: 2",
			"Failed query: x\nparams: [redacted]",
		],
		["a CRLF line break", "Failed query: x\r\nparams: y", "Failed query: x\r\nparams: [redacted]"],
		[
			"the whole text after a prefix",
			"Error: Failed query: x\nparams: y",
			"Error: Failed query: x\nparams: [redacted]",
		],
	];

	/** Every place a logged text comes from: what is thrown, and where its text lands. */
	const FIELDS: [string, (input: string) => unknown, (logged: LoggedError) => unknown][] = [
		["error.message", (input) => new Error(input), (e) => e.message],
		["error.name", (input) => Object.assign(new Error("x"), { name: input }), (e) => e.name],
		["error.stack", (input) => Object.assign(new Error("x"), { stack: input }), (e) => e.stack],
		["a thrown string", (input) => input, (e) => (e.name === "NonError" ? e.message : e)],
	];

	describe.each(FIELDS)("in %s", (_field, thrown, text) => {
		it.each(ROWS)("%s", (_case, input, expected) => {
			expect(text(logAndRead(thrown(input)))).toBe(expected);
		});
	});

	describe("a stack keeps its frames", () => {
		const FIRST_TWO: [string, string, string][] = [
			[
				"a failed query",
				"Failed query: select 1 where a = $1\nparams: ada@example.com",
				"ada@example.com",
			],
			["parameters that look like a stack frame", FRAME_LIKE, "a,b"],
		];

		it.each(FIRST_TWO)("%s: the stack holds no parameter", (_case, message, parameter) => {
			const error = new Error(message);
			const original = String(error.stack);
			const frames = original.slice(original.indexOf(message) + message.length);
			expect(frames, "V8 wrote real frames after the message").toMatch(/^\n {4}at /);

			const stack = String(logAndRead(error).stack);

			expect(stack).toBe(`Error: Failed query: select 1 where a = $1\nparams: [redacted]${frames}`);
			expect(stack).not.toContain(parameter);
			expect(stack).not.toContain("at fake (x.ts:1:1)");
		});

		it("every verbatim occurrence of the message loses its parameters", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nError: ${message}\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nError: Failed query: x\nparams: [redacted]\n    at g (b.ts:2:2)",
			);
		});

		it("without the message verbatim, everything after params: goes", () => {
			const stack = "Error: other text\nFailed query: x\nparams: y\n    at f (a.ts:1:1)";

			expect(
				logAndRead(Object.assign(new Error("Failed query: x\nparams: z"), { stack })).stack,
			).toBe("Error: other text\nFailed query: x\nparams: [redacted]");
		});

		it("a failed query beside the message in the stack loses everything after its params", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nCaused by: Failed query: q\nparams: secret\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nCaused by: Failed query: q\nparams: [redacted]",
			);
		});

		it("a params line after the message counts: the message held a failed query", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at f (a.ts:1:1)\nparams: z\n    at g (b.ts:2:2)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at f (a.ts:1:1)\nparams: [redacted]",
			);
		});

		it("a failed query before the message in the stack loses everything after its params", () => {
			const message = "Failed query: x\nparams: y";
			const stack = `Failed query: q\nparams: secret\nError: ${message}\n    at f (a.ts:1:1)`;

			expect(logAndRead(Object.assign(new Error(message), { stack })).stack).toBe(
				"Failed query: q\nparams: [redacted]",
			);
		});

		it("a message without a failed query leaves the stack to the general rule", () => {
			const stack = "Error: plain\n    at f (a.ts:1:1)";

			expect(logAndRead(Object.assign(new Error("plain"), { stack })).stack).toBe(stack);
		});
	});

	describe("together with secret redaction", () => {
		it("a secret among the parameters becomes one [redacted]", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };

			expect(logAndRead(new Error("Failed query: x\nparams: abcdefgh"), env).message).toBe(
				"Failed query: x\nparams: [redacted]",
			);
		});

		it("a secret in the SQL is redacted as before; the parameters too", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };

			expect(logAndRead(new Error("Failed query: abcdefgh\nparams: y"), env).message).toBe(
				"Failed query: [redacted]\nparams: [redacted]",
			);
		});

		it("a secret across the params line joins the parameters' [redacted]", () => {
			const env = { DATABASE_PASSWORD: "x\nparams: y" };

			expect(logAndRead(new Error("Failed query: x\nparams: y,z"), env).message).toBe(
				"Failed query: [redacted]",
			);
		});

		it("a secret that only touches the parameters stays a [redacted] of its own", () => {
			const env = { DATABASE_PASSWORD: "x\nparams: " };

			expect(logAndRead(new Error("Failed query: x\nparams: y"), env).message).toBe(
				"Failed query: [redacted][redacted]",
			);
		});

		it("in a stack, the frames stay and the secret goes", () => {
			const env = { DATABASE_PASSWORD: "abcdefgh" };
			const message = "Failed query: x\nparams: y";
			const stack = `Error: ${message}\n    at abcdefgh (a.ts:1:1)`;

			expect(logAndRead(Object.assign(new Error(message), { stack }), env).stack).toBe(
				"Error: Failed query: x\nparams: [redacted]\n    at [redacted] (a.ts:1:1)",
			);
		});
	});
});
