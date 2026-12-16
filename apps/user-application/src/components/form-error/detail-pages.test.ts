import { AppError } from "@repo/data-ops/errors";
import {
	QueryClient,
	QueryClientProvider,
	QueryObserver,
	type QueryObserverOptions,
} from "@tanstack/react-query";
import {
	type AnyRoute,
	createMemoryHistory,
	createRootRouteWithContext,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";

/**
 * #85: on the four pages whose loader fetches one client (Direct and Binding,
 * Read and Update), a failed fetch shows in the page's own alert, under its
 * search field, instead of replacing the page with the error screen.
 *
 * Each page runs as it does in the app: its real route module under a router
 * (memory history), its loader through `router.load()`, then rendered to HTML
 * the way SSR renders it. Only the server function is replaced, the network
 * boundary the page sees.
 */

const getOne = vi.hoisted(() => ({ direct: vi.fn(), binding: vi.fn() }));

vi.mock("@/core/functions/clients/direct", () => ({
	getClientDirect: getOne.direct,
	getClientsDirect: vi.fn(),
	createClientDirect: vi.fn(),
	updateClientDirect: vi.fn(),
	deleteClientDirect: vi.fn(),
}));

vi.mock("@/core/functions/clients/binding", () => ({
	getClientBinding: getOne.binding,
	getClientsBinding: vi.fn(),
	createClientBinding: vi.fn(),
	updateClientBinding: vi.fn(),
	deleteClientBinding: vi.fn(),
}));

/** The options each render passed to `useQuery`, so a test can drive a mounted observer with them. */
const seenQueryOptions = vi.hoisted(() => [] as unknown[]);

vi.mock("@tanstack/react-query", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@tanstack/react-query")>();
	return {
		...actual,
		useQuery: ((options: unknown, client?: unknown) => {
			seenQueryOptions.push(options);
			return (actual.useQuery as (o: unknown, c?: unknown) => unknown)(options, client);
		}) as typeof actual.useQuery,
	};
});

const UUID = "5f0c7c1e-3b7a-4c55-9a8e-2f4b6d1c9e01";
const OTHER_UUID = "0b5e2c8a-6d1f-4a3b-8c7e-9f2a1d4b6c03";
const CLIENT = { id: UUID, name: "Ada", surname: "Lovelace", email: "ada@example.com" };
const OTHER = { id: OTHER_UUID, name: "Grace", surname: "Hopper", email: "grace@example.com" };

/** What the server functions reject a malformed id with, as it arrives in the browser. */
const INVALID_ID = new AppError("Invalid ID format", "VALIDATION", 400, "id");

const ERROR_SCREEN = "ERROR SCREEN";
const SEARCH_FIELD = 'placeholder="Enter client ID (UUID)"';

const PAGES = [
	{
		page: "direct/read",
		pattern: "direct" as const,
		load: () => import("@/routes/_auth/dashboard/direct/read"),
		canonicalSearch: "",
		failure: new AppError("Internal server error", "INTERNAL", 500),
	},
	{
		page: "direct/update",
		pattern: "direct" as const,
		load: () => import("@/routes/_auth/dashboard/direct/update"),
		canonicalSearch: "&editing=false",
		failure: new AppError("Internal server error", "INTERNAL", 500),
	},
	{
		page: "binding/read",
		pattern: "binding" as const,
		load: () => import("@/routes/_auth/dashboard/binding/read"),
		canonicalSearch: "",
		failure: new ApiError("Internal server error", 500, "INTERNAL", undefined, "req-500"),
	},
	{
		page: "binding/update",
		pattern: "binding" as const,
		load: () => import("@/routes/_auth/dashboard/binding/update"),
		canonicalSearch: "&editing=false",
		failure: new ApiError("Internal server error", 500, "INTERNAL", undefined, "req-500"),
	},
];

type Page = (typeof PAGES)[number];

/**
 * A router holding only `page`'s route, opened at `?clientId=<clientId>` in its
 * canonical form: the server redirects to it first, and the Update pages'
 * search adds `editing=false`.
 */
async function openPage(
	{ page, load, canonicalSearch }: Page,
	clientId: string,
	{ on }: { on: "server" | "browser" },
) {
	const path = `/dashboard/${page}`;
	const { Route } = await load();
	const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
		component: () => createElement(Outlet),
	});
	// Under `root` at its full path, as `routeTree.gen.ts` places it under its layouts.
	type RoutePlacement = Parameters<AnyRoute["update"]>[0];
	(Route as unknown as AnyRoute).update({
		id: path,
		path,
		getParentRoute: () => root,
	} as RoutePlacement);
	// The router reads `window.origin` once it runs as the browser.
	if (on === "browser") vi.stubGlobal("window", { origin: "null" });

	const queryClient = new QueryClient();
	const router = createRouter({
		routeTree: root.addChildren([Route as unknown as AnyRoute]),
		history: createMemoryHistory({
			initialEntries: [`${path}?clientId=${encodeURIComponent(clientId)}${canonicalSearch}`],
		}),
		context: { queryClient },
		// The error screen any route falls back to, as the root `errorComponent` is in the app.
		defaultErrorComponent: ({ error }) => createElement("p", null, `${ERROR_SCREEN}: ${error}`),
		// A full page load runs the loader on the server; a search navigates in the browser.
		isServer: on === "server",
	});
	await router.load();
	const coreStartTransition = router.startTransition;

	const html = () =>
		renderToString(
			createElement(
				QueryClientProvider,
				{ client: queryClient },
				createElement(RouterProvider, { router }),
			),
		);
	/**
	 * What submitting the search field does: the page navigates to itself with
	 * the new id, and the router loads that URL. Rendering mounts the
	 * Transitioner, whose `startTransition` waits for a React commit that
	 * `renderToString` never makes, so the router's own is put back first.
	 */
	const search = async (id: string) => {
		router.startTransition = coreStartTransition;
		router.history.push(`${path}?clientId=${encodeURIComponent(id)}${canonicalSearch}`);
		await router.load();
		return html();
	};
	return { html, search, queryClient };
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

