import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../database/setup";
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

	it("throws a ClientNotCreatedError when the insert returns no row", async () => {
		vi.mocked(getDb).mockReturnValue(dbReturningOnInsert([]));

		await expect(
			createClient({ name: "Ada", surname: "Lovelace", email: "ada@example.com" }),
		).rejects.toMatchObject({ name: "ClientNotCreatedError", message: "Failed to create client" });
	});
});
