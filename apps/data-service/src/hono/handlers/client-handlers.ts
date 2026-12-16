import { zValidator } from "@hono/zod-validator";
import { getAuth } from "@repo/data-ops/auth/server";
import {
	ClientCreateRequestSchema,
	ClientUpdateRequestSchema,
	IdParamSchema,
	PaginationRequestSchema,
} from "@repo/data-ops/client";
import { unwrap } from "@repo/data-ops/errors";
import type { Context } from "hono";
import { Hono } from "hono";
import { sessionAuth } from "../middleware/session-auth";
import * as clientService from "../services/client-service";

const requireSession = (c: Context<{ Bindings: Env }>, next: () => Promise<void>) =>
	sessionAuth({
		bearer: c.env.API_TOKEN,
		getSession: (req) => getAuth().api.getSession({ headers: req.headers }),
	})(c, next);

const clients = new Hono<{ Bindings: Env }>();

// Rate limiting is registered once at the app boundary and driven by the shared
// policy — see `../app.ts`. Nothing here states a threshold.
//
// Fail closed: every route on this router needs a session cookie or the
// service-to-service bearer — including reads, and including routes added
// later. Client names and email addresses are not anonymously enumerable.
clients.use("*", requireSession);

// A failed Result is thrown by `unwrap` and rendered by `onErrorHandler`, the
// API's one error renderer; handlers never write error JSON.
clients.get("/", zValidator("query", PaginationRequestSchema), async (c) => {
	const query = c.req.valid("query");
	return c.json(unwrap(await clientService.getClients(query)), 200);
});

clients.get("/:id", zValidator("param", IdParamSchema), async (c) => {
	const { id } = c.req.valid("param");
	return c.json(unwrap(await clientService.getClientById(id)), 200);
});

clients.post("/", zValidator("json", ClientCreateRequestSchema), async (c) => {
	const data = c.req.valid("json");
	return c.json(unwrap(await clientService.createClient(data)), 201);
});

clients.put(
	"/:id",
	zValidator("param", IdParamSchema),
	zValidator("json", ClientUpdateRequestSchema),
	async (c) => {
		const { id } = c.req.valid("param");
		const data = c.req.valid("json");
		return c.json(unwrap(await clientService.updateClient(id, data)), 200);
	},
);

clients.delete("/:id", zValidator("param", IdParamSchema), async (c) => {
	const { id } = c.req.valid("param");
	unwrap(await clientService.deleteClient(id));
	return c.body(null, 204);
});

export default clients;
