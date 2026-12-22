// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { clientKeys } from "@/lib/query-keys";
import { openPage } from "@/test/form-page";

/**
 * #98 on the three delete pages: every client can be reached, 10 a page, with
 * the page's offset in the URL.
 *
 * Each page is its real route module under a router, in a DOM. Only what
 * reaches the network is replaced: the server functions and the API client
 * answer from `store`, as data-ops' `getClients` answers from the table.
 */

interface StoredClient {
	id: string;
	name: string;
	surname: string;
	email: string;
}

const store = vi.hoisted(() => {
	const state = { clients: [] as StoredClient[] };
	return {
		state,
		getList: vi.fn(async ({ limit, offset }: { limit: number; offset: number }) => {
			const total = state.clients.length;
			const data = state.clients.slice(offset, offset + limit);
			return { data, pagination: { total, limit, offset, hasMore: offset + data.length < total } };
		}),
		remove: vi.fn(async (id: string) => {
			state.clients = state.clients.filter((client) => client.id !== id);
		}),
	};
});

vi.mock("@/core/functions/clients/direct", () => ({
	getClientDirect: vi.fn(),
	getClientsDirect: ({ data }: { data: { limit: number; offset: number } }) => store.getList(data),
	createClientDirect: vi.fn(),
	updateClientDirect: vi.fn(),
	deleteClientDirect: ({ data }: { data: { id: string } }) => store.remove(data.id),
}));

vi.mock("@/core/functions/clients/binding", () => ({
	getClientBinding: vi.fn(),
	getClientsBinding: ({ data }: { data: { limit: number; offset: number } }) => store.getList(data),
	createClientBinding: vi.fn(),
	updateClientBinding: vi.fn(),
	deleteClientBinding: ({ data }: { data: { id: string } }) => store.remove(data.id),
}));

vi.mock("@/lib/api-client", () => ({
	fetchClient: vi.fn(),
	fetchClients: store.getList,
	createClientApi: vi.fn(),
	updateClientApi: vi.fn(),
	deleteClientApi: store.remove,
}));

const PAGES = [
	{ pattern: "direct", load: () => import("@/routes/_auth/dashboard/direct/delete") },
	{ pattern: "binding", load: () => import("@/routes/_auth/dashboard/binding/delete") },
	{ pattern: "api", load: () => import("@/routes/_auth/dashboard/api/delete") },
];

/** Client `n`'s first name, unique in the store. */
const nameOf = (n: number) => `Client-${n}`;
/** The names of clients `first` to `last`, both included. */
const names = (first: number, last: number) =>
	Array.from({ length: last - first + 1 }, (_, i) => nameOf(first + i));

function storeClients(count: number) {
	store.state.clients = names(1, count).map((name, i) => ({
		id: `id-${i + 1}`,
		name,
		surname: "Example",
		email: `client-${i + 1}@example.com`,
	}));
}

/** The first names in the table, top to bottom. */
const shownNames = () =>
	[...document.querySelectorAll("tbody tr")].map((row) => row.children[1]?.textContent);

const isDisabled = (name: "Previous" | "Next") =>
	screen.getByRole<HTMLButtonElement>("button", { name }).disabled;

/** Waits until the page shows exactly this. */
async function expectPage(expected: {
	names: string[];
	showing: string;
	previous: "enabled" | "disabled";
	next: "enabled" | "disabled";
}) {
	await waitFor(() => {
		expect(shownNames()).toEqual(expected.names);
		expect(screen.getByText(/^Showing/).textContent).toBe(expected.showing);
		expect(isDisabled("Previous")).toBe(expected.previous === "disabled");
		expect(isDisabled("Next")).toBe(expected.next === "disabled");
	});
	expect(screen.queryByText("No Clients")).toBeNull();
}

