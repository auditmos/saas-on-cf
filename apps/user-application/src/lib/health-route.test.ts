import { afterEach, beforeEach, expect, it, type MockInstance, vi } from "vitest";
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

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
	consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
	resetTestEnv();
});

/** The one line logged, parsed. */
function loggedLine(): string {
	expect(consoleError).toHaveBeenCalledTimes(1);
	const args = consoleError.mock.calls[0] ?? [];
	expect(args, "one argument").toHaveLength(1);
	expect(typeof args[0], "a JSON string").toBe("string");
	return args[0] as string;
}

it("reports the data-service liveness body", async () => {
	env.DATA_SERVICE.fetch = async () =>
		Response.json({ status: "ok", time: "2026-12-16T00:00:00Z" });

	const { body } = await getHealth();

	expect(body.dataServiceBinding).toEqual({ status: "ok", time: "2026-12-16T00:00:00Z" });
	expect(consoleError).not.toHaveBeenCalled();
});

it("answers a fixed message when the binding call fails, and logs the failure redacted", async () => {
	const secret = "data-service-token-dummy-123";
	env.DATA_SERVICE_API_TOKEN = secret;
	env.DATA_SERVICE.fetch = async () => {
		throw new TypeError(`Network connection lost (${secret})`);
	};

	const { body } = await getHealth();

	expect(body.dataServiceBinding).toEqual({
		status: "error",
		message: "Data service unreachable",
	});
	const line = loggedLine();
	expect(JSON.parse(line)).toEqual({
		message: "health_check_failed",
		check: "dataServiceBinding",
		error: {
			name: "TypeError",
			message: "Network connection lost ([redacted])",
			stack: expect.stringContaining("Network connection lost ([redacted])"),
		},
	});
	expect(line).not.toContain(secret);
});

it("answers the same fixed message when data-service's body is not JSON", async () => {
	env.DATA_SERVICE.fetch = async () => new Response("<html>bad gateway</html>");

	const { body } = await getHealth();

	expect(body.dataServiceBinding).toEqual({
		status: "error",
		message: "Data service unreachable",
	});
	expect(JSON.parse(loggedLine())).toMatchObject({
		message: "health_check_failed",
		check: "dataServiceBinding",
		error: { name: "SyntaxError" },
	});
});

it("answers 503 when the database is unreachable", async () => {
	env.DATA_SERVICE.fetch = async () =>
		Response.json({ status: "ok", time: "2026-12-16T00:00:00Z" });

	const { status, body } = await getHealth();

	expect(body.database).toBe("disconnected");
	expect(status).toBe(503);
});
