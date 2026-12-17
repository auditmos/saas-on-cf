// DO NOT DELETE THIS FILE!!!
// This file is a good smoke test to make sure the custom server entry is working

import { env } from "cloudflare:workers";
import { setAuth } from "@repo/data-ops/auth/server";
import { getDb, initDatabase } from "@repo/data-ops/database/setup";
import { InvariantError } from "@repo/data-ops/errors";
import handler from "@tanstack/react-start/server-entry";
import { withRateLimit } from "./lib/rate-limit";
import { applySecurityHeaders } from "./lib/security-headers";

export default {
	async fetch(request: Request) {
		if (!env.CLOUDFLARE_ENV) {
			throw new InvariantError(
				"CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
			);
		}
		initDatabase({
			host: env.DATABASE_HOST,
			username: env.DATABASE_USERNAME,
			password: env.DATABASE_PASSWORD,
		});

		setAuth({
			secret: env.BETTER_AUTH_SECRET,
			baseURL: env.BETTER_AUTH_BASE_URL,
			crossSubDomainCookieDomain: env.BETTER_AUTH_COOKIE_DOMAIN || undefined,
			adapter: {
				drizzleDb: getDb(),
				provider: "pg",
			},
		});

		// Ahead of the renderer: a throttled caller should not cost a render. The
		// security headers go on whatever it returns, the throttled 429 included.
		const response = await withRateLimit(
			request,
			env as unknown as Record<string, unknown>,
			async () =>
				handler.fetch(request, {
					context: {
						fromFetch: true,
					},
				}),
		);
		return applySecurityHeaders(response);
	},
};
