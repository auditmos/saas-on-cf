// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	announced,
	describedBy,
	duplicateIds,
	expectNoMessage,
	openPage,
	type,
} from "@/test/form-page";

/**
 * #86 on the sign-in and sign-up form: each validator message is tied to its
 * input and announced. Better Auth's errors carry no field, so no server
 * message ever stands under an input here.
 */

// No request leaves the test: the form is only typed into, never submitted.
vi.mock("@/lib/auth-client", () => ({
	authClient: { signIn: { email: vi.fn() }, signUp: { email: vi.fn() } },
}));

type Input = "name" | "email" | "password";
const LABEL: Record<Input, string> = { name: "Name", email: "Email", password: "Password" };

/** A value each validator rejects, and what it says. */
const INVALID: Record<Input, { steps: string[]; message: string }> = {
	name: { steps: ["x", ""], message: "Name is required" },
	email: { steps: ["not-an-email"], message: "Invalid email" },
	password: { steps: ["short"], message: "Min 8 characters" },
};

const FORMS = [
	{
		page: "signin",
		load: () => import("@/routes/signin"),
		inputs: ["email", "password"] as Input[],
	},
	{
		page: "signup",
		load: () => import("@/routes/signup"),
		inputs: ["name", "email", "password"] as Input[],
	},
];

function typeInvalid(input: Input) {
	for (const value of INVALID[input].steps) type(LABEL[input], value);
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe.each(FORMS)("$page: each validator message is tied to its input and announced", (form) => {
	it("leaves every input without aria-invalid or aria-describedby while it has no message", async () => {
		await openPage(form.load, `/${form.page}`);

		for (const input of form.inputs) expectNoMessage(LABEL[input]);
	});

	it.each(form.inputs)("describes %s by its validator message, announced", async (input) => {
		await openPage(form.load, `/${form.page}`);

		typeInvalid(input);

		expect(describedBy(LABEL[input])).toMatchObject({
			ariaInvalid: "true",
			messages: [announced(INVALID[input].message)],
		});
		for (const other of form.inputs.filter((each) => each !== input)) {
			expectNoMessage(LABEL[other]);
		}
	});

	it("names only ids that exist, once each, and no two elements share an id", async () => {
		await openPage(form.load, `/${form.page}`);

		for (const input of form.inputs) typeInvalid(input);

		for (const input of form.inputs) {
			expect(describedBy(LABEL[input]).messages).toEqual([announced(INVALID[input].message)]);
		}
		expect(duplicateIds()).toEqual([]);
	});
});
