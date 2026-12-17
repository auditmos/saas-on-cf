import { WorkerEntrypoint } from "cloudflare:workers";
import { setAuth } from "@repo/data-ops/auth/server";
import { getDb, initDatabase } from "@repo/data-ops/database/setup";
import { InvariantError } from "@repo/data-ops/errors";
import { App } from "@/hono/app";

export default class DataService extends WorkerEntrypoint<Env> {
	constructor(ctx: ExecutionContext, env: Env) {
		super(ctx, env);
		if (!env.CLOUDFLARE_ENV) {
			throw new InvariantError(
				"CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
			);
		}
		const optionalEnv = env as unknown as Record<string, string | undefined>;
		if (!optionalEnv.BETTER_AUTH_SECRET) {
			throw new InvariantError(
				"BETTER_AUTH_SECRET is required — set it in .dev.vars, or as a Worker secret, equal to user-application's",
			);
		}
		if (!optionalEnv.BETTER_AUTH_BASE_URL) {
			throw new InvariantError(
				"BETTER_AUTH_BASE_URL is required — set it in .dev.vars, or as a Worker secret, equal to user-application's",
			);
		}
		initDatabase({
			host: env.DATABASE_HOST,
			username: env.DATABASE_USERNAME,
			password: env.DATABASE_PASSWORD,
		});
		setAuth({
			secret: optionalEnv.BETTER_AUTH_SECRET,
			baseURL: optionalEnv.BETTER_AUTH_BASE_URL,
			crossSubDomainCookieDomain: optionalEnv.BETTER_AUTH_COOKIE_DOMAIN || undefined,
			adapter: {
				drizzleDb: getDb(),
				provider: "pg",
			},
		});
	}
	fetch(request: Request) {
		return App.fetch(request, this.env, this.ctx);
	}
}
