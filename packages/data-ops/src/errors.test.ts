import { readFileSync } from "node:fs";
import { z } from "zod";
import {
	AppError,
	codeForStatus,
	type ErrorCode,
	ErrorResponseSchema,
	InvariantError,
	isUniqueViolation,
	type Result,
	unwrap,
	validationError,
} from "./errors";

/**
 * The contract's status table (#72, point 2). Every row is a status a test can
 * name; the 4xx and 5xx ranges are probed at both ends.
 */
describe("codeForStatus", () => {
	it.each([
		[400, "VALIDATION"],
		[401, "UNAUTHORIZED"],
		[403, "FORBIDDEN"],
		[404, "NOT_FOUND"],
		[409, "CONFLICT"],
		[429, "RATE_LIMITED"],
		[402, "BAD_REQUEST"],
		[405, "BAD_REQUEST"],
		[418, "BAD_REQUEST"],
		[499, "BAD_REQUEST"],
		[500, "INTERNAL"],
		[503, "INTERNAL"],
		[599, "INTERNAL"],
	] satisfies [number, ErrorCode][])("maps %i to %s", (status, code) => {
		expect(codeForStatus(status)).toBe(code);
	});

	// Only a client error has a client-error code; anything else reaching an
	// error renderer is unexpected.
	it.each([0, 200, 302, 399, 600])("maps a status outside 4xx (%i) to INTERNAL", (status) => {
		expect(codeForStatus(status)).toBe("INTERNAL");
	});
});

describe("AppError", () => {
	it("carries the message, code, status and field it was built with", () => {
		const err = new AppError("Email already exists", "CONFLICT", 409, "email");

		expect(err).toBeInstanceOf(Error);
		expect(err).toMatchObject({
			name: "AppError",
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
		});
	});

	it("has no field key when none was given", () => {
		const err = new AppError("Client not found", "NOT_FOUND", 404);

		expect(err.field).toBeUndefined();
		expect("field" in err).toBe(false);
	});

	it("has no requestId key until the server-function boundary sets one", () => {
		const err = new AppError("Client not found", "NOT_FOUND", 404);

		expect("requestId" in err).toBe(false);
		err.requestId = "8f1c2d3e4a5b6c7d-WAW";
		expect(err.requestId).toBe("8f1c2d3e4a5b6c7d-WAW");
	});

	it("accepts the domain code NOT_APPROVED", () => {
		expect(new AppError("Account pending approval", "NOT_APPROVED", 403).code).toBe("NOT_APPROVED");
	});
});

describe("InvariantError", () => {
	it("is an Error but not an AppError, so the renderer treats it as unexpected", () => {
		const err = new InvariantError("database not initialised");

		expect(err).toBeInstanceOf(Error);
		expect(err).not.toBeInstanceOf(AppError);
		expect(err).toMatchObject({ name: "InvariantError", message: "database not initialised" });
	});
});

describe("unwrap", () => {
	it("returns the data of a successful result", () => {
		const result: Result<{ id: string }> = { ok: true, data: { id: "c-1" } };
		expect(unwrap(result)).toEqual({ id: "c-1" });
	});

	it("throws the AppError of a failed result, unchanged", () => {
		const error = new AppError("Client not found", "NOT_FOUND", 404);
		const result: Result<{ id: string }> = { ok: false, error };

		expect(() => unwrap(result)).toThrow(error);
	});
});

/**
 * The one mapping from a Zod failure to the error body (#72, point 5): the
 * first issue's own message, and its path joined by "." as the field.
 */
describe("validationError", () => {
	function failureOf(schema: z.ZodType, input: unknown): z.ZodError {
		const result = schema.safeParse(input);
		if (result.success) throw new Error("expected the input to fail its schema");
		return result.error;
	}

	it("answers 400 VALIDATION with the first issue's message, not Zod's error.message", () => {
		const schema = z.object({
			name: z.string().min(1, "Name is required"),
			email: z.email("Invalid email format"),
		});
		const zodError = failureOf(schema, { name: "", email: "x" });

		const err = validationError(zodError);

		expect(zodError.issues).toHaveLength(2);
		expect(err).toBeInstanceOf(AppError);
		expect(err).toMatchObject({
			message: "Name is required",
			code: "VALIDATION",
			status: 400,
			field: "name",
		});
		expect(err.message).not.toBe(zodError.message);
		expect(err.message).not.toBe(z.prettifyError(zodError));
	});

	it("joins a nested schema's path with '.'", () => {
		const schema = z.object({
			address: z.object({ zip: z.string().length(5, "Zip has 5 digits") }),
		});

		const err = validationError(failureOf(schema, { address: { zip: "1" } }));

		expect(err.message).toBe("Zip has 5 digits");
		expect(err.field).toBe("address.zip");
	});

	it("joins a numeric segment the same way", () => {
		const schema = z.object({
			items: z.array(z.object({ name: z.string().min(1, "Name is required") })),
		});

		const err = validationError(failureOf(schema, { items: [{ name: "" }] }));

		expect(err.field).toBe("items.0.name");
	});

	it("leaves field out of the object when the path is empty", () => {
		const schema = z.object({ name: z.string().optional() }).refine((data) => data.name, {
			error: "At least one field required",
		});

		const err = validationError(failureOf(schema, {}));

		expect(err.message).toBe("At least one field required");
		expect(Object.hasOwn(err, "field")).toBe(false);
		expect("field" in err).toBe(false);
	});

	it("answers Zod's generic message with no field for an error without issues", () => {
		const err = validationError(new z.ZodError([]));

		expect(err).toMatchObject({ message: "Invalid input", code: "VALIDATION", status: 400 });
		expect("field" in err).toBe(false);
	});
});

