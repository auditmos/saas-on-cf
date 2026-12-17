import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export type GetSession = (req: Request) => Promise<unknown | null>;

export interface SessionAuthOptions {
	bearer: string;
	getSession: GetSession;
}

const BEARER_PREFIX = "Bearer ";

export const sessionAuth = (opts: SessionAuthOptions): MiddlewareHandler<{ Bindings: Env }> => {
	return async (c, next) => {
		const header = c.req.header("Authorization");
		if (header?.startsWith(BEARER_PREFIX) && header.slice(BEARER_PREFIX.length) === opts.bearer) {
			return next();
		}
		// Only an absent or invalid session is a 401. A lookup that throws (database
		// down, auth not initialised) propagates: `onErrorHandler` logs it and
		// answers the generic 500, which still denies the request.
		const session = await opts.getSession(c.req.raw);
		if (session) {
			return next();
		}
		throw new HTTPException(401, { message: "Unauthorized" });
	};
};
