import { AppError } from "@repo/data-ops/errors";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

/** What the check reads of a Better Auth session: whether an admin approved the account. */
interface SessionLookup {
	user: { approved?: boolean | null };
}

export type GetSession = (req: Request) => Promise<SessionLookup | null>;

export interface SessionAuthOptions {
	bearer: string;
	getSession: GetSession;
}

const BEARER_PREFIX = "Bearer ";
const encoder = new TextEncoder();

/**
 * Whether the caller's token is the service's, in time that does not depend on
 * how much of it is right. The digests give `timingSafeEqual` the equal lengths
 * it needs without telling the caller the token's length.
 */
async function isServiceToken(given: string, expected: string): Promise<boolean> {
	const [givenDigest, expectedDigest] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(given)),
		crypto.subtle.digest("SHA-256", encoder.encode(expected)),
	]);
	return crypto.subtle.timingSafeEqual(givenDigest, expectedDigest);
}

export const sessionAuth = (opts: SessionAuthOptions): MiddlewareHandler<{ Bindings: Env }> => {
	return async (c, next) => {
		const header = c.req.header("Authorization");
		if (
			header?.startsWith(BEARER_PREFIX) &&
			(await isServiceToken(header.slice(BEARER_PREFIX.length), opts.bearer))
		) {
			return next();
		}
		// Only an absent or invalid session is a 401. A lookup that throws (database
		// down, auth not initialised) propagates: `onErrorHandler` logs it and
		// answers the generic 500, which still denies the request.
		const session = await opts.getSession(c.req.raw);
		if (!session) {
			throw new HTTPException(401, { message: "Unauthorized" });
		}
		// Signing up is open to anyone, so a session alone proves nothing: the
		// frontend's gate (`requireApprovedSession`) has to hold here as well, or a
		// pending account reaches the data by calling this API directly.
		if (session.user.approved !== true) {
			throw new AppError("Account pending approval", "NOT_APPROVED", 403);
		}
		return next();
	};
};