/**
 * The browser imports this module (`lib/api-client.ts` reads
 * `ErrorResponseSchema`), so it may pull in nothing but zod: no driver, no
 * node built-in, no other data-ops module.
 */
describe("errors.ts dependencies", () => {
	it("imports only from zod", () => {
		const source = readFileSync(`${import.meta.dirname}/errors.ts`, "utf8");
		const specifiers = [
			...source.matchAll(/\bfrom\s+["']([^"']+)["']/g),
			...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g),
			...source.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
		].map((m) => m[1]);

		expect(specifiers.length, "the schema needs zod").toBeGreaterThan(0);
		expect(specifiers.filter((s) => s !== "zod")).toEqual([]);
	});
});

/** The body every data-service error answers (#72, point 1). */
describe("ErrorResponseSchema", () => {
	it("reads error, code and requestId", () => {
		const body = { error: "Client not found", code: "NOT_FOUND", requestId: "req-1" };
		expect(ErrorResponseSchema.parse(body)).toEqual(body);
	});

	it("reads the field at fault when there is one", () => {
		const body = {
			error: "Email already exists",
			code: "CONFLICT",
			field: "email",
			requestId: "req-1",
		};
		expect(ErrorResponseSchema.parse(body)).toEqual(body);
	});

	it("accepts the extra fields of a prepared body, such as retryAfter", () => {
		const body = {
			error: "Too many requests",
			code: "RATE_LIMITED",
			retryAfter: 60,
			requestId: "req-1",
		};
		expect(ErrorResponseSchema.safeParse(body).success).toBe(true);
	});

	it.each([
		["error", { code: "NOT_FOUND", requestId: "req-1" }],
		["code", { error: "Client not found", requestId: "req-1" }],
		["requestId", { error: "Client not found", code: "NOT_FOUND" }],
	])("rejects a body without %s", (_missing, body) => {
		expect(ErrorResponseSchema.safeParse(body).success).toBe(false);
	});

	it("rejects a body whose error is not a string, like zValidator's default 400", () => {
		const body = { error: { issues: [] }, code: "VALIDATION", requestId: "req-1" };
		expect(ErrorResponseSchema.safeParse(body).success).toBe(false);
	});

	it("rejects a body that is not an object", () => {
		expect(ErrorResponseSchema.safeParse("<html>Bad gateway</html>").success).toBe(false);
		expect(ErrorResponseSchema.safeParse(null).success).toBe(false);
	});
});

describe("isUniqueViolation", () => {
	it("returns true for a DrizzleQueryError-shape with cause.code 23505", () => {
		const cause = Object.assign(new Error("duplicate key value violates unique constraint"), {
			code: "23505",
		});
		const error = new Error("Failed query: insert into ...", { cause });

		expect(isUniqueViolation(error)).toBe(true);
	});

	it("returns false when cause.code is a different pg error code", () => {
		const cause = Object.assign(new Error("foreign key violation"), { code: "23503" });
		const error = new Error("Failed query", { cause });

		expect(isUniqueViolation(error)).toBe(false);
	});

	it("returns false when the error has no cause", () => {
		expect(isUniqueViolation(new Error("Failed query"))).toBe(false);
	});

	it("returns false when cause is not an Error instance", () => {
		const error = new Error("Failed query", { cause: "raw string cause" });
		expect(isUniqueViolation(error)).toBe(false);
	});

	it("returns false for non-Error inputs", () => {
		expect(isUniqueViolation(null)).toBe(false);
		expect(isUniqueViolation(undefined)).toBe(false);
		expect(isUniqueViolation("23505")).toBe(false);
		expect(isUniqueViolation({ cause: { code: "23505" } })).toBe(false);
	});
});
