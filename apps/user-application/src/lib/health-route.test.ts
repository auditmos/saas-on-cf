import { afterEach, expect, it } from "vitest";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import { Route } from "../routes/api/health";

interface HealthBody {
	database: string;
	dataServiceBinding: { status: string; message?: string; time?: string };
}

async function getHealth(): Promise<{ status: number; body: HealthBody }> {
	const handlers = (Route.options as { server?: { handlers?: Record<string, unknown> } }).server
		?.handlers;
	const get = handlers?.GET as () => Promise<Response>;
	const response = await get();
	return { status: response.status, body: (await response.json()) as HealthBody };
}

afterEach(() => {
	resetTestEnv();
});

it("reports the data-service liveness body", async () => {
	env.DATA_SERVICE.fetch = async () =>
		Response.json({ status: "ok", time: "2026-12-16T00:00:00Z" });

	const { body } = await getHealth();

	expect(body.dataServiceBinding).toEqual({ status: "ok", time: "2026-12-16T00:00:00Z" });
});

it("reports the error when the binding call fails", async () => {
	env.DATA_SERVICE.fetch = async () => {
		throw new TypeError("Network connection lost");
	};

	const { body } = await getHealth();

	expect(body.dataServiceBinding).toEqual({ status: "error", message: "Network connection lost" });
});

it("reports an error when data-service answers with a body that is not JSON", async () => {
	env.DATA_SERVICE.fetch = async () => new Response("<html>bad gateway</html>");

	const { body } = await getHealth();

	expect(body.dataServiceBinding.status).toBe("error");
});

it("answers 503 when the database is unreachable", async () => {
	env.DATA_SERVICE.fetch = async () =>
		Response.json({ status: "ok", time: "2026-12-16T00:00:00Z" });

	const { status, body } = await getHealth();

	expect(body.database).toBe("disconnected");
	expect(status).toBe(503);
});