const FIRST_OF_23 = {
	names: names(1, 10),
	showing: "Showing 1 - 10 of 23",
	previous: "disabled",
	next: "enabled",
} as const;
const SECOND_OF_23 = {
	names: names(11, 20),
	showing: "Showing 11 - 20 of 23",
	previous: "enabled",
	next: "enabled",
} as const;
const LAST_OF_23 = {
	names: names(21, 23),
	showing: "Showing 21 - 23 of 23",
	previous: "enabled",
	next: "disabled",
} as const;

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

/** Deletes client `n` as a person does: its row's button, then the dialog's. */
async function deleteClient(n: number) {
	const row = screen.getByText(nameOf(n), { selector: "td" }).closest("tr");
	if (!row) throw new TypeError(`${nameOf(n)} is in no row`);
	fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
	await waitFor(() => expect(store.remove).toHaveBeenCalledWith(`id-${n}`));
}

/** Watches the document from now on; the answer is whether `text` was ever in it. */
function watchFor(text: string): () => boolean {
	let seen = false;
	const look = () => {
		seen ||= document.body.textContent?.includes(text) ?? false;
	};
	const observer = new MutationObserver(look);
	observer.observe(document.body, { childList: true, subtree: true, characterData: true });
	onTestFinished(() => observer.disconnect());
	return () => {
		look();
		return seen;
	};
}

beforeEach(() => {
	store.getList.mockClear();
	store.remove.mockClear();
});

