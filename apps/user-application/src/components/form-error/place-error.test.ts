import { AppError } from "@repo/data-ops/errors";
import { describe, expect, it } from "vitest";
import { errorAlert, placeError } from "@/components/form-error";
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

/** An `AppError` as the server-function boundary hands it on: with the request's id. */
const withRequestId = (error: AppError, requestId: string): AppError =>
	Object.assign(error, { requestId });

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
		{
			error: withRequestId(new AppError("Internal server error", "INTERNAL", 500), "r-5"),
			shown: wholeForm("Internal server error", "Request ID: r-5"),
		},
		{
			error: withRequestId(new AppError("Email already exists", "CONFLICT", 409, "email"), "r-6"),
			shown: underInput("email", "Email already exists"),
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

// The whole-form text for anything a page or a loader can throw. The catch
// boundary's own fallback decides what a non-`Error` or an empty message shows.
const UNEXPECTED = "An unexpected error occurred";

const THROWN: Array<{
	thrown: string;
	error: unknown;
	alert: { message: string; reference: string | null };
}> = [
	{
		thrown: "ApiError with a request id",
		error: new ApiError("Internal server error", 500, "INTERNAL", undefined, "r-1"),
		alert: { message: "Internal server error", reference: "Request ID: r-1" },
	},
	{
		thrown: "ApiError with a request id and a field no input has",
		error: new ApiError("Invalid ID format", 400, "VALIDATION", "id", "r-2"),
		alert: { message: "Invalid ID format", reference: "Request ID: r-2" },
	},
	{
		thrown: "ApiError without a request id",
		error: new ApiError("Failed to fetch clients", 502),
		alert: { message: "Failed to fetch clients", reference: null },
	},
	{
		thrown: "ApiError with an empty message",
		error: new ApiError("", 502, undefined, undefined, "r-3"),
		alert: { message: UNEXPECTED, reference: "Request ID: r-3" },
	},
	{
		thrown: "AppError",
		error: new AppError("Client not found", "NOT_FOUND", 404),
		alert: { message: "Client not found", reference: null },
	},
	{
		thrown: "AppError INTERNAL",
		error: new AppError("Internal server error", "INTERNAL", 500),
		alert: { message: "Internal server error", reference: null },
	},
	{
		thrown: "AppError INTERNAL with a request id",
		error: withRequestId(new AppError("Internal server error", "INTERNAL", 500), "r-7"),
		alert: { message: "Internal server error", reference: "Request ID: r-7" },
	},
	{
		thrown: "AppError with a request id and a field no input has",
		error: withRequestId(new AppError("Invalid ID format", "VALIDATION", 400, "id"), "r-8"),
		alert: { message: "Invalid ID format", reference: "Request ID: r-8" },
	},
	{
		thrown: "AppError with an empty request id",
		error: withRequestId(new AppError("Client not found", "NOT_FOUND", 404), ""),
		alert: { message: "Client not found", reference: null },
	},
	{
		thrown: "plain Error",
		error: new Error("Network down"),
		alert: { message: "Network down", reference: null },
	},
	{
		thrown: "Error with an empty message",
		error: new Error(""),
		alert: { message: UNEXPECTED, reference: null },
	},
	{ thrown: "a string", error: "boom", alert: { message: UNEXPECTED, reference: null } },
	{ thrown: "a number", error: 42, alert: { message: UNEXPECTED, reference: null } },
	{
		thrown: "an object with message and requestId",
		error: { message: "x", requestId: "r-9" },
		alert: { message: UNEXPECTED, reference: null },
	},
];

describe("errorAlert — the whole-form text for anything thrown", () => {
	it.each(THROWN)("$thrown", ({ error, alert }) => {
		expect(errorAlert(error)).toEqual(alert);
	});

	it.each([null, undefined])(
		"%s gives the fallback (the boundary always shows something)",
		(error) => {
			expect(errorAlert(error)).toEqual({ message: UNEXPECTED, reference: null });
		},
	);
});

describe("placeError — a page's whole-form alert is errorAlert for every thrown form", () => {
	it.each(THROWN)("$thrown, page without inputs", ({ error, alert }) => {
		expect(placeError(error, [])).toEqual({ fields: {}, form: alert });
	});

	it.each(THROWN)("$thrown, page with inputs name, surname, email", ({ error, alert }) => {
		expect(placeError(error, INPUTS)).toEqual({ fields: {}, form: alert });
	});
});
