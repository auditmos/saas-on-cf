import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	type AnyRootRoute,
	createMemoryHistory,
	createRootRouteWithContext,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
import { Route as rootRoute } from "@/routes/__root";

/**
 * #92: the root `errorComponent`'s tree, rendered to static markup as the
 * server renders it, sits inside the app's `ThemeProvider`, with the settings
 * the app's own screens get. `root-theme.test.ts` runs the same tree in the
 * browser and reads the class it puts on `<html>`.
 *
 * `ThemeProvider` renders no element of its own, so here it is wrapped, not
 * replaced: a `<theme-provider>` element carrying its settings, around the
 * real provider.
 */
vi.mock("@/components/theme", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/components/theme")>();
	const { createElement: h } = await import("react");
	type Props = Parameters<typeof actual.ThemeProvider>[0];
	return {
		...actual,
		ThemeProvider: ({ children, ...settings }: Props) =>
			h(
				"theme-provider",
				{ "data-settings": JSON.stringify(settings) },
				h(actual.ThemeProvider, { ...settings, children }),
			),
	};
});

const WORKING = "/dashboard/binding/create";

/** `root` with one page under it, rendered by a server router at that page, or at `url`. */
async function render(root: AnyRootRoute, url = WORKING) {
	const page = createRoute({
		getParentRoute: () => root,
		path: WORKING,
		component: () => createElement("p", null, "Working page"),
	});
	const queryClient = new QueryClient();
	const router = createRouter({
		routeTree: root.addChildren([page]),
		history: createMemoryHistory({ initialEntries: [url] }),
		context: { queryClient },
		isServer: true,
	});
	await router.load();
	return renderToStaticMarkup(
		createElement(
			QueryClientProvider,
			{ client: queryClient },
			createElement(RouterProvider, { router }),
		),
	);
}

/**
 * What the root shows in place of its document when a load fails: its
 * `errorComponent`, rendered by the router for the root's own match. Built
 * from the real root's options, its `errorComponent` among them, with a
 * loader that throws `error`.
 */
function errorScreen(error: unknown) {
	const failingRoot = createRootRouteWithContext<{ queryClient: QueryClient }>()({
		...(rootRoute.options as object),
		loader: () => {
			throw error;
		},
	});
	return render(failingRoot as AnyRootRoute);
}

const workingScreen = () => render(rootRoute as AnyRootRoute);

/** The settings of every `ThemeProvider` in `html`, and what each one holds. */
function providers(html: string) {
	return [
		...html.matchAll(/<theme-provider data-settings="([^"]*)">(.*?)<\/theme-provider>/gs),
	].map((found) => ({
		settings: JSON.parse((found[1] ?? "").replaceAll("&quot;", '"')) as unknown,
		holds: found[2] ?? "",
	}));
}

const APP_SETTINGS = {
	attribute: "class",
	defaultTheme: "system",
	enableSystem: true,
	disableTransitionOnChange: false,
};

describe("the root errorComponent's tree, rendered to static markup", () => {
	it("is a whole document whose error screen sits inside one ThemeProvider", async () => {
		const html = await errorScreen(
			new ApiError("Failed to fetch clients", 503, undefined, undefined, "r-9"),
		);

		expect(html.startsWith("<html")).toBe(true);
		const [provider, ...others] = providers(html);
		expect(others).toEqual([]);
		expect(provider?.holds).toContain("Something went wrong");
		expect(provider?.holds).toContain("Failed to fetch clients");
		expect(provider?.holds).toContain("Request ID: r-9");
	});

	it("gives that ThemeProvider the settings the app's own screens get", async () => {
		const [onError] = providers(await errorScreen(new Error("Network down")));
		const [onPage, ...others] = providers(await workingScreen());

		expect(others).toEqual([]);
		expect(onPage?.holds).toContain("Working page");
		expect(onPage?.settings).toEqual(APP_SETTINGS);
		expect(onError?.settings).toEqual(onPage?.settings);
	});

	it("paints the whole screen in the theme's background, as the app's layouts do", async () => {
		const [provider] = providers(await errorScreen(new Error("Network down")));

		// `bg-background` is the theme's page colour; without it a dark user sees a dark card on a white page.
		const page = provider?.holds.match(/^<div class="([^"]*)">/)?.[1]?.split(" ") ?? [];
		expect(page).toEqual(expect.arrayContaining(["min-h-screen", "bg-background"]));
		expect(provider?.holds).toContain("Something went wrong");
	});
});

describe("the root notFoundComponent, rendered to static markup", () => {
	it("paints the whole screen in the theme's background, as the error screen does (#99)", async () => {
		const [provider] = providers(await render(rootRoute as AnyRootRoute, "/no-such-page"));

		const page = provider?.holds.match(/^<div class="([^"]*)">/)?.[1]?.split(" ") ?? [];
		expect(page).toEqual(expect.arrayContaining(["min-h-screen", "bg-background"]));
		expect(provider?.holds).toContain("Page Not Found");
	});
});
