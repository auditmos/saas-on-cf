import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { apiErrorAdapter, appErrorAdapter } from "@/core/errors";
import { protectedFunctionMiddleware } from "@/core/middleware/auth";
import { serverFnErrors } from "@/core/middleware/server-fn-errors";

declare module "@tanstack/react-start" {
	interface Register {
		server: {
			requestContext: {
				fromFetch: boolean;
			};
		};
	}
}

/**
 * A server function is an RPC endpoint the browser calls with the session cookie,
 * so a page on another site could call it too. This refuses, with a 403, a
 * server-function request the browser does not mark same-origin (`Sec-Fetch-Site`,
 * else `Origin`, else `Referer`). Pages and API routes are left alone: Better
 * Auth checks the origin of `/api/auth/*` itself.
 */
const csrfMiddleware = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => {
	return {
		defaultSsr: true,
		requestMiddleware: [csrfMiddleware],
		// Server functions are public HTTP endpoints. Registering the check here
		// rather than per-function makes authentication the default: a new server
		// function is protected without its author writing any auth code, and the
		// only opt-out is an entry in PUBLIC_SERVER_FNS. `serverFnErrors` comes
		// first, so the errors of auth, validator and handler all pass through it.
		functionMiddleware: [serverFnErrors, protectedFunctionMiddleware],
		serializationAdapters: [appErrorAdapter, apiErrorAdapter],
	};
});

startInstance.createMiddleware().server(({ next }) => {
	return next({
		context: {
			fromStartInstanceMw: true,
		},
	});
});
