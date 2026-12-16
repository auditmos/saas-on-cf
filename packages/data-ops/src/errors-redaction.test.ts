import { logUnhandledError } from "./errors";

/**
 * The redaction rule (#81): every character of a logged text that belongs to a
 * literal occurrence of a secret value is redacted. Occurrences are found on
 * the original text, overlapping occurrences of one value included; those that
 * share at least one character become one `[redacted]`, those that only touch
 * stay separate. Encoded forms of a secret are out of scope.
 */
describe("logUnhandledError redacts every character of every secret", () => {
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

	function logAndRead(env: Record<string, string>, error: unknown): LoggedError {
		logUnhandledError({ requestId: "req-1", method: "GET", route: "/clients/:id", env, error });
		expect(logged, "exactly one record").toHaveLength(1);
		return (JSON.parse(String(logged[0])) as { error: LoggedError }).error;
	}

	/** The keys `undefined` leaves unset are left out of `env`. */
	function envOf(values: [string, string | undefined][]): Record<string, string> {
		const env: Record<string, string> = {};
		for (const [key, value] of values) if (value !== undefined) env[key] = value;
		return env;
	}

	/** Case, A, B, input, logged text; `undefined` is unset. The issue's table comes first. */
	const ROWS: [string, string | undefined, string | undefined, string, string][] = [
		["prefix", "abcdefgh", "abcdefgh-tail", "tok abcdefgh-tail", "tok [redacted]"],
		["middle", "cdefghij", "abcdefghijkl", "tok abcdefghijkl", "tok [redacted]"],
		["suffix", "efghijkl", "abcdefghijkl", "tok abcdefghijkl", "tok [redacted]"],
		["partial overlap", "abcdefgh", "efghIJKL", "tok abcdefghIJKL", "tok [redacted]"],
		["overlaps itself", undefined, "abababab", "tok ababababab", "tok [redacted]"],
		["same value twice", "abcdefgh", "abcdefgh", "tok abcdefgh", "tok [redacted]"],
		["touching", "abcdefgh", "IJKLMNOP", "tok abcdefghIJKLMNOP", "tok [redacted][redacted]"],
		[
			"one value repeated",
			"abcdefgh",
			undefined,
			"abcdefgh abcdefghabcdefgh",
			"[redacted] [redacted][redacted]",
		],
		// Further positions the rule decides.
		["no occurrence", "abcdefgh", "efghIJKL", "tok abcdefgIJKL", "tok abcdefgIJKL"],
		["the whole text", "abcdefgh", "efghIJKL", "abcdefghIJKL", "[redacted]"],
		["at the start", "abcdefgh", "efghIJKL", "abcdefghIJKL tok", "[redacted] tok"],
		[
			"contained and also alone",
			"cdefghij",
			"abcdefghijkl",
			"abcdefghijkl cdefghij",
			"[redacted] [redacted]",
		],
		[
			"an overlap, then a touching occurrence",
			"abcdefgh",
			"efghIJKL",
			"abcdefghIJKLabcdefgh",
			"[redacted][redacted]",
		],
		[
			"overlapping a value that overlaps itself",
			"babIJKLM",
			"abababab",
			"tok abababababIJKLM tok",
			"tok [redacted] tok",
		],
		["matched on the original text only", "abcdefgh", "redacted", "tok abcdefgh", "tok [redacted]"],
	];

	it.each([
		["abcdefgh", "IJKLMNOP", "efghIJKL"],
		["abcdefgh", "efghIJKL", "IJKLMNOP"],
		["IJKLMNOP", "abcdefgh", "efghIJKL"],
		["IJKLMNOP", "efghIJKL", "abcdefgh"],
		["efghIJKL", "abcdefgh", "IJKLMNOP"],
		["efghIJKL", "IJKLMNOP", "abcdefgh"],
	])("joins two touching occurrences that a third overlaps: %s, %s, %s", (a, b, c) => {
		const env = { DATABASE_PASSWORD: a, API_TOKEN: b, BETTER_AUTH_SECRET: c };

		expect(logAndRead(env, new Error("tok abcdefghIJKLMNOP")).message).toBe("tok [redacted]");
	});

	/** Every place a logged text comes from: what is thrown, and where its text lands. */
	const FIELDS: [string, (input: string) => unknown, (logged: LoggedError) => unknown][] = [
		["error.message", (input) => new Error(input), (e) => e.message],
		["error.name", (input) => Object.assign(new Error("x"), { name: input }), (e) => e.name],
		["error.stack", (input) => Object.assign(new Error("x"), { stack: input }), (e) => e.stack],
		["a thrown string", (input) => input, (e) => (e.name === "NonError" ? e.message : e)],
	];

	/** `DATABASE_PASSWORD` comes first in the secret list, `API_TOKEN` later. */
	describe.each([
		["A in DATABASE_PASSWORD, B in API_TOKEN", "DATABASE_PASSWORD", "API_TOKEN"],
		["A in API_TOKEN, B in DATABASE_PASSWORD", "API_TOKEN", "DATABASE_PASSWORD"],
	])("%s", (_order, keyA, keyB) => {
		describe.each(FIELDS)("in %s", (_field, thrown, text) => {
			it.each(ROWS)("%s", (_case, a, b, input, expected) => {
				const env = envOf([
					[keyA, a],
					[keyB, b],
				]);

				expect(text(logAndRead(env, thrown(input)))).toBe(expected);
			});
		});
	});
});
