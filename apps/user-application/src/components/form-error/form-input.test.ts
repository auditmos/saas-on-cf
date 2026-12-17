// @vitest-environment happy-dom
import { render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FormInput } from "@/components/form-error";

/**
 * #86: a message under an input is tied to it and announced, whoever wrote it:
 * the form's validator (`field.state.meta.errors`) or the server (`placeError`).
 */
function renderInput(props: { errors?: readonly unknown[]; serverMessage?: string }) {
	const view = render(
		createElement(FormInput, {
			id: "email",
			label: "Email",
			value: "",
			onChange: () => {},
			...props,
		}),
	);
	const input = view.getByLabelText("Email");
	const describedBy = input.getAttribute("aria-describedby");
	const described = (describedBy ?? "").split(" ").filter(Boolean);
	return { view, input, describedBy, described };
}

/** Every element of the document with that id. */
const withId = (id: string) => document.querySelectorAll(`[id="${id}"]`);

describe("FormInput — one input with its label and its messages", () => {
	it("with no message: neither aria-invalid nor aria-describedby, and no alert", () => {
		const { view, input, describedBy } = renderInput({ errors: [], serverMessage: undefined });

		expect(input.getAttribute("aria-invalid")).toBeNull();
		expect(describedBy).toBeNull();
		expect(view.queryAllByRole("alert")).toEqual([]);
	});

	it("treats an empty server message and an empty or missing validator error as no message", () => {
		const { view, input, describedBy } = renderInput({
			errors: [undefined, null, ""],
			serverMessage: "",
		});

		expect(input.getAttribute("aria-invalid")).toBeNull();
		expect(describedBy).toBeNull();
		expect(view.queryAllByRole("alert")).toEqual([]);
	});

	it("with a validator message: aria-invalid, described by the message, which is announced", () => {
		const { view, input, described } = renderInput({ errors: ["Invalid email"] });

		expect(input.getAttribute("aria-invalid")).toBe("true");
		expect(described).toHaveLength(1);
		const [message] = view.getAllByRole("alert");
		expect(message?.textContent).toBe("Invalid email");
		expect(message?.id).toBe(described[0]);
	});

	it("with a server message: aria-invalid, described by the message, which is announced", () => {
		const { view, input, described } = renderInput({ serverMessage: "Email already exists" });

		expect(input.getAttribute("aria-invalid")).toBe("true");
		expect(described).toHaveLength(1);
		const [message] = view.getAllByRole("alert");
		expect(message?.textContent).toBe("Email already exists");
		expect(message?.id).toBe(described[0]);
	});

	it("with both: aria-invalid, described by both messages, each announced, validator first", () => {
		const { view, input, described } = renderInput({
			errors: ["Invalid email"],
			serverMessage: "Email already exists",
		});

		expect(input.getAttribute("aria-invalid")).toBe("true");
		const alerts = view.getAllByRole("alert");
		expect(alerts.map((alert) => alert.textContent)).toEqual([
			"Invalid email",
			"Email already exists",
		]);
		expect(described).toEqual(alerts.map((alert) => alert.id));
	});

	it("describes the input by one announced message per validator error", () => {
		const { view, described } = renderInput({ errors: ["Required", "Invalid email"] });

		const alerts = view.getAllByRole("alert");
		expect(alerts.map((alert) => alert.textContent)).toEqual(["Required", "Invalid email"]);
		expect(described).toEqual(alerts.map((alert) => alert.id));
	});

	it("gives each message an id that exists once in the document, derived from the input's id", () => {
		const { input, described } = renderInput({
			errors: ["Required", "Invalid email"],
			serverMessage: "Email already exists",
		});

		expect(described).toHaveLength(3);
		expect(new Set(described).size).toBe(3);
		for (const id of [input.id, ...described]) expect(withId(id)).toHaveLength(1);
		for (const id of described) expect(id.startsWith(`${input.id}-`)).toBe(true);
	});

	it("labels the input and passes its other props through", () => {
		const view = render(
			createElement(FormInput, {
				id: "password",
				label: "Password",
				type: "password",
				placeholder: "Min 8 characters",
				value: "secret",
				onChange: () => {},
			}),
		);
		const input = view.getByLabelText("Password");

		expect(input.id).toBe("password");
		expect(input.getAttribute("type")).toBe("password");
		expect(input.getAttribute("placeholder")).toBe("Min 8 characters");
		expect((input as HTMLInputElement).value).toBe("secret");
	});
});
