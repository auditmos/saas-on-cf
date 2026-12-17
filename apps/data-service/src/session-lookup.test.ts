/**
 * A request to `/clients` without a valid bearer is decided by the session
 * lookup. Only a session that is absent or not valid answers 401. A lookup that
 * throws denies the request through `onErrorHandler`: 500 `INTERNAL`, one
 * `unhandled_error` record. In no row does the handler behind the check run.
 *
 * These go through the Worker entry with the real Better Auth. `fetch`, which
 * the Neon HTTP driver calls, stands in for the database: it answers the
 * session lookup with a stored row, or throws as an unreachable host does.
 */

import { createExecutionContext, env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import DataService from "./index";

const SECRET = "session-lookup-test-secret-0123456789";
const TOKEN = "SessionLookupToken0123456789abcd";
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const DAY = 24 * 60 * 60 * 1000;

const workerEnv: Env = Object.assign({}, env, {
	CLOUDFLARE_ENV: "dev",
	DATABASE_HOST: "db.session-lookup.invalid/neondb",
	DATABASE_USERNAME: "session-lookup-user",
	DATABASE_PASSWORD: "session-lookup-password",
	API_TOKEN: "s2s-token-for-session-lookup-tests",
	BETTER_AUTH_SECRET: SECRET,
	BETTER_AUTH_BASE_URL: "http://localhost",
});

afterEach(() => {
	vi.restoreAllMocks();
});

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

/** The cookie Better Auth sets: `<token>.<base64 HMAC-SHA256>`, URL-encoded. */
async function signedCookie(token: string, secret: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token));
	const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
	return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function send(headers: Record<string, string>) {
	const worker = new DataService(createExecutionContext(), workerEnv);
	return worker.fetch(
		new Request(`http://localhost/clients/${CLIENT_ID}`, {
			headers: { "cf-connecting-ip": randIp(), ...headers },
		}),
	);
}

const TEXT = 25;
const BOOL = 16;
const TIMESTAMP = 1114;

type Column = readonly [type: number, value: string | null];

/** Postgres `timestamp` as text, the way Neon sends it. */
const ts = (date: Date) => date.toISOString().replace("T", " ").replace("Z", "");

function sessionRow(expiresAt: Date): Record<string, Column> {
	const created = new Date(expiresAt.getTime() - 7 * DAY);
	return {
		id: [TEXT, "session-lookup-session"],
		expires_at: [TIMESTAMP, ts(expiresAt)],
		token: [TEXT, TOKEN],
		created_at: [TIMESTAMP, ts(created)],
		updated_at: [TIMESTAMP, ts(created)],
		ip_address: [TEXT, null],
		user_agent: [TEXT, null],
		user_id: [TEXT, "session-lookup-user"],
	};
}

const USER_ROW: Record<string, Column> = {
	id: [TEXT, "session-lookup-user"],
	name: [TEXT, "Session Lookup"],
	email: [TEXT, "session-lookup@example.com"],
	email_verified: [BOOL, "t"],
	image: [TEXT, null],
	created_at: [TIMESTAMP, ts(new Date(Date.now() - 30 * DAY))],
	updated_at: [TIMESTAMP, ts(new Date(Date.now() - 30 * DAY))],
	approved: [BOOL, "t"],
};

/** One row, its columns in the order the query selects them. */
function selected(query: string, row: Record<string, Column>) {
	const list = query.slice("select ".length, query.indexOf(" from "));
	const names = list.split(", ").map((column) => column.match(/"([^"]+)"$/)?.[1] ?? column);
	const columns = names.map((name) => row[name] ?? ([TEXT, null] as const));
	return {
		command: "SELECT",
		fields: names.map((name, i) => ({ name, dataTypeID: columns[i]?.[0] ?? TEXT })),
		rows: [columns.map(([, value]) => value)],
		rowCount: 1,
	};
}

const NOTHING = { command: "SELECT", fields: [], rows: [], rowCount: 0 };

