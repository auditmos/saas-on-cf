/**
 * Every answer carries one request id, in the `X-Request-Id` header and in the
 * error body's `requestId`. The id rule is Hono's built-in `requestId()`: a
 * caller's id is kept when it is 1–255 characters of `[A-Za-z0-9_=-]`, else
 * `cf-ray`, else a random UUID. These run through `App` on a route that answers
 * with an error, so the header and the body can be compared.
 */

import { env } from "cloudflare:test";
import { getClient } from "@repo/data-ops/client";
import { ErrorResponseSchema } from "@repo/data-ops/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";

vi.mock("@repo/data-ops/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@repo/data-ops/client")>()),
	getClient: vi.fn(),
}));

// No session: the lookup answers null, as Better Auth does without a valid session cookie.
vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: async () => null } }),
}));

afterEach(() => {
	vi.restoreAllMocks();
});

const CF_RAY = "8f1e2d3c4b5a6978-WAW";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CALLER_UUID = "550e8400-e29b-41d4-a716-446655440000";
const a = (n: number) => "a".repeat(n);

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

interface Sent {
	caller?: string;
	cfRay?: string;
}

function idHeaders({ caller, cfRay }: Sent): Record<string, string> {
	return {
		...(caller === undefined ? {} : { "x-request-id": caller }),
		...(cfRay === undefined ? {} : { "cf-ray": cfRay }),
	};
}

interface Row extends Sent {
	name: string;
	id: string | RegExp;
}

const ROWS: Row[] = [
	{
		name: "keeps abc-123_x= over cf-ray",
		caller: "abc-123_x=",
		cfRay: CF_RAY,
		id: "abc-123_x=",
	},
	{ name: "keeps 65 characters", caller: a(65), id: a(65) },
	{ name: "keeps 255 characters", caller: a(255), id: a(255) },
	{ name: "replaces 256 characters with cf-ray", caller: a(256), cfRay: CF_RAY, id: CF_RAY },
	{ name: "replaces 256 characters with a UUID without cf-ray", caller: a(256), id: UUID },
	{ name: "replaces an id with a space with a UUID", caller: "a b", id: UUID },
	{ name: "replaces <script> with cf-ray", caller: "<script>", cfRay: CF_RAY, id: CF_RAY },
	{ name: "uses cf-ray without a caller's id", cfRay: CF_RAY, id: CF_RAY },
	{ name: "uses a UUID without a caller's id or cf-ray", id: UUID },
	{ name: "keeps a caller's UUID for log correlation", caller: CALLER_UUID, id: CALLER_UUID },
];

describe("the request id in the header and the error body", () => {
	it.each(ROWS)("$name", async ({ caller, cfRay, id }) => {
		const res = await App.fetch(
			new Request("http://localhost/clients", {
				headers: { "cf-connecting-ip": randIp(), ...idHeaders({ caller, cfRay }) },
			}),
			env,
		);

		expect(res.status, "no credentials: the session check answers").toBe(401);
		const header = res.headers.get("x-request-id");
		if (typeof id === "string") expect(header).toBe(id);
		else expect(header).toMatch(id);
		const body = ErrorResponseSchema.parse(await res.json());
		expect(body.requestId, "the body carries the header's id").toBe(header);
	});

	it("is set before CORS answers a preflight", async () => {
		const res = await App.fetch(
			new Request("http://localhost/clients", {
				method: "OPTIONS",
				headers: {
					origin: "http://localhost:3000",
					"access-control-request-method": "GET",
					"x-request-id": "req-preflight",
				},
			}),
			env,
		);

		expect(res.status).toBe(204);
		expect(res.headers.get("x-request-id")).toBe("req-preflight");
	});
});

describe("an unexpected failure carries one id in header, body and log", () => {
	const TOKEN = "s2s-token-for-request-id-tests";
	const EXISTING_ID = "11111111-1111-4111-8111-111111111111";

	const SOURCES: (Sent & { name: string; id: string | RegExp })[] = [
		{ name: "the caller's id", caller: "abc-123_x=", cfRay: CF_RAY, id: "abc-123_x=" },
		{ name: "cf-ray", cfRay: CF_RAY, id: CF_RAY },
		{ name: "a generated UUID", id: UUID },
	];

	it.each(SOURCES)("with $name", async ({ caller, cfRay, id }) => {
		vi.mocked(getClient).mockRejectedValue(new Error("the database went away"));
		const lines: unknown[][] = [];
		vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
			lines.push(args);
		});

		const res = await App.fetch(
			new Request(`http://localhost/clients/${EXISTING_ID}`, {
				headers: {
					Authorization: `Bearer ${TOKEN}`,
					"cf-connecting-ip": randIp(),
					...idHeaders({ caller, cfRay }),
				},
			}),
			{ ...env, API_TOKEN: TOKEN },
		);

		expect(res.status).toBe(500);
		const header = res.headers.get("x-request-id");
		if (typeof id === "string") expect(header).toBe(id);
		else expect(header).toMatch(id);
		const body = ErrorResponseSchema.parse(await res.json());
		expect(body.requestId, "the body carries the header's id").toBe(header);
		expect(lines, "one log record").toHaveLength(1);
		const record = JSON.parse(String(lines[0]?.[0])) as { requestId: string };
		expect(record.requestId, "the log record carries the header's id").toBe(header);
	});
});
