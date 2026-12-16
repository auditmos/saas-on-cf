import { env } from "cloudflare:test";
import {
	type ClientCreateInput,
	ClientCreateRequestSchema,
	createClient,
	getClients,
	IdParamSchema,
	type PaginationRequest,
	PaginationRequestSchema,
	updateClient,
} from "@repo/data-ops/client";
import { Hono } from "hono";
import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { App } from "./app";
import { validate } from "./validation";

vi.mock("@repo/data-ops/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@repo/data-ops/client")>()),
	getClients: vi.fn(),
	createClient: vi.fn(),
	updateClient: vi.fn(),
}));

/**
 * A request that fails its schema answers the contract body (#72, point 5)
 * through `onErrorHandler`: 400 `VALIDATION`, the first issue's own message,
 * its path as `field`, and the request id. The messages are the ones the
 * schemas in `@repo/data-ops/client/schema` declare, or Zod's defaults.
 */
const TOKEN = "s2s-token-for-validation-tests";
const REQUEST_ID = "req-74";
const UUID = "11111111-1111-4111-8111-111111111111";
const ADA = { id: UUID, name: "Ada", surname: "Lovelace", email: "ada@example.com" };

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

interface Call {
	method: string;
	path: string;
	/** Sent verbatim, with `Content-Type: application/json` unless `contentType` says otherwise. */
	body?: string;
	contentType?: string | null;
}

function callApi({ method, path, body, contentType = "application/json" }: Call) {
	const headers: Record<string, string> = {
		Authorization: `Bearer ${TOKEN}`,
		"cf-connecting-ip": randIp(),
		"x-request-id": REQUEST_ID,
	};
	if (body !== undefined && contentType !== null) headers["Content-Type"] = contentType;
	return App.fetch(new Request(`http://localhost/clients${path}`, { method, headers, body }), {
		...env,
		API_TOKEN: TOKEN,
	});
}

const json = (value: unknown) => JSON.stringify(value);

interface Row {
	request: string;
	call: Call;
	error: string;
	field?: string;
}

const ROWS: Row[] = [
	{
		request: "POST /clients with an invalid email",
		call: {
			method: "POST",
			path: "",
			body: json({ name: "Ada", surname: "Lovelace", email: "ada@example" }),
		},
		error: "Invalid email format",
		field: "email",
	},
	{
		request: "POST /clients with three invalid fields reports only the first",
		call: { method: "POST", path: "", body: json({ name: "", surname: "", email: "x" }) },
		error: "Name is required",
		field: "name",
	},
	{
		request: "POST /clients with a 31-character name",
		call: {
			method: "POST",
			path: "",
			body: json({ name: "A".repeat(31), surname: "Lovelace", email: "ada@example.com" }),
		},
		error: "Name must be at most 30 characters",
		field: "name",
	},
	{
		request: "GET /clients?limit=abc",
		call: { method: "GET", path: "?limit=abc" },
		error: "Invalid input: expected number, received NaN",
		field: "limit",
	},
	{
		request: "GET /clients/not-a-uuid",
		call: { method: "GET", path: "/not-a-uuid" },
		error: "Invalid ID format",
		field: "id",
	},
	{
		request: "PUT /clients/<uuid> with an empty object",
		call: { method: "PUT", path: `/${UUID}`, body: json({}) },
		error: "At least one field required",
	},
	{
		request: "POST /clients with a body that is not JSON",
		call: { method: "POST", path: "", body: "{not json" },
		error: "Malformed JSON in request body",
	},
];

describe("a request that fails its schema answers 400 VALIDATION", () => {
	beforeEach(() => {
		vi.mocked(getClients).mockReset();
		vi.mocked(createClient).mockReset();
		vi.mocked(updateClient).mockReset();
	});

	it.each(ROWS)("$request", async ({ call, error, field }) => {
		const res = await callApi(call);
		const body: unknown = await res.json();

		expect(res.status).toBe(400);
		expect(body).toStrictEqual({
			error,
			code: "VALIDATION",
			...(field === undefined ? {} : { field }),
			requestId: REQUEST_ID,
		});
		expect(res.headers.get("x-request-id")).toBe(REQUEST_ID);
		expect(getClients).not.toHaveBeenCalled();
		expect(createClient).not.toHaveBeenCalled();
		expect(updateClient).not.toHaveBeenCalled();
	});

	it("reads a body sent without a JSON Content-Type as {} and reports the first missing field", async () => {
		const res = await callApi({ method: "POST", path: "", body: "{not json", contentType: null });

		expect(res.status).toBe(400);
		expect(await res.json()).toStrictEqual({
			error: "Invalid input: expected string, received undefined",
			code: "VALIDATION",
			field: "name",
			requestId: REQUEST_ID,
		});
	});

	it("lets a 30-character name through to the service", async () => {
		const created = { ...ADA, name: "A".repeat(30) };
		vi.mocked(createClient).mockResolvedValue(created);

		const res = await callApi({
			method: "POST",
			path: "",
			body: json({ name: created.name, surname: "Lovelace", email: "ada@example.com" }),
		});

		expect(res.status).toBe(201);
		expect(await res.json()).toEqual(created);
	});
});

/** `zValidator` stays, wrapped, for this typing; `tsc` checks the assertions. */
describe("validate keeps c.req.valid() typed and answers the parsed value", () => {
	it("types each target as its schema's output", async () => {
		const app = new Hono().post(
			"/:id",
			validate("param", IdParamSchema),
			validate("query", PaginationRequestSchema),
			validate("json", ClientCreateRequestSchema),
			(c) => {
				expectTypeOf(c.req.valid("param")).toEqualTypeOf<{ id: string }>();
				expectTypeOf(c.req.valid("query")).toEqualTypeOf<PaginationRequest>();
				expectTypeOf(c.req.valid("json")).toEqualTypeOf<ClientCreateInput>();
				return c.json({ ...c.req.valid("param"), ...c.req.valid("query") }, 200);
			},
		);

		const res = await app.request(`/${UUID}?limit=5`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: json({ name: "Ada", surname: "Lovelace", email: "ada@example.com" }),
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ id: UUID, limit: 5, offset: 0 });
	});
});
