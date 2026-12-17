// @vitest-environment happy-dom
import { AppError } from "@repo/data-ops/errors";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { placeError, usePlacedError } from "@/components/form-error";
import { ApiError } from "@/core/errors";

/**
 * #86: a server message under an input goes when the user changes that input,
 * and stays gone until a later submit fails with one. The page calls
 * `changed(input)` from the input's `onChange`; a new submit gives a new error.
 */
const INPUTS = ["name", "surname", "email"] as const;

const taken = () => new AppError("Email already exists", "CONFLICT", 409, "email");

function mount(error: unknown) {
	return renderHook(({ error }) => usePlacedError(error, INPUTS), { initialProps: { error } });
}

describe("usePlacedError — placeError, minus the server messages of inputs changed since", () => {
	it.each([
		{ case: "no error", error: null },
		{ case: "a field error", error: taken() },
		{
			case: "a data.<input> field error",
			error: new AppError("Required", "VALIDATION", 400, "data.name"),
		},
		{
			case: "a whole-form error",
			error: new ApiError("Internal server error", 500, "INTERNAL", undefined, "r-1"),
		},
	])("places $case as placeError does until an input changes", ({ error }) => {
		const { result } = mount(error);

		const { fields, form } = placeError(error, INPUTS);
		expect(result.current.fields).toEqual(fields);
		expect(result.current.form).toEqual(form);
	});

	it("drops the server message of the input that changed", () => {
		const { result } = mount(taken());
		expect(result.current.fields.email).toBe("Email already exists");

		act(() => result.current.changed("email"));

		expect(result.current.fields).toEqual({});
	});

	it("keeps the server message of an input that did not change", () => {
		const { result } = mount(taken());

		act(() => result.current.changed("name"));
		act(() => result.current.changed("surname"));

		expect(result.current.fields).toEqual({ email: "Email already exists" });
	});

	it("does not bring the message back while the same error stands, whatever the input changes to", () => {
		const error = taken();
		const { result, rerender } = mount(error);

		act(() => result.current.changed("email"));
		act(() => result.current.changed("email"));
		rerender({ error });

		expect(result.current.fields).toEqual({});
	});

	it("shows the message again when a later submit fails with the same one", () => {
		const { result, rerender } = mount(taken());
		act(() => result.current.changed("email"));

		// mutation.reset() then a failed mutate(): no error, then a new one.
		rerender({ error: null });
		rerender({ error: taken() });

		expect(result.current.fields).toEqual({ email: "Email already exists" });
	});

	it("shows a later error's message even without a reset in between", () => {
		const { result, rerender } = mount(taken());
		act(() => result.current.changed("email"));

		rerender({ error: taken() });

		expect(result.current.fields).toEqual({ email: "Email already exists" });
	});

	it("does not let a change made before an error hide that error's message", () => {
		const { result, rerender } = mount(null);
		act(() => result.current.changed("email"));

		rerender({ error: taken() });

		expect(result.current.fields).toEqual({ email: "Email already exists" });
	});

	it("keeps the whole-form alert when an input changes", () => {
		const error = new ApiError("Internal server error", 500, "INTERNAL", undefined, "r-1");
		const { result } = mount(error);

		act(() => result.current.changed("email"));

		expect(result.current.form).toEqual({
			message: "Internal server error",
			reference: "Request ID: r-1",
		});
	});
});
