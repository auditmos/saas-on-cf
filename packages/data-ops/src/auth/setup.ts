import { type BetterAuthOptions, betterAuth } from "better-auth";
import { logAuthEvent } from "../errors";

export const createBetterAuth = (config: {
	database: BetterAuthOptions["database"];
	secret?: BetterAuthOptions["secret"];
	baseURL?: BetterAuthOptions["baseURL"];
	crossSubDomainCookieDomain?: string;
}) => {
	return betterAuth({
		database: config.database,
		secret: config.secret,
		baseURL: config.baseURL,
		// A failed query's message holds its parameters (a session token, an email).
		logger: { log: logAuthEvent },
		// Without it, the router prints an error that is not an `APIError` whole
		// (`console.error("# SERVER_ERROR: ", error)`); `auth.handler` throws it
		// instead, for the caller to log through `logUnhandledError`.
		onAPIError: { throw: true },
		// Its limiter counts in memory, so per isolate, and answers its own body.
		// `ua:auth:write` in RATE_LIMIT_POLICY limits these endpoints instead.
		rateLimit: { enabled: false },
		advanced: config.crossSubDomainCookieDomain
			? {
					crossSubDomainCookies: {
						enabled: true,
						domain: config.crossSubDomainCookieDomain,
					},
				}
			: undefined,
		emailAndPassword: {
			enabled: true,
		},
		user: {
			modelName: "auth_user",
			additionalFields: {
				approved: {
					type: "boolean",
					required: true,
					defaultValue: false,
					input: false,
				},
			},
		},
		session: {
			modelName: "auth_session",
		},
		verification: {
			modelName: "auth_verification",
		},
		account: {
			modelName: "auth_account",
		},
	});
};
