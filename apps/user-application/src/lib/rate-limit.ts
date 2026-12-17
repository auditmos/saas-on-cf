import { enforceRateLimit, rateLimitHeaders } from "@repo/data-ops/rate-limit";
import { requestIdOf } from "@/core/middleware/server-fn-errors";

/**
 * The policy's 429 with `requestId` added to its body and sent as
 * `X-Request-Id`, as data-service's `onErrorHandler` answers the same 429.
 */
async function throttled(response: Response, requestId: string): Promise<Response> {
	const body = (await response.json()) as Record<string, unknown>;
	const headers = new Headers(response.headers);
	headers.delete("Content-Length");
	headers.set("X-Request-Id", requestId);
	return new Response(JSON.stringify({ ...body, requestId }), {
		status: response.status,
		headers,
	});
}

/**
 * Thin adapter over the shared rate-limit policy — the frontend's counterpart
 * to `data-service`'s Hono middleware. Both read the same rules, derive keys the
 * same way, and return the same throttled body, so a caller sees one behaviour
 * whichever Worker answers. The body's `requestId` is `requestIdOf(request)`,
 * the id every other boundary of this request reads.
 *
 * It states no threshold. Which of this app's paths are metered, and how hard,
 * is decided in `@repo/data-ops/rate-limit` and nowhere else.
 *
 * Wraps the handler rather than running before it so a throttled caller never
 * reaches the renderer at all.
 */
export async function withRateLimit(
	request: Request,
	env: Record<string, unknown>,
	handle: () => Promise<Response>,
): Promise<Response> {
	const outcome = await enforceRateLimit({ worker: "user-application", request, env });

	if (!outcome.metered) return handle();
	if (!outcome.allowed) return throttled(outcome.response, requestIdOf(request));

	const response = await handle();
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(rateLimitHeaders(outcome.rule))) {
		headers.set(name, value);
	}

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}
