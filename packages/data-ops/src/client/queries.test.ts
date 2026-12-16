import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../database/setup";
import { InvariantError } from "../errors";
import { createClient } from "./queries";

vi.mock("../database/setup", () => ({ getDb: vi.fn() }));

function dbReturningOnInsert(rows: unknown[]) {
	const returning = vi.fn(async () => rows);
	return { insert: () => ({ values: () => ({ returning }) }) } as unknown as ReturnType<
		typeof getDb
	>;
}

describe("createClient", () => {
	beforeEach(() => {
		vi.mocked(getDb).mockReset();
	});

	it("throws an InvariantError when the insert returns no row", async () => {
		vi.mocked(getDb).mockReturnValue(dbReturningOnInsert([]));

		const error = await createClient({
			name: "Ada",
			surname: "Lovelace",
			email: "ada@example.com",
		}).catch((e: unknown) => e);

		expect(error).toBeInstanceOf(InvariantError);
		expect(error).toMatchObject({ name: "InvariantError", message: "Failed to create client" });
	});
});
