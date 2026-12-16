import { describe, expect, it } from "vitest";
import { ApiError, toApiError } from "@/core/errors";
import { arrivesAs } from "@/test/server-fn-harness";

describe("apiErrorAdapter — an ApiError crosses the server-function boundary whole", () => {
	it("arrives as an ApiError with the same five fields", async () => {
		const thrown = new ApiError("Email already exists", 409, "CONFLICT", "email", "r-1");

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(ApiError);
		expect(fieldsOf(arrived as ApiError)).toEqual(fieldsOf(thrown));
	});

	it("arrives with the optional fields still undefined", async () => {
		const thrown = new ApiError("Failed to delete client", 502);

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(ApiError);
		expect(fieldsOf(arrived as ApiError)).toEqual({
			message: "Failed to delete client",
			status: 502,
			code: undefined,
			field: undefined,
			requestId: undefined,
		});
	});
});

/** The five fields of an `ApiError`, read off the instance. */
function fieldsOf(error: ApiError) {
	const { message, status, code, field, requestId } = error;
	return { message, status, code, field, requestId };
}

describe("toApiError — a failed response from data-service", () => {
	it("keeps all five fields of the contract body", async () => {
		const res = Response.json(
			{ error: "Email already exists", code: "CONFLICT", field: "email", requestId: "r-1" },
			{ status: 409 },
		);

		const error = await toApiError(res, "Failed to create client");

		expect(error).toBeInstanceOf(ApiError);
		expect(error.name).toBe("ApiError");
		expect(fieldsOf(error)).toEqual({
			message: "Email already exists",
			status: 409,
			code: "CONFLICT",
			field: "email",
			requestId: "r-1",
		});
	});

	// A gateway can answer before the Worker does, with an HTML page.
	it("gives the fallback, the real status and the header's request id for an HTML 502", async () => {
		const res = new Response("<html>502 Bad Gateway</html>", {
			status: 502,
			headers: { "Content-Type": "text/html", "X-Request-Id": "r-2" },
		});

		const error = await toApiError(res, "Failed to delete client");

		expect(fieldsOf(error)).toEqual({
			message: "Failed to delete client",
			status: 502,
			code: undefined,
			field: undefined,
			requestId: "r-2",
		});
	});

	it("gives the fallback and the real status for an empty body", async () => {
		const error = await toApiError(new Response(null, { status: 503 }), "Failed to fetch clients");

		expect(fieldsOf(error)).toEqual({
			message: "Failed to fetch clients",
			status: 503,
			code: undefined,
			field: undefined,
			requestId: undefined,
		});
	});

	it("prefers the body's request id to the header's", async () => {
		const res = Response.json(
			{ error: "Client not found", code: "NOT_FOUND", requestId: "r-body" },
			{ status: 404, headers: { "X-Request-Id": "r-header" } },
		);

		expect((await toApiError(res, "Failed")).requestId).toBe("r-body");
	});

	it("gives code undefined for a code outside the contract", async () => {
		const res = Response.json(
			{ error: "Odd", code: "SOMETHING_ELSE", requestId: "r-5" },
			{ status: 400 },
		);

		const error = await toApiError(res, "Failed");

		expect(error.code).toBeUndefined();
		expect(error.message).toBe("Odd");
	});

	it.each([
		"VALIDATION",
		"BAD_REQUEST",
		"UNAUTHORIZED",
		"FORBIDDEN",
		"NOT_FOUND",
		"CONFLICT",
		"RATE_LIMITED",
		"INTERNAL",
		"NOT_APPROVED",
	])("keeps the code %s", async (code) => {
		const error = await toApiError(Response.json({ error: "e", code }, { status: 400 }), "Failed");

		expect(error.code).toBe(code);
	});

	it("drops a field and a request id that are not strings, and an empty message", async () => {
		const res = Response.json({ error: "", code: 7, field: 42, requestId: 9 }, { status: 418 });

		expect(fieldsOf(await toApiError(res, "Failed"))).toEqual({
			message: "Failed",
			status: 418,
			code: undefined,
			field: undefined,
			requestId: undefined,
		});
	});
});
