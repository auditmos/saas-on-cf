import { AppError } from "@repo/data-ops/errors";
import { describe, expect, it } from "vitest";
import { arrivesAs, arrivesWithoutAdapters } from "@/test/server-fn-harness";

describe("appErrorAdapter — an AppError crosses the server-function boundary whole", () => {
	it("takes precedence over router-core's ShallowErrorPlugin", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
		});
	});

	it("keeps an empty field: a string is present, the empty string included", async () => {
		const arrived = (await arrivesAs(new AppError("Invalid input", "VALIDATION", 400, ""))).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toHaveProperty("field", "");
	});

	it("keeps an AppError without a field free of a field key", async () => {
		const arrived = (await arrivesAs(new AppError("Client not found", "NOT_FOUND", 404))).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({ code: "NOT_FOUND", status: 404 });
		expect(Object.hasOwn(arrived as object, "field")).toBe(false);
	});

	it("carries the requestId the server-function boundary set", async () => {
		const thrown = new AppError("Internal server error", "INTERNAL", 500);
		thrown.requestId = "8f1c2d3e4a5b6c7d-WAW";

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({ code: "INTERNAL", requestId: "8f1c2d3e4a5b6c7d-WAW" });
	});

	it("keeps an AppError without a requestId free of a requestId key", async () => {
		const { payload, error } = await arrivesAs(new AppError("Client not found", "NOT_FOUND", 404));

		expect(Object.hasOwn(error as object, "requestId")).toBe(false);
		expect(payload).not.toContain("requestId");
	});

	it("without the adapter, ShallowErrorPlugin keeps only the message (the control)", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesWithoutAdapters(thrown)).error;

		expect(arrived).not.toBeInstanceOf(AppError);
		expect(arrived).toBeInstanceOf(Error);
		expect(arrived).not.toHaveProperty("code");
	});
});
