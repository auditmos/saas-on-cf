import { checkDatabase as checkDatabaseQuery, type DatabaseStatus } from "@repo/data-ops/health";

export async function checkDatabase(env: Env): Promise<DatabaseStatus> {
	return checkDatabaseQuery(env);
}
