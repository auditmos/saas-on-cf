// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
import { Route as rootRoute } from "@/routes/__root";

/**
 * #92: every screen the root route shows takes the app's theme, the error
 * screen of a failed loader included: `dark` on `<html>` when the user's
 * theme resolves to dark, never otherwise.
 *
 * The real root route runs in the browser (happy-dom), rendered into the
 * document as the app renders it. Only the user's side is set: the theme the
 * toggle stored (`localStorage["ui-theme"]`) and the system's colour scheme
 * (`matchMedia`). The pages under the root are stand-ins: one that loads, one
 * whose loader fails as Binding List does with data-service down.
 */

const WORKING = "/dashboard/binding/create";
const FAILING = "/dashboard/binding/list";
const UNKNOWN = "/no-such-page";

const working = createRoute({
	getParentRoute: () => rootRoute,
	path: WORKING,
	component: () => createElement("p", null, "Working page"),
});
const failing = createRoute({
	getParentRoute: () => rootRoute,
	path: FAILING,
	loader: () => {
		throw new ApiError("Failed to fetch clients", 503);
	},
	component: () => createElement("p", null, "Never shown"),
});
const routeTree = rootRoute.addChildren([working, failing]);

type Choice = "dark" | "light" | "system" | null;

function setUser({ stored, system }: { stored: Choice; system: "dark" | "light" }) {
	if (stored) localStorage.setItem("ui-theme", stored);
	vi.spyOn(window, "matchMedia").mockImplementation(
		(query: string) =>
			({
				matches: query === "(prefers-color-scheme: dark)" && system === "dark",
				media: query,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
				dispatchEvent: () => false,
			}) as MediaQueryList,
	);
}

let mounted: Root | undefined;

async function open(url: string) {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [url] }),
		context: { queryClient },
	});
	await router.load();
	mounted = createRoot(document);
	await act(async () => {
		mounted?.render(
			createElement(
				QueryClientProvider,
				{ client: queryClient },
				createElement(RouterProvider, { router }),
			),
		);
	});
	return document.documentElement;
}

beforeEach(() => {
	localStorage.clear();
	document.documentElement.className = "";
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	act(() => mounted?.unmount());
	mounted = undefined;
	vi.restoreAllMocks();
});

const USERS = [
	{ user: "system dark, nothing chosen", stored: null, system: "dark", dark: true },
	{ user: "dark chosen, system light", stored: "dark", system: "light", dark: true },
	{ user: "light chosen, system dark", stored: "light", system: "dark", dark: false },
	{ user: "system light, nothing chosen", stored: null, system: "light", dark: false },
	{ user: "system chosen, system dark", stored: "system", system: "dark", dark: true },
] as const;

describe.each(USERS)("the root route's theme for a user with $user", ({ stored, system, dark }) => {
	it(`the error screen of a failed loader ${dark ? "is" : "is not"} dark`, async () => {
		setUser({ stored, system });

		const html = await open(FAILING);

		expect(html.textContent).toContain("Something went wrong");
		expect(html.textContent).toContain("Failed to fetch clients");
		expect(html.textContent).not.toContain("Never shown");
		expect(html.classList.contains("dark")).toBe(dark);
	});

	it(`the not-found screen ${dark ? "is" : "is not"} dark`, async () => {
		setUser({ stored, system });

		const html = await open(UNKNOWN);

		expect(html.textContent).toContain("Page Not Found");
		expect(html.classList.contains("dark")).toBe(dark);
	});

	it(`a page that loads ${dark ? "is" : "is not"} dark`, async () => {
		setUser({ stored, system });

		const html = await open(WORKING);

		expect(html.textContent).toContain("Working page");
		expect(html.classList.contains("dark")).toBe(dark);
	});
});
