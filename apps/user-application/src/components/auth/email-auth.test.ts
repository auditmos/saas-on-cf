// @vitest-environment happy-dom
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	announced,
	describedBy,
	duplicateIds,
	expectNoMessage,
	openPage,
	submitFrom,
	type,
} from "@/test/form-page";

/**
 * #86 on the sign-in and sign-up form: each validator message is tied to its
 * input and announced. Better Auth's errors carry no field, so no server
 * message ever stands under an input here.
 *
 * #93: a submit that fails shows its message in the form's alert, read from
 * the mutation's state, and leaves no promise rejection unhandled.
 */

// The network is the boundary: Better Auth's client is mocked, so no request leaves the test.
const auth = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({
	authClient: { signIn: { email: auth.signIn }, signUp: { email: auth.signUp } },
}));

type Input = "name" | "email" | "password";
const LABEL: Record<Input, string> = { name: "Name", email: "Email", password: "Password" };

/** A value each validator rejects, and what it says. */
const INVALID: Record<Input, { steps: string[]; message: string }> = {
	name: { steps: ["x", ""], message: "Name is required" },
	email: { steps: ["not-an-email"], message: "Invalid email" },
	password: { steps: ["short"], message: "Min 8 characters" },
};

/** A value each validator accepts. */
const VALID: Record<Input, string> = {
	name: "Ada",
	email: "ada@example.com",
	password: "correct-horse",
};

const SIGNIN = {
	page: "signin",
	load: () => import("@/routes/signin"),
	inputs: ["email", "password"] as Input[],
};
const SIGNUP = {
	page: "signup",
	load: () => import("@/routes/signup"),
	inputs: ["name", "email", "password"] as Input[],
};
const FORMS = [SIGNIN, SIGNUP];

function typeInvalid(input: Input) {
	for (const value of INVALID[input].steps) type(LABEL[input], value);
}

/** Fills every input with a value its validator accepts and submits, as pressing Enter does. */
function submitValid(form: { inputs: Input[] }) {
	for (const input of form.inputs) type(LABEL[input], VALID[input]);
	submitFrom(LABEL.email);
}

/** The text of the one alert on the page, or null when none shows. */
const alertText = () => screen.queryByRole("alert")?.textContent ?? null;

/** Every rejection nobody handled, from Node and from the page. */
const unhandled: unknown[] = [];
const onProcessRejection = (reason: unknown) => {
	unhandled.push(reason);
};
const onWindowRejection = (event: PromiseRejectionEvent) => {
	unhandled.push(event.reason);
};

/** Lets a macrotask pass, after which Node has reported any rejection left unhandled. */
async function unhandledRejections(): Promise<unknown[]> {
	await new Promise((resolve) => setTimeout(resolve, 0));
	return [...unhandled];
}

beforeEach(() => {
	vi.resetAllMocks();
	unhandled.length = 0;
	process.on("unhandledRejection", onProcessRejection);
	window.addEventListener("unhandledrejection", onWindowRejection);
});

afterEach(() => {
	process.off("unhandledRejection", onProcessRejection);
	window.removeEventListener("unhandledrejection", onWindowRejection);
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

describe("submitting: a failure shows its message in the alert and leaves no rejection unhandled", () => {
	it("sign-in, Better Auth answers with an error", async () => {
		auth.signIn.mockResolvedValue({
			data: null,
			error: { message: "Invalid email or password", status: 401 },
		});
		await openPage(SIGNIN.load, "/signin");

		submitValid(SIGNIN);

		await waitFor(() => expect(alertText()).toBe("Invalid email or password"));
		expect(await unhandledRejections()).toEqual([]);
	});

	it("sign-up, Better Auth answers with an error", async () => {
		auth.signUp.mockResolvedValue({
			data: null,
			error: { message: "User already exists. Use another email.", status: 422 },
		});
		await openPage(SIGNUP.load, "/signup");

		submitValid(SIGNUP);

		await waitFor(() => expect(alertText()).toBe("User already exists. Use another email."));
		expect(await unhandledRejections()).toEqual([]);
	});

	it("sign-in, throttled by the rate limiter: says to wait, though its body has no message", async () => {
		auth.signIn.mockResolvedValue({
			data: null,
			error: { error: "Too many requests", code: "RATE_LIMITED", retryAfter: 60, status: 429 },
		});
		await openPage(SIGNIN.load, "/signin");

		submitValid(SIGNIN);

		await waitFor(() =>
			expect(alertText()).toBe("Too many attempts. Wait a minute, then try again."),
		);
	});

	// What the call can reject with, and what the alert says: an error's message, else the fallback.
	it.each([
		{
			thrown: "a TypeError with a message",
			reason: new TypeError("Failed to fetch"),
			shown: "Failed to fetch",
		},
		{
			thrown: "an Error with an empty message",
			reason: new Error(""),
			shown: "Something went wrong",
		},
		{ thrown: "a string", reason: "offline", shown: "Something went wrong" },
		{ thrown: "undefined", reason: undefined, shown: "Something went wrong" },
	])(
		"sign-in, the call itself rejects with $thrown: the alert shows $shown",
		async ({ reason, shown }) => {
			auth.signIn.mockRejectedValue(reason);
			await openPage(SIGNIN.load, "/signin");

			submitValid(SIGNIN);

			await waitFor(() => expect(alertText()).toBe(shown));
			expect(await unhandledRejections()).toEqual([]);
		},
	);

	it("sign-in, a second submit after a failure: the first alert is gone while it is pending, then the new one shows", async () => {
		let answer: (value: unknown) => void = () => {};
		auth.signIn
			.mockResolvedValueOnce({
				data: null,
				error: { message: "Invalid email or password", status: 401 },
			})
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						answer = resolve;
					}),
			);
		await openPage(SIGNIN.load, "/signin");
		submitValid(SIGNIN);
		await waitFor(() => expect(alertText()).toBe("Invalid email or password"));

		submitFrom(LABEL.email);

		await waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(2));
		await screen.findByRole("button", { name: "Loading..." });
		expect(alertText()).toBeNull();

		answer({ data: null, error: { message: "Too many requests", status: 429 } });

		await waitFor(() => expect(alertText()).toBe("Too many requests"));
		expect(await unhandledRejections()).toEqual([]);
	});
});

describe("submitting: a success (unchanged)", () => {
	it("sign-in navigates to /dashboard and shows no alert", async () => {
		auth.signIn.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
		const { router } = await openPage(SIGNIN.load, "/signin");

		submitValid(SIGNIN);

		await waitFor(() => expect(router.state.location.pathname).toBe("/dashboard"));
		expect(auth.signIn).toHaveBeenCalledWith({
			email: VALID.email,
			password: VALID.password,
		});
		expect(alertText()).toBeNull();
		expect(await unhandledRejections()).toEqual([]);
	});

	it("sign-up shows the Account Created card and no alert", async () => {
		auth.signUp.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
		const { router } = await openPage(SIGNUP.load, "/signup");

		submitValid(SIGNUP);

		await screen.findByText("Account Created");
		expect(auth.signUp).toHaveBeenCalledWith({
			name: VALID.name,
			email: VALID.email,
			password: VALID.password,
		});
		expect(router.state.location.pathname).toBe("/signup");
		expect(alertText()).toBeNull();
		expect(await unhandledRejections()).toEqual([]);
	});
});
