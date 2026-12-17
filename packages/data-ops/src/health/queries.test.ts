import { NeonDbError } from "@neondatabase/serverless";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { getDb } from "../database/setup";
import { checkDatabase } from "./queries";

vi.mock("../database/setup", () => ({ getDb: vi.fn() }));

const HOST = "ep-quiet-db-123.eu-central-1.aws.neon.tech";
const USERNAME = "neondb_owner_x9";
const env = { DATABASE_HOST: HOST, DATABASE_USERNAME: USERNAME };

function dbWhoseQuery(execute: () => Promise<unknown>) {
	return { execute } as unknown as ReturnType<typeof getDb>;
}

/** What the driver throws for a wrong password: the reason only in the cause. */
function authFailure(): Error {
	const cause = new NeonDbError(`password authentication failed for user "${USERNAME}"`);
	cause.code = "28P01";
	return new Error(`connect to ${HOST} failed`, { cause });
}

const consoleMethods = ["error", "warn", "log", "info", "debug"] as const;
let spies: MockInstance[] = [];

beforeEach(() => {
	vi.mocked(getDb).mockReset();
	spies = consoleMethods.map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("checkDatabase", () => {
	it("answers connected and logs nothing when the query succeeds", async () => {
		vi.mocked(getDb).mockReturnValue(dbWhoseQuery(async () => ({ rows: [] })));

		expect(await checkDatabase(env)).toBe("connected");
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	it("answers disconnected and logs one health_check_failed line, redacted (2026-12-17)", async () => {
		vi.mocked(getDb).mockReturnValue(
			dbWhoseQuery(async () => {
				throw authFailure();
			}),
		);

		expect(await checkDatabase(env)).toBe("disconnected");

		const [errorSpy, ...others] = spies;
		for (const spy of others) expect(spy).not.toHaveBeenCalled();
		expect(errorSpy).toHaveBeenCalledTimes(1);
		const line = errorSpy?.mock.calls[0]?.[0] as string;
		expect(JSON.parse(line)).toEqual({
			message: "health_check_failed",
			check: "database",
			error: {
				name: "Error",
				message: "connect to [redacted] failed",
				stack: expect.any(String),
				cause: {
					name: "NeonDbError",
					message: 'password authentication failed for user "[redacted]"',
					code: "28P01",
				},
			},
		});
		expect(line).not.toContain(HOST);
		expect(line).not.toContain(USERNAME);
	});

	it("logs a database that was never initialised the same way", async () => {
		vi.mocked(getDb).mockImplementation(() => {
			throw new Error("Database not initialized");
		});

		expect(await checkDatabase(env)).toBe("disconnected");
		expect(JSON.parse(spies[0]?.mock.calls[0]?.[0] as string)).toMatchObject({
			message: "health_check_failed",
			check: "database",
			error: { message: "Database not initialized" },
		});
	});
});
