import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

/**
 * Contract point 6, amended 2026-12-17 (A8): a failed seed writes one
 * `seed_failed` line to stderr, its error described and redacted as the
 * unhandled_error record's with the process's env, and exits 1. The seed runs
 * on import; `process.exit` is stubbed so the runner survives it.
 */

const HOST = "ep-quiet-db-123.eu-central-1.aws.neon.tech";
const PASSWORD = "db-password-dummy-123";

const execute = vi.fn();
vi.mock("../setup", () => ({
	initDatabase: () => ({ execute, insert: () => ({ values: () => ({ onConflictDoNothing }) }) }),
}));
const onConflictDoNothing = vi.fn(async () => undefined);

let exit: MockInstance<typeof process.exit>;
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
	vi.resetModules();
	execute.mockReset();
	exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubEnv("DATABASE_HOST", HOST);
	vi.stubEnv("DATABASE_USERNAME", "neondb_owner");
	vi.stubEnv("DATABASE_PASSWORD", PASSWORD);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

async function runSeed(): Promise<void> {
	await import("./seed");
	await vi.waitFor(() => expect(exit).toHaveBeenCalled());
}

/** The one line written, parsed. */
function onlyLine(): string {
	expect(consoleError).toHaveBeenCalledTimes(1);
	const args = consoleError.mock.calls[0] ?? [];
	expect(args, "one argument").toHaveLength(1);
	return args[0] as string;
}

describe("the seed script", () => {
	it("exits 0 and writes nothing when it succeeds", async () => {
		execute.mockResolvedValue({ rows: [] });

		await runSeed();

		expect(exit).toHaveBeenCalledWith(0);
		expect(consoleError).not.toHaveBeenCalled();
	});

	it("writes one seed_failed line, redacted, and exits 1 when the database refuses it", async () => {
		execute.mockRejectedValue(
			new Error(`connect to ${HOST} failed`, {
				cause: Object.assign(new Error(`password "${PASSWORD}" rejected`), { code: "28P01" }),
			}),
		);

		await runSeed();

		expect(exit).toHaveBeenCalledWith(1);
		const line = onlyLine();
		expect(JSON.parse(line)).toEqual({
			message: "seed_failed",
			error: {
				name: "Error",
				message: "connect to [redacted] failed",
				stack: expect.any(String),
				cause: { name: "Error", message: 'password "[redacted]" rejected', code: "28P01" },
			},
		});
		expect(line).not.toContain(HOST);
		expect(line).not.toContain(PASSWORD);
	});

	it("writes the same line when its env is incomplete", async () => {
		vi.stubEnv("DATABASE_PASSWORD", "");

		await runSeed();

		expect(exit).toHaveBeenCalledWith(1);
		expect(JSON.parse(onlyLine())).toMatchObject({
			message: "seed_failed",
			error: {
				name: "InvariantError",
				message: "Missing required DATABASE_* environment variables",
			},
		});
	});
});