const fnOf = (page: Page) => getOne[page.pattern];

describe.each(PAGES)("$page — a failed fetch of the client shows in the page's alert", (page) => {
	it("a malformed id on a full page load keeps the search field and shows 'Invalid ID format'", async () => {
		fnOf(page).mockRejectedValue(INVALID_ID);

		const { html } = await openPage(page, "not-a-uuid", { on: "server" });
		const shown = html();

		expect(shown).not.toContain(ERROR_SCREEN);
		expect(shown).toContain(SEARCH_FIELD);
		expect(shown).toContain("<p>Invalid ID format</p>");
		expect(shown).not.toContain("Loading...");
		// The loader's fetch is the only one: the error is shown, not fetched again on mount.
		expect(fnOf(page)).toHaveBeenCalledTimes(1);
		expect(fnOf(page)).toHaveBeenCalledWith({ data: { id: "not-a-uuid" } });
	});

	it("a malformed id submitted in the search field shows the same, then another id shows its client", async () => {
		fnOf(page).mockImplementation(async ({ data }: { data: { id: string } }) => {
			if (data.id === UUID) return CLIENT;
			if (data.id === OTHER_UUID) return OTHER;
			throw INVALID_ID;
		});
		const { search } = await openPage(page, UUID, { on: "browser" });

		const afterBadSearch = await search("not-a-uuid");
		expect(afterBadSearch).not.toContain(ERROR_SCREEN);
		expect(afterBadSearch).toContain(SEARCH_FIELD);
		expect(afterBadSearch).toContain("<p>Invalid ID format</p>");
		expect(afterBadSearch).not.toContain("ada@example.com");

		const afterGoodSearch = await search(OTHER_UUID);
		expect(afterGoodSearch).toContain("grace@example.com");
		expect(afterGoodSearch).not.toContain("Invalid ID format");
	});

	/** A 500 for `UUID`; `OTHER_UUID` loads. */
	const failsWith500 = () =>
		fnOf(page).mockImplementation(async ({ data }: { data: { id: string } }) => {
			if (data.id === OTHER_UUID) return OTHER;
			throw page.failure;
		});

	function expect500InAlert(shown: string): void {
		expect(shown).not.toContain(ERROR_SCREEN);
		expect(shown).toContain(SEARCH_FIELD);
		expect(shown).toContain("<p>Internal server error</p>");
		if (page.failure instanceof ApiError) expect(shown).toContain("Request ID: req-500");
	}

	it("a fetch that fails for another reason (500) on a full page load shows in the alert too", async () => {
		failsWith500();

		const { html } = await openPage(page, UUID, { on: "server" });

		expect500InAlert(html());
		expect(fnOf(page)).toHaveBeenCalledTimes(1);
	});

	it("after a 500 in the browser, searching again with another id shows that client", async () => {
		failsWith500();
		const { html, search } = await openPage(page, UUID, { on: "browser" });
		expect500InAlert(html());

		const afterSearch = await search(OTHER_UUID);
		expect(afterSearch).toContain("grace@example.com");
		expect(afterSearch).not.toContain("Internal server error");
	});

	it("a valid id renders the client from the cache the loader filled, with one fetch", async () => {
		fnOf(page).mockResolvedValue(CLIENT);

		const { html, queryClient } = await openPage(page, UUID, { on: "server" });

		expect(queryClient.getQueryData(["clients", "detail", UUID, page.pattern])).toEqual(CLIENT);
		const shown = html();
		expect(shown).toContain("ada@example.com");
		expect(shown).not.toContain("Loading...");
		expect(fnOf(page)).toHaveBeenCalledTimes(1);
	});

	/**
	 * A search changes the mounted page's query key. `renderToString` mounts no
	 * observer, so one is mounted here with the options the page passed to
	 * `useQuery`, and moved to the new key's options as the page's re-render does.
	 */
	it.each([
		{ fails: "a malformed id", id: "not-a-uuid", error: INVALID_ID },
		{ fails: "a 500", id: UUID, error: undefined },
	])(
		"searching an id that fails with $fails shows the loader's error without fetching it again",
		async ({ id, error }) => {
			const expected = error ?? page.failure;
			fnOf(page).mockImplementation(async ({ data }: { data: { id: string } }) => {
				if (data.id === OTHER_UUID) return OTHER;
				throw expected;
			});
			const { html, search, queryClient } = await openPage(page, OTHER_UUID, { on: "browser" });
			html();
			const mounted = new QueryObserver(
				queryClient,
				seenQueryOptions.at(-1) as QueryObserverOptions,
			);
			const unmount = mounted.subscribe(() => {});
			fnOf(page).mockClear();

			const shown = await search(id);
			mounted.setOptions(seenQueryOptions.at(-1) as QueryObserverOptions);
			await new Promise((settle) => setTimeout(settle, 50));

			expect(shown).toContain(`<p>${expected.message}</p>`);
			expect(fnOf(page), "the loader's fetch only").toHaveBeenCalledTimes(1);
			expect(mounted.getCurrentResult()).toMatchObject({ error: expected, isFetching: false });
			unmount();
			queryClient.clear();
		},
	);
});
