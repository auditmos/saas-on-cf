import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	type AnyRoute,
	createMemoryHistory,
	createRootRouteWithContext,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { expect } from "vitest";

/**
 * Drives a page's form in a DOM environment (`// @vitest-environment happy-dom`)
 * the way a person and a screen reader meet it: inputs found by their label,
 * changed and submitted through DOM events, read back through the attributes
 * and elements assistive technology reads.
 */

/** Opens `url` with its real route module alone under a root route, as `routeTree.gen.ts` places it. */
export async function openPage(load: () => Promise<{ Route: unknown }>, url: string) {
	const path = url.split("?")[0] ?? url;
	const { Route } = await load();
	const route = Route as AnyRoute;
	const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
		component: () => createElement(Outlet),
	});
	type RoutePlacement = Parameters<AnyRoute["update"]>[0];
	route.update({ id: path, path, getParentRoute: () => root } as RoutePlacement);

	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const router = createRouter({
		routeTree: root.addChildren([route]),
		history: createMemoryHistory({ initialEntries: [url] }),
		context: { queryClient },
	});
	await router.load();
	render(
		createElement(
			QueryClientProvider,
			{ client: queryClient },
			createElement(RouterProvider, { router }),
		),
	);
	return { router, queryClient };
}

export const inputLabelled = (label: string): HTMLInputElement => {
	const input = screen.getByLabelText(label);
	if (!(input instanceof HTMLInputElement)) throw new TypeError(`"${label}" labels no input`);
	return input;
};

/** Changes the input's value, as typing or pasting it does. */
export function type(label: string, value: string) {
	fireEvent.change(inputLabelled(label), { target: { value } });
}

/** Submits the form the input belongs to, as pressing Enter in it does. */
export function submitFrom(label: string) {
	const form = inputLabelled(label).form;
	if (!form) throw new TypeError(`"${label}" is in no form`);
	fireEvent.submit(form);
}

/** One element `aria-describedby` names: how many elements carry its id, and what they say. */
interface DescribedMessage {
	count: number;
	role: string | null;
	text: string | null;
}

/** What assistive technology reads about the input besides its label. */
export function describedBy(label: string) {
	const input = inputLabelled(label);
	const attribute = input.getAttribute("aria-describedby");
	const messages: DescribedMessage[] = (attribute ?? "")
		.split(" ")
		.filter(Boolean)
		.map((id) => {
			const found = document.querySelectorAll(`[id="${CSS.escape(id)}"]`);
			const first = found[0];
			return {
				count: found.length,
				role: first?.getAttribute("role") ?? null,
				text: first?.textContent ?? null,
			};
		});
	return { ariaInvalid: input.getAttribute("aria-invalid"), attribute, messages };
}

/** An announced message, named once in the document. */
export const announced = (text: string): DescribedMessage => ({ count: 1, role: "alert", text });

/** An input with no message: no `aria-describedby`, and `aria-invalid` absent or `false`. */
export function expectNoMessage(label: string) {
	const { ariaInvalid, attribute } = describedBy(label);
	expect([null, "false"]).toContain(ariaInvalid);
	expect(attribute).toBe(null);
}

/** Every id that more than one element of the document carries. */
export function duplicateIds(): string[] {
	const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
	return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}
