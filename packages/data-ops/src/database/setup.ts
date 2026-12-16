// packages/data-ops/database/setup.ts
import { drizzle } from "drizzle-orm/neon-http";
import { InvariantError } from "../errors";

export class MissingDatabaseEnvError extends Error {
	constructor() {
		super("Missing required DATABASE_* environment variables");
		this.name = "MissingDatabaseEnvError";
	}
}

let db: ReturnType<typeof drizzle>;

export function initDatabase(connection: { host: string; username: string; password: string }) {
	if (db) {
		return db;
	}
	const connectionString = `postgres://${connection.username}:${connection.password}@${connection.host}`;
	db = drizzle(connectionString);
	return db;
}

export function getDb() {
	if (!db) {
		throw new InvariantError("Database not initialized");
	}
	return db;
}
