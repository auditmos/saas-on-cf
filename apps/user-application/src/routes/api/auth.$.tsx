import { env } from "cloudflare:workers";
import { getAuth } from "@repo/data-ops/auth/server";
import { logUnhandledError } from "@repo/data-ops/errors";
import { createFileRoute } from "@tanstack/react-router";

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
					// redacted, and answered as its router did, 500 without a body.
					logUnhandledError({
						error,
						requestId: request.headers.get("cf-ray") ?? crypto.randomUUID(),
						method: request.method,
						route: "/api/auth/$",
						env,
					});
					return new Response(null, { status: 500, statusText: "Internal Server Error" });
				}
			},
		},
	},
});
