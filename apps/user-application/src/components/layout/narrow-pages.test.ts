// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { openPage } from "@/test/form-page";

/**
 * #92: at a phone's width nothing a client page shows sticks out of its card,
 * and the page never scrolls sideways. A table scrolls sideways inside its
 * card, in an `overflow-x-auto` wrapper, as the code snippets on the same
 * pages do; a value box breaks a value with no space in it (a UUID, a long
 * email) inside the box (`wrap-break-word`); the tab bar above the pages
 * scrolls its tabs inside itself.
 *
 * happy-dom has no layout engine, so these tests read the markup that makes
 * the layout: each real route module under a router, in a DOM, with one
 * client whose id is a UUID and whose email is long. Only what reaches the
 * network is replaced: the server functions and the API client. The widths
 * themselves (320, 360 and 375 px, light and dark) are checked in a browser.
 */

const UUID = "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01";
const LONG_EMAIL = "a-rather-long.address-for-testing@example-long-domain.test";
const CLIENT = { id: UUID, name: "Ada", surname: "Lovelace", email: LONG_EMAIL };
const LIST = {
	data: [CLIENT],
	pagination: { total: 1, limit: 5, offset: 0, hasMore: false },
};

vi.mock("@/core/functions/clients/direct", () => ({
	getClientDirect: vi.fn(async () => CLIENT),
	getClientsDirect: vi.fn(async () => LIST),
	createClientDirect: vi.fn(),
	updateClientDirect: vi.fn(),
	deleteClientDirect: vi.fn(),
}));

vi.mock("@/core/functions/clients/binding", () => ({
	getClientBinding: vi.fn(async () => CLIENT),
	getClientsBinding: vi.fn(async () => LIST),
	createClientBinding: vi.fn(),
	updateClientBinding: vi.fn(),
	deleteClientBinding: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
	fetchClient: vi.fn(async () => CLIENT),
	fetchClients: vi.fn(async () => LIST),
	createClientApi: vi.fn(),
	updateClientApi: vi.fn(),
	deleteClientApi: vi.fn(),
}));

const PAGES = {
	direct: {
		list: () => import("@/routes/_auth/dashboard/direct/list"),
		delete: () => import("@/routes/_auth/dashboard/direct/delete"),
		read: () => import("@/routes/_auth/dashboard/direct/read"),
		update: () => import("@/routes/_auth/dashboard/direct/update"),
	},
	binding: {
		list: () => import("@/routes/_auth/dashboard/binding/list"),
		delete: () => import("@/routes/_auth/dashboard/binding/delete"),
		read: () => import("@/routes/_auth/dashboard/binding/read"),
		update: () => import("@/routes/_auth/dashboard/binding/update"),
	},
	api: {
		list: () => import("@/routes/_auth/dashboard/api/list"),
		delete: () => import("@/routes/_auth/dashboard/api/delete"),
		read: () => import("@/routes/_auth/dashboard/api/read"),
		update: () => import("@/routes/_auth/dashboard/api/update"),
	},
};

/** The layout of each pattern's pages: the tab bar above every one of them. */
const LAYOUTS = {
	direct: () => import("@/routes/_auth/dashboard/direct/route"),
	binding: () => import("@/routes/_auth/dashboard/binding/route"),
	api: () => import("@/routes/_auth/dashboard/api/route"),
};

/** The table showing `CLIENT`, once it has loaded: the only table on the page. */
async function clientsTable(): Promise<HTMLTableElement> {
	const cell = await screen.findByText(UUID, { selector: "td" });
	const tables = document.querySelectorAll("table");
	expect(tables).toHaveLength(1);
	const table = cell.closest("table");
	if (!table) throw new TypeError("the client's cell is in no table");
	return table;
}

/** Scrolls sideways inside its card: an `overflow-x-auto` wrapper between the table and the card. */
function expectScrollsInsideItsCard(table: HTMLTableElement) {
	const card = table.closest('[data-slot="card"]');
	const scroller = table.parentElement?.closest(".overflow-x-auto");
	expect(card, "the table is in no card").not.toBeNull();
	expect(scroller, "no overflow-x-auto wrapper around the table").not.toBeNull();
	expect(card?.contains(scroller ?? null)).toBe(true);
	expect(scroller).not.toBe(card);
	expect(within(table).getByText(LONG_EMAIL)).toBeDefined();
}

/** The `grid grid-cols-2` box showing `value`, inside `scope`. */
function valueBox(scope: HTMLElement, value: string): HTMLElement {
	const shown = within(scope).getByText(value);
	const box = shown.closest<HTMLElement>(".grid.grid-cols-2");
	if (!box) throw new TypeError(`"${value}" is in no grid-cols-2 box`);
	return box;
}