/** Neon's HTTP endpoint holding one session that expires at `expiresAt`. Returns the SQL it was sent. */
function databaseWithSession(expiresAt: Date): string[] {
	const queries: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
		const { query } = JSON.parse(String(init?.body)) as { query: string };
		queries.push(query);
		if (query.startsWith("select ") && query.includes(' from "auth_session"')) {
			return Response.json(selected(query, sessionRow(expiresAt)));
		}
		if (query.startsWith("select ") && query.includes(' from "auth_user"')) {
			return Response.json(selected(query, USER_ROW));
		}
		return Response.json(NOTHING);
	});
	return queries;
}

/** Every `fetch` fails the way it does when the database host cannot be reached. */
function databaseUnreachable(): string[] {
	const queries: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
		const { query } = JSON.parse(String(init?.body)) as { query: string };
		queries.push(query);
		throw new TypeError("Network connection lost.");
	});
	return queries;
}

interface LogRecord {
	message: string;
	requestId: string;
	error: { name: string; message: string; stack?: string };
}

function parsed(line: unknown[]): LogRecord | undefined {
	try {
		const record = JSON.parse(String(line[0])) as LogRecord;
		return record.message === "unhandled_error" ? record : undefined;
	} catch {
		return undefined;
	}
}

/** Everything written to `console.error`, and the `unhandled_error` records among it. */
function captureErrors() {
	const lines: unknown[][] = [];
	vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		lines.push(args);
	});
	return {
		lines,
		records: () => lines.map(parsed).filter((r): r is LogRecord => r !== undefined),
	};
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

const reachedHandler = (queries: string[]) => queries.some((q) => q.includes('"clients"'));

const UNAUTHORIZED = (requestId: string) => ({
	error: "Unauthorized",
	code: "UNAUTHORIZED",
	requestId,
});
const INTERNAL = (requestId: string) => ({
	error: "Internal server error",
	code: "INTERNAL",
	requestId,
});

describe("the session lookup returns null: 401 UNAUTHORIZED, nothing logged", () => {
	it("no cookie", async () => {
		const queries = databaseWithSession(new Date(Date.now() + 7 * DAY));
		const errors = captureErrors();

		const res = await send({ "x-request-id": "req-no-cookie" });

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual(UNAUTHORIZED("req-no-cookie"));
		expect(queries, "no cookie, no lookup, no handler").toEqual([]);
		expect(errors.lines).toEqual([]);
	});

	it.each([
		{
			name: "a malformed cookie",
			cookie: async () => "better-auth.session_token=not-a-signed-token",
		},
		{
			name: "a forged cookie",
			cookie: () => signedCookie(TOKEN, "not-the-worker-secret-0123456789"),
		},
	])("$name", async ({ cookie }) => {
		const queries = databaseWithSession(new Date(Date.now() + 7 * DAY));
		const errors = captureErrors();

		const res = await send({ cookie: await cookie(), "x-request-id": "req-bad-cookie" });

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual(UNAUTHORIZED("req-bad-cookie"));
		expect(queries, "an unsigned cookie never reaches the database").toEqual([]);
		expect(errors.lines).toEqual([]);
	});

	it("an expired cookie: its session's expiry has passed", async () => {
		const queries = databaseWithSession(new Date(Date.now() - DAY));
		const errors = captureErrors();

		const res = await send({
			cookie: await signedCookie(TOKEN, SECRET),
			"x-request-id": "req-expired",
		});

		expect(res.status).toBe(401);
		expect(await res.json()).toEqual(UNAUTHORIZED("req-expired"));
		expect(
			queries.some((q) => q.includes('from "auth_session"')),
			"the session was looked up",
		).toBe(true);
		expect(reachedHandler(queries)).toBe(false);
		expect(errors.lines).toEqual([]);
	});
});