describe.each(PAGES)("the $pattern delete page", ({ pattern, load }) => {
	const open = (search = "") => openPage(load, `/dashboard/${pattern}/delete${search}`);

	it("pages through 23 clients, 10 a page, with the offset in the URL", async () => {
		storeClients(23);
		const { router } = await open();
		await expectPage(FIRST_OF_23);

		press("Next");
		await expectPage(SECOND_OF_23);
		expect(router.state.location.search).toEqual({ offset: 10 });

		press("Next");
		await expectPage(LAST_OF_23);
		expect(router.state.location.search).toEqual({ offset: 20 });

		press("Previous");
		await expectPage(SECOND_OF_23);
		expect(router.state.location.search).toEqual({ offset: 10 });

		press("Previous");
		await expectPage(FIRST_OF_23);
		expect(router.state.location.search).toEqual({ offset: 0 });
	});

	it("opens the page its URL names, as a reload does", async () => {
		storeClients(23);
		await open("?offset=20");
		await expectPage(LAST_OF_23);

		press("Previous");
		await expectPage(SECOND_OF_23);
	});

	it.each([1, 9, 10])("shows all of %i clients on one page", async (count) => {
		storeClients(count);
		await open();
		await expectPage({
			names: names(1, count),
			showing: `Showing 1 - ${count} of ${count}`,
			previous: "disabled",
			next: "disabled",
		});
	});

	it("has a second page from the 11th client", async () => {
		storeClients(11);
		await open();
		await expectPage({ ...FIRST_OF_23, showing: "Showing 1 - 10 of 11" });
	});

	it.each(["", "?offset=20"])("shows only the alert without clients (%j)", async (search) => {
		storeClients(0);
		await open(search);
		await screen.findByText("No Clients");

		expect(screen.queryByText(/^Showing/)).toBeNull();
		expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
		expect(document.querySelector("table")).toBeNull();
	});

	it.each(["-10", "-1", "10.5", "ten", '"10"', "null", "true", "", "1e30"])(
		"reads offset=%s as no offset",
		async (offset) => {
			storeClients(23);
			await open(`?offset=${encodeURIComponent(offset)}`);
			await expectPage(FIRST_OF_23);
		},
	);

	it("steps to the previous page when the last page's only client is deleted", async () => {
		storeClients(21);
		const { router } = await open("?offset=20");
		await expectPage({ ...LAST_OF_23, names: names(21, 21), showing: "Showing 21 - 21 of 21" });
		const entries = router.history.length;
		const noClients = watchFor("No Clients");

		await deleteClient(21);

		await expectPage({ ...SECOND_OF_23, showing: "Showing 11 - 20 of 20", next: "disabled" });
		expect(router.state.location.search).toEqual({ offset: 10 });
		expect(router.history.length).toBe(entries);
		expect(noClients()).toBe(false);
		expect(screen.getByText("Client deleted!")).toBeDefined();
	});

	it.each([
		{ offset: 500, total: 23, lands: LAST_OF_23, on: 20 },
		{ offset: 23, total: 23, lands: LAST_OF_23, on: 20 },
		{
			offset: 20,
			total: 20,
			lands: { ...SECOND_OF_23, showing: "Showing 11 - 20 of 20", next: "disabled" as const },
			on: 10,
		},
		{
			offset: 10,
			total: 1,
			lands: {
				...FIRST_OF_23,
				names: names(1, 1),
				showing: "Showing 1 - 1 of 1",
				next: "disabled" as const,
			},
			on: 0,
		},
	])("steps from offset=$offset to offset=$on with $total clients", async (row) => {
		storeClients(row.total);
		const noClients = watchFor("No Clients");
		const { router } = await open(`?offset=${row.offset}`);

		await expectPage(row.lands);
		expect(router.state.location.search).toEqual({ offset: row.on });
		expect(router.history.length).toBe(1);
		expect(noClients()).toBe(false);
	});

	it("stays on the last client of an offset between two pages", async () => {
		storeClients(23);
		const { router } = await open("?offset=22");
		await expectPage({ ...LAST_OF_23, names: names(23, 23), showing: "Showing 23 - 23 of 23" });
		expect(router.state.location.search).toEqual({ offset: 22 });
	});

	it("keeps the offset and reloads the page when another client stays on it", async () => {
		storeClients(23);
		const { router } = await open("?offset=10");
		await expectPage(SECOND_OF_23);

		await deleteClient(12);

		await expectPage({
			...SECOND_OF_23,
			names: [nameOf(11), ...names(13, 21)],
			showing: "Showing 11 - 20 of 22",
		});
		expect(router.state.location.search).toEqual({ offset: 10 });
		expect(router.history.length).toBe(1);
	});

	it("shows the alert once the only client is deleted", async () => {
		storeClients(1);
		await open();
		await expectPage({
			...FIRST_OF_23,
			names: names(1, 1),
			showing: "Showing 1 - 1 of 1",
			next: "disabled",
		});

		await deleteClient(1);

		await screen.findByText("No Clients");
		expect(screen.queryByText(/^Showing/)).toBeNull();
	});

	it("opens a page again that it stepped back from, once a client is on it", async () => {
		storeClients(21);
		const { router, queryClient } = await open("?offset=20");
		await expectPage({ ...LAST_OF_23, names: names(21, 21), showing: "Showing 21 - 21 of 21" });
		await deleteClient(21);
		await expectPage({ ...SECOND_OF_23, showing: "Showing 11 - 20 of 20", next: "disabled" });

		// What the create pages do: the emptied page is still in the cache, out of date.
		storeClients(21);
		await queryClient.invalidateQueries({ queryKey: clientKeys.all });
		await expectPage({ ...SECOND_OF_23, showing: "Showing 11 - 20 of 21" });
		press("Next");

		await expectPage({ ...LAST_OF_23, names: names(21, 21), showing: "Showing 21 - 21 of 21" });
		expect(router.state.location.search).toEqual({ offset: 20 });
	});
});

describe.each(PAGES.filter(({ pattern }) => pattern !== "api"))(
	"the $pattern delete page's loader",
	({ pattern, load }) => {
		it("loads the page the URL names, so the first render already shows it", async () => {
			storeClients(23);
			await openPage(load, `/dashboard/${pattern}/delete?offset=20`);

			// Nothing awaited since the first render: without a loader it says "Loading...".
			expect(shownNames()).toEqual(LAST_OF_23.names);
			expect(screen.queryByText("Loading...")).toBeNull();
			expect(store.getList.mock.calls[0]).toEqual([{ limit: 10, offset: 20 }]);
		});
	},
);
