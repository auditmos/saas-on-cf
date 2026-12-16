import { AppError } from "@repo/data-ops/errors";
import { describe, expect, it } from "vitest";
import { placeError } from "@/components/form-error";
import { ApiError } from "@/core/errors";

const INPUTS = ["name", "surname", "email"] as const;

const underInput = (input: (typeof INPUTS)[number], message: string) => ({
	fields: { [input]: message },
	form: null,
});

const wholeForm = (message: string, reference: string | null = null) => ({
	fields: {},
	form: { message, reference },
});

describe("placeError — where a page shows a failed save (inputs name, surname, email)", () => {
	it.each([
		{
			error: new ApiError("Email already exists", 409, "CONFLICT", "email", "r-3"),
			shown: underInput("email", "Email already exists"),
		},
		{
			error: new AppError("Email already exists", "CONFLICT", 409, "email"),
			shown: underInput("email", "Email already exists"),
		},
		{
			error: new AppError(
				"Too big: expected string to have <=30 characters",
				"VALIDATION",
				400,
				"data.name",
			),
			shown: underInput("name", "Too big: expected string to have <=30 characters"),
		},
		{
			error: new ApiError("Invalid ID format", 400, "VALIDATION", "id"),
			shown: wholeForm("Invalid ID format"),
		},
		{
			error: new ApiError("Internal server error", 500, "INTERNAL", undefined, "r-4"),
			shown: wholeForm("Internal server error", "Request ID: r-4"),
		},
		{
			error: new AppError("Internal server error", "INTERNAL", 500),
			shown: wholeForm("Internal server error"),
		},
		{ error: new Error("Network down"), shown: wholeForm("Network down") },
	])('$error.name $error.field "$error.message"', ({ error, shown }) => {
		expect(placeError(error, INPUTS)).toEqual(shown);
	});

	// The whole rule: every form a `field` takes, from both error classes that carry one.
	const PLACED_UNDER: Array<[field: string, input: (typeof INPUTS)[number]]> = [
		["name", "name"],
		["surname", "surname"],
		["email", "email"],
		["data.name", "name"],
		["data.surname", "surname"],
		["data.email", "email"],
	];
	const WHOLE_FORM = [
		"id",
		"data.id",
		"data",
		"data.",
		"",
		"data.data.name",
		"name.first",
		"data.name.first",
		"Name",
		"DATA.name",
		"dataname",
	];
	const CLASSES = [
		{
			kind: "ApiError",
			make: (field: string) => new ApiError("m", 400, "VALIDATION", field, "r-9"),
		},
		{ kind: "AppError", make: (field: string) => new AppError("m", "VALIDATION", 400, field) },
	];

	describe.each(CLASSES)("$kind", ({ kind, make }) => {
		it.each(PLACED_UNDER)("field %j goes under %s", (field, input) => {
			expect(placeError(make(field), INPUTS)).toEqual(underInput(input, "m"));
		});

		it.each(WHOLE_FORM)("field %j goes to the whole form", (field) => {
			const reference = kind === "ApiError" ? "Request ID: r-9" : null;
			expect(placeError(make(field), INPUTS)).toEqual(wholeForm("m", reference));
		});
	});

	it("puts every error in the whole form on a page without inputs", () => {
		const error = new ApiError("Email already exists", 409, "CONFLICT", "email", "r-8");

		expect(placeError(error, [])).toEqual(wholeForm("Email already exists", "Request ID: r-8"));
	});

	it("shows no request id line for an ApiError without one", () => {
		expect(placeError(new ApiError("Failed to delete client", 502), [])).toEqual(
			wholeForm("Failed to delete client"),
		);
	});

	it("shows nothing when there is no error", () => {
		expect(placeError(null, INPUTS)).toEqual({ fields: {}, form: null });
		expect(placeError(undefined, INPUTS)).toEqual({ fields: {}, form: null });
	});
});
