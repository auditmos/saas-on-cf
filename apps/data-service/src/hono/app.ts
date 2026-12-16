import { Hono } from "hono";
import { requestId } from "hono/request-id";
import clients from "./handlers/client-handlers";
import health from "./handlers/health-handlers";
import { createCorsMiddleware } from "./middleware/cors";
import { onErrorHandler } from "./middleware/error-handler";
import { rateLimiter } from "./middleware/rate-limiter";
import { createSecureHeadersMiddleware } from "./middleware/secure-headers";

export const App = new Hono<{ Bindings: Env }>();

// A caller's well-formed X-Request-Id wins; otherwise Cloudflare's ray id, so one
// id finds the request in both this Worker's logs and the edge's.
App.use("*", requestId({ generator: (c) => c.req.header("cf-ray") ?? crypto.randomUUID() }));
App.use("*", createSecureHeadersMiddleware());
App.onError(onErrorHandler);
App.use("*", createCorsMiddleware());
// Ahead of every route, and ahead of the session check inside them: metering an
// unauthenticated flood should not cost a session lookup per request. Which
// routes this actually touches is the policy module's decision, not this file's.
App.use("*", rateLimiter("data-service"));

App.route("/health", health);
App.route("/clients", clients);
