import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * user-application has no DOM test environment (#77), so the pages are held to
 * the placement rule by their source: each passes its error through
 * `placeError` and renders only what it returns. The rendering itself is
 * checked by hand.
 */
const DASHBOARD = resolve(import.meta.dirname, "../../routes/_auth/dashboard");
const source = (page: string) => readFileSync(resolve(DASHBOARD, page), "utf8");

const count = (text: string, needle: string) => text.split(needle).length - 1;

const ALERT_PAGES = [
	{ page: "direct/list.tsx", errors: ["error"] },
	{ page: "binding/list.tsx", errors: ["error"] },
	{ page: "api/list.tsx", errors: ["error"] },
	{ page: "direct/read.tsx", errors: ["error"] },
	{ page: "binding/read.tsx", errors: ["error"] },
	{ page: "api/read.tsx", errors: ["error"] },
	{ page: "direct/delete.tsx", errors: ["fetchError", "deleteMutation.error"] },
	{ page: "binding/delete.tsx", errors: ["fetchError", "deleteMutation.error"] },
	{ page: "api/delete.tsx", errors: ["fetchError", "deleteMutation.error"] },
];

describe.each(ALERT_PAGES)(
	"$page shows each error in a whole-form alert with its request id",
	({ page, errors }) => {
		const code = source(page);

		it.each(errors)("%s goes through placeError with no inputs", (error) => {
			expect(count(code, `alert={placeError(${error}, []).form}`)).toBe(1);
			expect(code).not.toContain(`${error}.message`);
		});

		it("reads no error itself", () => {
			expect(code).not.toContain("instanceof AppError");
			expect(code).not.toContain("instanceof Error ?");
			expect(code).not.toContain(".isError");
		});
	},
);

const FORM_PAGES = [
	{ page: "direct/create.tsx", mutation: "mutation" },
	{ page: "binding/create.tsx", mutation: "mutation" },
	{ page: "api/create.tsx", mutation: "mutation" },
	{ page: "direct/update.tsx", mutation: "updateMutation" },
	{ page: "binding/update.tsx", mutation: "updateMutation" },
	{ page: "api/update.tsx", mutation: "updateMutation" },
];

describe.each(FORM_PAGES)(
	"$page shows its save error by the placement rule",
	({ page, mutation }) => {
		const code = source(page);

		it("places the mutation's error among the inputs name, surname and email", () => {
			expect(code).toContain('const CLIENT_INPUTS = ["name", "surname", "email"] as const;');
			expect(code).toContain(`const placed = placeError(${mutation}.error, CLIENT_INPUTS);`);
		});

		it("shows the whole-form part once and the field part under each of the three inputs", () => {
			expect(count(code, "alert={placed.form}")).toBe(1);
			expect(count(code, "<FieldError message={placed.fields[field.name]} />")).toBe(3);
		});

		it("keeps no alert of its own for the mutation's error", () => {
			expect(code).not.toContain(`${mutation}.isError`);
			expect(code).not.toContain(`${mutation}.error.message`);
			expect(code).not.toContain("instanceof AppError");
		});
	},
);
