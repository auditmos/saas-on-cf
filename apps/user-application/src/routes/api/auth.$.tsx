import { env } from "cloudflare:workers";
import { getAuth } from "@repo/data-ops/auth/server";
import { logUnhandledError } from "@repo/data-ops/errors";
import { createFileRoute } from "@tanstack/react-router";
import { requestIdOf } from "@/core/middleware/server-fn-errors";

export const Route = createFileRoute("/api/auth/$")({
	server: {
		handlers: {
			ANY: async ({ request }) => {
				const auth = getAuth();
				try {
					return await auth.handler(request);
				} catch (error) {
					// Better Auth throws what is not an `APIError` (`onAPIError.throw`),
					// such as a failed query whose message holds an email: logged once,
					// redacted, and answered as its router did, 500 without a body,
					// which Better Auth's client expects. The record's id reaches the
					// caller as `X-Request-Id`.
					const requestId = requestIdOf(request);
					logUnhandledError({
						error,
						requestId,
						method: request.method,
						route: "/api/auth/$",
						env,
					});
					return new Response(null, {
						status: 500,
						statusText: "Internal Server Error",
						headers: { "X-Request-Id": requestId },
					});
				}
			},
		},
	},
});
