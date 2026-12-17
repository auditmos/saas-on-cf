import { sql } from "drizzle-orm";
import { getDb } from "../database/setup";
import { logHealthCheckFailure } from "../errors";
import type { DatabaseStatus } from "./schema";

/**
 * `disconnected` when the database cannot answer, the failure logged once as a
 * `health_check_failed` line, redacted with `env`'s secrets (contract point 6).
 */
export async function checkDatabase(env: unknown): Promise<DatabaseStatus> {
	try {
		const db = getDb();
		await db.execute(sql`SELECT 1`);
		return "connected";
	} catch (error) {
		logHealthCheckFailure({ check: "database", error, env });
		return "disconnected";
	}
}
