import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import clients from "./handlers/client-handlers";
import health from "./handlers/health-handlers";
import { createCorsMiddleware } from "./middleware/cors";
import { catchNonError, onErrorHandler } from "./middleware/error-handler";
import { rateLimiter } from "./middleware/rate-limiter";
import { createSecureHeadersMiddleware } from "./middleware/secure-headers";

export const App = new Hono<{ Bindings: Env }>();

// A caller's well-formed X-Request-Id wins; otherwise Cloudflare's ray id, so one
// id finds the request in both this Worker's logs and the edge's.
App.use("*", requestId({ generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID() }));
App.use("*", createSecureHeadersMiddleware());
App.onError(onErrorHandler);
// Thrown, not answered: `onErrorHandler` stays the only writer of error bodies.
// A wrong method on a known path lands here too: 404, not 405.
App.notFound(() => {
	throw new HTTPException(404);
});
App.use("*", createCorsMiddleware());
// Hono hands `onError` only an `Error`; this hands it anything else thrown after this point.
// After the middlewares that only add headers, so its 500 carries them; ahead of everything else.
App.use("*", catchNonError);
// Ahead of every route, and ahead of the session check inside them: metering an
// unauthenticated flood should not cost a session lookup per request. Which
// routes this actually touches is the policy module's decision, not this file's.
App.use("*", rateLimiter("data-service"));

App.route("/health", health);
App.route("/clients", clients);
