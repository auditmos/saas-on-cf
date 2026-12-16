import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { getRouter } from "@/router";

function Probe({ onClient }: { onClient: (client: QueryClient) => void }) {
	onClient(useQueryClient());
	return null;
}

it("renders the app inside the router's query client", () => {
	const router = getRouter();
	const Wrap = router.options.Wrap;
	let seen: QueryClient | undefined;
	if (!Wrap) throw new TypeError("router has no Wrap");

	renderToString(
		createElement(
			Wrap,
			null,
			createElement(Probe, {
				onClient: (client) => {
					seen = client;
				},
			}),
		),
	);

	expect(seen).toBe(router.options.context.queryClient);
});
