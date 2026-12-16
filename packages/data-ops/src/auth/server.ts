import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { getDb } from "../database/setup";
import { auth_account, auth_session, auth_user, auth_verification } from "../drizzle/auth-schema";
import { createBetterAuth } from "./setup";

class AuthNotInitializedError extends Error {
	constructor() {
		super("Auth not initialized");
		this.name = "AuthNotInitializedError";
	}
}

let betterAuth: ReturnType<typeof createBetterAuth>;

export function setAuth(
	config: Omit<Parameters<typeof createBetterAuth>[0], "database"> & {
		adapter: {
			drizzleDb: ReturnType<typeof getDb>;
			provider: Parameters<typeof drizzleAdapter>[1]["provider"];
		};
	},
) {
	if (betterAuth) {
		return betterAuth;
	}
	betterAuth = createBetterAuth({
		database: drizzleAdapter(config.adapter.drizzleDb, {
			provider: config.adapter.provider,
			schema: {
				auth_user,
				auth_account,
				auth_session,
				auth_verification,
			},
		}),
		...config,
	});
	return betterAuth;
}

export function getAuth() {
	if (!betterAuth) {
		throw new AuthNotInitializedError();
	}
	return betterAuth;
}