/** Breaks a value with no space inside the box: the box carries `wrap-break-word`, its values inherit it. */
function expectValuesBreakInside(box: HTMLElement) {
	expect(box.classList.contains("wrap-break-word")).toBe(true);
	expect(within(box).getByText(LONG_EMAIL)).toBeDefined();
}

describe("the pages checked here", () => {
	const ROUTES = resolve(import.meta.dirname, "../../routes");
	const routeFiles = readdirSync(ROUTES, { recursive: true, encoding: "utf8" })
		.filter((file) => file.endsWith(".tsx"))
		.sort();
	const showing = (markup: string) =>
		routeFiles.filter((file) => readFileSync(resolve(ROUTES, file), "utf8").includes(markup));
	const pagesOf = (kinds: readonly string[]) =>
		Object.keys(PAGES)
			.flatMap((pattern) => kinds.map((kind) => `_auth/dashboard/${pattern}/${kind}.tsx`))
			.sort();

	it("are every page with a table", () => {
		expect(showing("<table")).toEqual(pagesOf(["delete", "list"]));
	});

	it("are every page with a box of two columns at every width", () => {
		expect(showing('"grid grid-cols-2 ')).toEqual(pagesOf(["delete", "read", "update"]));
	});

	it("include every route with a tab bar: the three pattern layouts", () => {
		expect(showing("<nav")).toEqual(
			Object.keys(LAYOUTS)
				.map((pattern) => `_auth/dashboard/${pattern}/route.tsx`)
				.sort(),
		);
	});
});

describe.each(Object.entries(LAYOUTS))("the %s tab bar at a phone's width", (pattern, load) => {
	it("stays inside the page and scrolls its six tabs sideways, from the first", async () => {
		await openPage(load, `/dashboard/${pattern}`);
		const nav = await screen.findByRole("navigation");
		const classes = [...nav.classList];

		expect(
			within(nav)
				.getAllByRole("link")
				.map((tab) => tab.textContent),
		).toEqual(["Overview", "Create", "Read", "List", "Update", "Delete"]);
		// Never wider than the page around it…
		expect(classes).toContain("max-w-full");
		// …so the row of tabs scrolls inside the bar, not the page.
		expect(classes).toContain("overflow-x-auto");
		// Centred, a row wider than the bar starts left of its edge, where no scrolling reaches.
		expect(classes).toContain("justify-start");
		expect(classes).not.toContain("justify-center");
		// A drawn scrollbar adds to the bar's height instead of squeezing the tabs.
		expect(classes).toContain("min-h-9");
		expect(classes).not.toContain("h-9");
	});
});

describe.each(Object.entries(PAGES))("%s pages at a phone's width", (pattern, page) => {
	it("list: the table scrolls inside its card", async () => {
		await openPage(page.list, `/dashboard/${pattern}/list`);

		expectScrollsInsideItsCard(await clientsTable());
	});

	it("delete: the table scrolls inside its card", async () => {
		await openPage(page.delete, `/dashboard/${pattern}/delete`);

		expectScrollsInsideItsCard(await clientsTable());
	});

	it("delete: the paging row wraps inside the table's card", async () => {
		await openPage(page.delete, `/dashboard/${pattern}/delete`);
		const table = await clientsTable();

		const row = screen.getByRole("button", { name: "Previous" }).closest(".justify-between");
		// The buttons go under "Showing a - b of total" when the two do not fit side by side.
		expect(row?.classList.contains("flex-wrap")).toBe(true);
		expect(row?.textContent).toContain("Showing 1 - 1 of 1");
		expect(table.closest('[data-slot="card"]')?.contains(row ?? null)).toBe(true);
		expect(table.closest(".overflow-x-auto")?.contains(row ?? null)).toBe(false);
	});

	it("delete: the confirmation's box breaks the email inside it", async () => {
		await openPage(page.delete, `/dashboard/${pattern}/delete`);
		await clientsTable();

		fireEvent.click(screen.getByRole("button", { name: "Delete" }));
		const dialog = await screen.findByRole("dialog");

		expectValuesBreakInside(valueBox(dialog, LONG_EMAIL));
	});

	it("read: the client's box breaks the id and the email inside it", async () => {
		await openPage(page.read, `/dashboard/${pattern}/read?clientId=${UUID}`);
		await screen.findByText(LONG_EMAIL);

		const box = valueBox(document.body, LONG_EMAIL);
		expectValuesBreakInside(box);
		expect(within(box).getByText(UUID)).toBeDefined();
	});

	it("update: the client's box breaks the id and the email inside it", async () => {
		await openPage(page.update, `/dashboard/${pattern}/update?clientId=${UUID}&editing=false`);
		await screen.findByText(LONG_EMAIL);

		const box = valueBox(document.body, LONG_EMAIL);
		expectValuesBreakInside(box);
		expect(within(box).getByText(UUID)).toBeDefined();
	});
});