describe("a valid session and a valid bearer reach the handler", () => {
	it("the same cookie while its session is valid", async () => {
		const queries = databaseWithSession(new Date(Date.now() + 7 * DAY));
		const errors = captureErrors();

		const res = await send({ cookie: await signedCookie(TOKEN, SECRET) });

		expect(errors.lines).toEqual([]);
		expect(res.status, "past the check, the handler finds no such client").toBe(404);
		expect(reachedHandler(queries)).toBe(true);
	});

	it("the service bearer skips the lookup", async () => {
		const queries = databaseWithSession(new Date(Date.now() - DAY));
		captureErrors();

		const res = await send({
			Authorization: `Bearer ${workerEnv.API_TOKEN}`,
			cookie: await signedCookie(TOKEN, SECRET),
		});

		expect(res.status).toBe(404);
		expect(
			queries.some((q) => q.includes('"auth_session"')),
			"no session lookup",
		).toBe(false);
		expect(reachedHandler(queries)).toBe(true);
	});
});

describe("the session lookup throws: 500 INTERNAL, one unhandled_error record", () => {
	it("the database is unreachable", async () => {
		const queries = databaseUnreachable();
		const errors = captureErrors();
		const cookie = await signedCookie(TOKEN, SECRET);

		const res = await send({ cookie, "x-request-id": "req-db-down" });
		const text = await res.text();

		expect(res.status).toBe(500);
		expect(JSON.parse(text)).toEqual(INTERNAL("req-db-down"));
		for (const leak of ["select", "auth_session", TOKEN, SECRET]) {
			expect(text, `the body carries no ${leak}`).not.toContain(leak);
		}
		expect(queries, "only the session lookup was tried").toHaveLength(1);
		expect(queries[0]).toContain('from "auth_session"');
		const records = errors.records();
		expect(records, "one unhandled_error record").toHaveLength(1);
		expect(records[0]?.requestId).toBe("req-db-down");
		const record = JSON.stringify(records[0]);
		for (const leak of [TOKEN, encodeURIComponent(TOKEN), cookie]) {
			expect(record, "the record carries no session token").not.toContain(leak);
		}
	});

	it("the database is unreachable: no console line carries the session token (#88)", async () => {
		databaseUnreachable();
		const lines = captureConsole();
		const cookie = await signedCookie(TOKEN, SECRET);

		const res = await send({ cookie, "x-request-id": "req-db-down-lines" });

		expect(res.status).toBe(500);
		for (const line of lines) {
			for (const leak of [TOKEN, cookie]) {
				expect(line, "no console line carries the token").not.toContain(leak);
			}
		}
		const records = lines.map((line) => JSON.parse(line) as { message: string });
		expect(
			records.map((r) => r.message),
			"Better Auth's own line, then the unhandled_error record",
		).toEqual(["auth_log", "unhandled_error"]);
	});

	it('auth is not initialised: InvariantError("Auth not initialized")', async () => {
		// `DataService` always calls `setAuth`; a fresh module graph is the
		// state before it, whichever tests ran first.
		vi.resetModules();
		const { App } = await import("./hono/app");
		const queries = databaseWithSession(new Date(Date.now() + 7 * DAY));
		const errors = captureErrors();
		const cookie = await signedCookie(TOKEN, SECRET);

		const res = await App.fetch(
			new Request(`http://localhost/clients/${CLIENT_ID}`, {
				headers: { cookie, "cf-connecting-ip": randIp(), "x-request-id": "req-no-auth" },
			}),
			workerEnv,
		);

		expect(res.status).toBe(500);
		expect(await res.json()).toEqual(INTERNAL("req-no-auth"));
		expect(queries, "no lookup, no handler").toEqual([]);
		const records = errors.records();
		expect(records, "one unhandled_error record").toHaveLength(1);
		expect(records[0]?.requestId).toBe("req-no-auth");
		expect(records[0]?.error).toMatchObject({
			name: "InvariantError",
			message: "Auth not initialized",
		});
		const record = JSON.stringify(records[0]);
		for (const leak of [TOKEN, encodeURIComponent(TOKEN), cookie]) {
			expect(record, "the record carries no session token").not.toContain(leak);
		}
	});
});
