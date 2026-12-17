// @vitest-environment happy-dom
import { AppError, type ErrorCode } from "@repo/data-ops/errors";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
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
 * #86 on the six create and update pages: every message under an input, the
 * validator's or the server's, is tied to the input and announced; a server
 * message goes when its input changes, until a later submit brings it back.
 *
 * Each page is its real route module under a router, in a DOM. Only what
 * reaches the network is replaced: the server functions and the API client.
 */

const fn = vi.hoisted(() => ({
	getDirect: vi.fn(),
	createDirect: vi.fn(),
	updateDirect: vi.fn(),
	getBinding: vi.fn(),
	createBinding: vi.fn(),
	updateBinding: vi.fn(),
	getApi: vi.fn(),
	createApi: vi.fn(),
	updateApi: vi.fn(),
}));

vi.mock("@/core/functions/clients/direct", () => ({
	getClientDirect: fn.getDirect,
	getClientsDirect: vi.fn(),
	createClientDirect: fn.createDirect,
	updateClientDirect: fn.updateDirect,
	deleteClientDirect: vi.fn(),
}));

vi.mock("@/core/functions/clients/binding", () => ({
	getClientBinding: fn.getBinding,
	getClientsBinding: vi.fn(),
	createClientBinding: fn.createBinding,
	updateClientBinding: fn.updateBinding,
	deleteClientBinding: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
	fetchClient: fn.getApi,
	fetchClients: vi.fn(),
	createClientApi: fn.createApi,
	updateClientApi: fn.updateApi,
	deleteClientApi: vi.fn(),
}));

type Input = "name" | "surname" | "email";
const INPUTS: readonly Input[] = ["name", "surname", "email"];
const LABEL: Record<Input, string> = { name: "Name", surname: "Surname", email: "Email" };

const UUID = "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01";
const CLIENT = { id: UUID, name: "Ada", surname: "Lovelace", email: "ada@example.com" };
/** What the tests save: each differs from `CLIENT`, so an update sends all three. */
const VALUES: Record<Input, string> = {
	name: "Grace",
	surname: "Hopper",
	email: "grace@example.com",
};

const TOO_LONG = "Too big: expected string to have <=30 characters";
/** What the server answers about each input: a taken email, or a name its schema rejects. */
const SERVER: Record<Input, { message: string; code: ErrorCode; status: number }> = {
	name: { message: TOO_LONG, code: "VALIDATION", status: 400 },
	surname: { message: TOO_LONG, code: "VALIDATION", status: 400 },
	email: { message: "Email already exists", code: "CONFLICT", status: 409 },
};

/** The error as it arrives in the browser: `field` is where the server said it. */
const appError = (field: string, input: Input) =>
	new AppError(SERVER[input].message, SERVER[input].code, SERVER[input].status, field);
const apiError = (input: Input) =>
	new ApiError(SERVER[input].message, SERVER[input].status, SERVER[input].code, input, "req-1");

const createPage = (pattern: "direct" | "binding" | "api") => ({
	required: (input: Input) => `${LABEL[input]} is required`,
	url: `/dashboard/${pattern}/create`,
});
const updatePage = (pattern: "direct" | "binding" | "api") => ({
	required: (_: Input) => "Required",
	url: `/dashboard/${pattern}/update?clientId=${UUID}&editing=false`,
});

const FORMS = [
	{
		page: "direct/create",
		...createPage("direct"),
		load: () => import("@/routes/_auth/dashboard/direct/create"),
		save: fn.createDirect,
		serverError: (input: Input) => appError(input, input),
	},
	{
		page: "binding/create",
		...createPage("binding"),
		load: () => import("@/routes/_auth/dashboard/binding/create"),
		save: fn.createBinding,
		serverError: apiError,
	},
	{
		page: "api/create",
		...createPage("api"),
		load: () => import("@/routes/_auth/dashboard/api/create"),
		save: fn.createApi,
		serverError: apiError,
	},
	{
		page: "direct/update",
		...updatePage("direct"),
		load: () => import("@/routes/_auth/dashboard/direct/update"),
		save: fn.updateDirect,
		// The validator reports `data.<input>` through the `{ id, data }` wrapper; a taken email is `email`.
		serverError: (input: Input) => appError(input === "email" ? "email" : `data.${input}`, input),
	},
	{
		page: "binding/update",
		...updatePage("binding"),
		load: () => import("@/routes/_auth/dashboard/binding/update"),
		save: fn.updateBinding,
		serverError: apiError,
	},
	{
		page: "api/update",
		...updatePage("api"),
		load: () => import("@/routes/_auth/dashboard/api/update"),
		save: fn.updateApi,
		serverError: apiError,
	},
];

type Form = (typeof FORMS)[number];

const isUpdate = (form: Form) => form.page.endsWith("/update");

/** The page with its form showing: an update page's after Edit, filled with the client. */
async function openForm(form: Form) {
	await openPage(form.load, form.url);
	if (isUpdate(form)) {
		fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
		await screen.findByLabelText("Name");
	}
}

/** Every failed save from now on rejects with a new error about `input`, as each request does. */
function rejectSaves(form: Form, input: Input) {
	form.save.mockImplementation(async () => {
		throw form.serverError(input);
	});
}

/** The next save stays pending until the returned function fails it with an error about `input`. */
function holdSave(form: Form, input: Input) {
	let fail: (error: unknown) => void = () => {};
	form.save.mockImplementation(
		() =>
			new Promise((_, reject) => {
				fail = reject;
			}),
	);
	return () => fail(form.serverError(input));
}

