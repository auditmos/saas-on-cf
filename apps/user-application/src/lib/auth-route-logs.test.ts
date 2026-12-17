/**
 * With the database unreachable, sign-in and sign-up through `/api/auth/*`
 * write no console line holding the email or the password (#88). Better Auth's
 * router rethrows the failed query (`onAPIError.throw`) instead of printing it,
 * and the route logs it once as `unhandled_error`, its parameters redacted.
 * The real Better Auth runs behind the route; `fetch`, which the Neon HTTP
 * driver calls, throws as it does when the database host cannot be reached.
 */

import { setAuth } from "@repo/data-ops/auth/server";
import { getDb, initDatabase } from "@repo/data-ops/database/setup";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Route } from "../routes/api/auth.$";

const EMAIL = "auth-route-logs.ada@example.com";
const PASSWORD = "Auth-Route-Logs-Password-9";

beforeAll(() => {
	initDatabase({
		host: "db.auth-route-logs.invalid/neondb",
		username: "auth-route-logs-user",
		password: "auth-route-logs-password",
	});
	setAuth({
		secret: "auth-route-logs-test-secret-0123456789",
		baseURL: "http://localhost",
		adapter: { drizzleDb: getDb(), provider: "pg" },
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** Neon's HTTP endpoint answering every query with no rows. Returns the SQL it was sent. */
function databaseWithNoUser(): string[] {
	const queries: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
		const { query } = JSON.parse(String(init?.body)) as { query: string };
		queries.push(query);
		return Response.json({ command: "SELECT", fields: [], rows: [], rowCount: 0 });
	});
	return queries;
}

/** Every `fetch` fails the way it does when the database host cannot be reached. Returns the SQL it was sent. */
function databaseUnreachable(): string[] {
	const queries: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
		const { query } = JSON.parse(String(init?.body)) as { query: string };
		queries.push(query);
		throw new TypeError("fetch failed");
	});
	return queries;
}

/** A console argument as a reader of the log sees it: an `Error` with its stack and cause. */
function rendered(value: unknown): string {
	if (typeof value === "string") return value;
	if (value instanceof Error) {
		return [value.name, value.message, value.stack, rendered(value.cause)].join("\n");
	}
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
}

/** Every line written to any console method, its arguments rendered and joined. */
function captureConsole(): string[] {
	const lines: string[] = [];
	for (const method of ["debug", "info", "log", "warn", "error"] as const) {
		vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
			lines.push(args.map(rendered).join(" "));
		});
	}
	return lines;
}

type Handler = (ctx: { request: Request }) => Promise<Response> | Response;

function post(path: string, body: Record<string, string>): Promise<Response> | Response {
	const handlers = (Route.options as { server?: { handlers?: Record<string, unknown> } }).server
		?.handlers;
	const handler = handlers?.ANY as Handler;
	return handler({
		request: new Request(`http://localhost/api/auth/${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: "http://localhost",
				"cf-ray": "auth-route-logs-ray",
			},
			body: JSON.stringify(body),
		}),
	});
}

describe("the database is unreachable: no console line carries the email or the password", () => {
	it.each<{ path: string; body: Record<string, string> }>([
		{ path: "sign-in/email", body: { email: EMAIL, password: PASSWORD } },
		{ path: "sign-up/email", body: { email: EMAIL, password: PASSWORD, name: "Ada" } },
	])("POST /api/auth/$path", async ({ path, body }) => {
		const queries = databaseUnreachable();
		const lines = captureConsole();

		const res = await post(path, body);

		expect(res.status, "the failed lookup is a server error").toBe(500);
		expect(await res.text(), "with no body, as Better Auth's router answered it").toBe("");
		expect(res.headers.get("x-request-id"), "the record's id reaches the caller").toBe(
			"auth-route-logs-ray",
		);
		expect(
			queries.some((q) => q.includes('from "auth_user"')),
			"the user was looked up by email",
		).toBe(true);
		for (const line of lines) {
			for (const leak of [EMAIL, PASSWORD]) {
				expect(line, "no console line carries the email or the password").not.toContain(leak);
			}
		}
		const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
		expect(records, "one unhandled_error record, nothing else").toEqual([
			expect.objectContaining({
				message: "unhandled_error",
				requestId: "auth-route-logs-ray",
				method: "POST",
				route: "/api/auth/$",
				error: expect.objectContaining({
					message: expect.stringMatching(
						/^Failed query: select .* from "auth_user" .*\nparams: \[redacted\]$/,
					),
				}),
			}),
		]);
	});
});

describe("an APIError is still Better Auth's router's to answer", () => {
	it("sign-in with an unknown email: 401 with its body; Better Auth's own warning, no email", async () => {
		const queries = databaseWithNoUser();
		const lines = captureConsole();

		const res = await post("sign-in/email", { email: EMAIL, password: PASSWORD });

		expect(res.status).toBe(401);
		expect(await res.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
		expect(queries.some((q) => q.includes('from "auth_user"'))).toBe(true);
		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{ message: "auth_log", level: "warn", text: "User not found" },
		]);
	});
});
