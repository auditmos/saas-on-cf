import { AppError } from "@repo/data-ops/errors";
import {
	createRequestHandler,
	RouterServer,
	renderRouterToString,
} from "@tanstack/react-router/ssr/server";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/errors";
import { getAuthView } from "@/core/functions/auth/session";
import { getClientsBinding } from "@/core/functions/clients/binding";
import { getClientsDirect } from "@/core/functions/clients/direct";
import { getRouter } from "@/router";
import { startInstance } from "@/start";
import { arrivesAs } from "@/test/server-fn-harness";

/**
 * #99: a dashboard page whose loader throws on a full page load, rendered to
 * HTML by the app's own router as the server renders it. Only the server
 * functions are replaced, the network boundary the routes see.
 */

// Vitest answers an empty URL for the stylesheet, which React warns about.
vi.mock("@/styles.css?url", () => ({ default: "/styles.css" }));
vi.mock("@/core/functions/auth/session", () => ({ getAuthView: vi.fn() }));
vi.mock(import("@/core/functions/clients/binding"), { spy: true });
vi.mock(import("@/core/functions/clients/direct"), { spy: true });

const PAGES = [
	{ path: "/dashboard/binding/list", load: getClientsBinding },
	{ path: "/dashboard/binding/delete", load: getClientsBinding },
	{ path: "/dashboard/direct/list", load: getClientsDirect },
	{ path: "/dashboard/direct/delete", load: getClientsDirect },
];

/** The response to a full page load of `path`: Start's request handler for pages, on the app's router. */
async function serverRender(path: string): Promise<{ status: number; html: string }> {
	const { serializationAdapters } = await startInstance.getOptions();
	const handle = createRequestHandler({
		request: new Request(`http://localhost${path}`),
		createRouter: () => {
			const router = getRouter();
			router.update({
				...router.options,
				isServer: true,
				// Start sets it on the router the same way; the constructor's type omits it.
				...{ serializationAdapters },
			});
			return router;
		},
	});
	const response = await handle(({ router, responseHeaders }) =>
		renderRouterToString({
			router,
			responseHeaders,
			children: createElement(RouterServer, { router }),
		}),
	);
	// The router first adds the page's search defaults to the URL; a browser follows.
	const location = response.headers.get("Location");
	if (location) return serverRender(location);
	return {
		status: response.status,
		// React separates neighbouring text nodes with empty comments.
		html: (await response.text()).replaceAll("<!-- -->", ""),
	};
}

/** The text between the layout's `<main>` tags: where the failed page would have been. */
const mainOf = (html: string) => html.match(/<main[^>]*>(.*)<\/main>/s)?.[1] ?? "";

beforeEach(() => {
	vi.mocked(getAuthView).mockResolvedValue({ view: "authorized", email: null });
});

describe.each(PAGES)("$path with a failed loader, rendered on the server", ({ path, load }) => {
	it("shows the app's error screen inside the dashboard layout, with status 500", async () => {
		vi.mocked(load).mockRejectedValue(
			new ApiError("Failed to fetch clients", 503, undefined, undefined, "r-9"),
		);

		const { html, status } = await serverRender(path);

		expect(status).toBe(500);
		expect(html).toContain("<header");
		const main = mainOf(html);
		for (const text of [
			"Something went wrong",
			"Failed to fetch clients",
			"Request ID: r-9",
			"Try Again",
			"Go Back",
		]) {
			expect(main).toContain(text);
		}
		// The router's built-in screen.
		expect(html).not.toMatch(/Show Error|Hide Error/);
	});
});

describe("the server's error screen and the browser's", () => {
	const PATH = "/dashboard/binding/list";

	it.each([
		["an ApiError", () => new ApiError("Failed to fetch clients", 503)],
		["an AppError", () => new AppError("Internal server error", "INTERNAL", 500)],
		["an Error", () => new Error("Network down")],
		["a thrown non-Error", () => "boom"],
	])("%s: no stack trace in the HTML, and the browser renders the same", async (_, thrown) => {
		const error = thrown();
		vi.mocked(getClientsBinding).mockRejectedValue(error);
		const onServer = await serverRender(PATH);

		const stack = error instanceof Error ? (error.stack ?? "") : "";
		const frames = stack.split("\n").filter((line) => line.trim().startsWith("at "));
		if (error instanceof Error) expect(frames.length).toBeGreaterThan(0);
		for (const frame of frames) expect(onServer.html).not.toContain(frame.trim());
		expect(onServer.html).not.toContain("Error Stack Trace");

		// What hydration renders: the same screen, for the error as it arrives in the browser.
		const { payload, error: arrived } = await arrivesAs(error);
		for (const frame of frames) expect(payload).not.toContain(frame.trim());
		vi.mocked(getClientsBinding).mockRejectedValue(arrived);
		const inBrowser = await serverRender(PATH);
		expect(mainOf(inBrowser.html)).toBe(mainOf(onServer.html));
		expect(mainOf(onServer.html)).toContain("Try Again");
	});
});
