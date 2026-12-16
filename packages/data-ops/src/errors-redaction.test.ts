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

	/** The issue's table: case, A, B, input, logged text; `undefined` is unset. */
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
	];

	/** `DATABASE_PASSWORD` comes first in the secret list, `API_TOKEN` later. */
	describe.each([
		["A in DATABASE_PASSWORD, B in API_TOKEN", "DATABASE_PASSWORD", "API_TOKEN"],
		["A in API_TOKEN, B in DATABASE_PASSWORD", "API_TOKEN", "DATABASE_PASSWORD"],
	])("%s", (_order, keyA, keyB) => {
		it.each(ROWS)("%s", (_case, a, b, input, expected) => {
			const env = envOf([
				[keyA, a],
				[keyB, b],
			]);

			expect(logAndRead(env, new Error(input)).message).toBe(expected);
		});
	});
});