/** A valid value other than `VALUES`, so typing it is a change. */
const OTHER_VALID: Record<Input, string> = {
	name: "Grace2",
	surname: "Hopper2",
	email: "grace2@example.com",
};

/** Fills every input with `VALUES` and submits; resolves once the server's message about `input` shows. */
async function submitRejected(form: Form, input: Input) {
	rejectSaves(form, input);
	for (const each of INPUTS) type(LABEL[each], VALUES[each]);
	submitFrom("Email");
	await waitFor(() => expect(describedBy(LABEL[input]).messages).toHaveLength(1));
}

/** A value the form's validator rejects. */
function typeInvalid(input: Input) {
	if (input === "email") {
		type("Email", "not-an-email");
	} else {
		type(LABEL[input], "x");
		type(LABEL[input], "");
	}
}
const validatorMessage = (form: Form, input: Input) =>
	input === "email" ? "Invalid email" : form.required(input);

beforeEach(() => {
	vi.clearAllMocks();
	fn.getDirect.mockImplementation(async () => CLIENT);
	fn.getBinding.mockImplementation(async () => CLIENT);
	fn.getApi.mockImplementation(async () => CLIENT);
});

describe.each(FORMS)("$page: each message under an input is tied to it and announced", (form) => {
	it("leaves every input without aria-invalid or aria-describedby while it has no message", async () => {
		await openForm(form);

		for (const input of INPUTS) expectNoMessage(LABEL[input]);
	});

	it.each(INPUTS)("describes %s by its validator message, announced", async (input) => {
		await openForm(form);

		typeInvalid(input);

		expect(describedBy(LABEL[input])).toMatchObject({
			ariaInvalid: "true",
			messages: [announced(validatorMessage(form, input))],
		});
		for (const other of INPUTS.filter((each) => each !== input)) expectNoMessage(LABEL[other]);
	});

	it.each(INPUTS)("describes %s by the server's message about it, announced", async (input) => {
		await openForm(form);

		await submitRejected(form, input);

		expect(describedBy(LABEL[input])).toMatchObject({
			ariaInvalid: "true",
			messages: [announced(SERVER[input].message)],
		});
		for (const other of INPUTS.filter((each) => each !== input)) expectNoMessage(LABEL[other]);
	});

	it.each(INPUTS)(
		"describes %s by both, validator first, when it changed while the save was pending",
		async (input) => {
			await openForm(form);
			const failSave = holdSave(form, input);
			for (const each of INPUTS) type(LABEL[each], VALUES[each]);
			submitFrom("Email");
			await waitFor(() => expect(form.save).toHaveBeenCalledTimes(1));

			typeInvalid(input);
			expect(describedBy(LABEL[input]).messages).toEqual([
				announced(validatorMessage(form, input)),
			]);
			failSave();

			await waitFor(() => expect(describedBy(LABEL[input]).messages).toHaveLength(2));
			expect(describedBy(LABEL[input])).toMatchObject({
				ariaInvalid: "true",
				messages: [announced(validatorMessage(form, input)), announced(SERVER[input].message)],
			});
			expect(duplicateIds()).toEqual([]);

			type(LABEL[input], OTHER_VALID[input]);
			expectNoMessage(LABEL[input]);
		},
	);

	it("names only ids that exist, once each, and no two elements share an id", async () => {
		await openForm(form);
		await submitRejected(form, "email");
		typeInvalid("name");

		expect(describedBy("Name").messages).toEqual([announced(validatorMessage(form, "name"))]);
		expect(describedBy("Email").messages).toEqual([announced(SERVER.email.message)]);
		expect(duplicateIds()).toEqual([]);
	});
});

describe.each(FORMS)("$page: a server message goes when its input changes", (form) => {
	it.each(INPUTS)(
		"%s: another input's change keeps it; its own removes it, for good",
		async (input) => {
			await openForm(form);
			await submitRejected(form, input);
			const message = SERVER[input].message;

			const other = INPUTS.find((each) => each !== input) ?? "name";
			type(LABEL[other], `${VALUES[other]}x`);
			expect(describedBy(LABEL[input]).messages).toEqual([announced(message)]);

			type(LABEL[input], `${VALUES[input]}x`);
			expectNoMessage(LABEL[input]);
			expect(screen.queryByText(message)).toBeNull();

			type(LABEL[input], VALUES[input]);
			expectNoMessage(LABEL[input]);
			expect(screen.queryByText(message)).toBeNull();
		},
	);

	it.each(INPUTS)("%s: submitting the same value again shows the message again", async (input) => {
		await openForm(form);
		await submitRejected(form, input);
		type(LABEL[input], `${VALUES[input]}x`);
		type(LABEL[input], VALUES[input]);

		submitFrom("Email");

		await waitFor(() =>
			expect(describedBy(LABEL[input]).messages).toEqual([announced(SERVER[input].message)]),
		);
		expect(form.save).toHaveBeenCalledTimes(2);
	});
});

describe.each(FORMS.filter(isUpdate))("$page: Cancel, then Edit", (form) => {
	it("puts the client's values back without the server's message about the old ones", async () => {
		await openForm(form);
		await submitRejected(form, "email");

		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
		await screen.findByLabelText("Email");

		expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(CLIENT.email);
		for (const input of INPUTS) expectNoMessage(LABEL[input]);
	});
});
