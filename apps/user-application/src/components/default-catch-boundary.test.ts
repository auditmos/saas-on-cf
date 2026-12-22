import { AppError } from "@repo/data-ops/errors";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DefaultCatchBoundary } from "@/components/default-catch-boundary";
import { ApiError } from "@/core/errors";

// The boundary needs a router only for its buttons; the text under test does not.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useRouter: () => ({ invalidate: () => {} }),
	useMatch: () => false,
	Link: ({ children }: { children?: unknown }) => children,
}));

/**
 * What the router's `defaultErrorComponent` shows for an error a route's loader throws:
 * a List or Delete page's `ensureQueryData` rethrows the server function's
 * error before the page renders, so this, not the page's own alert, is what
 * the user sees (opened directly or reached by navigation). Read and Update
 * pages prefetch instead and show the error in their alert (#85,
 * `form-error/detail-pages.test.ts`).
 */
const shown = (error: unknown) =>
	renderToStaticMarkup(createElement(DefaultCatchBoundary, { error, reset: () => {} }));

describe("DefaultCatchBoundary — the text of a failed load", () => {
	it.each([
		{
			thrown: "ApiError with a request id (Binding load, 500)",
			error: new ApiError("Internal server error", 500, "INTERNAL", undefined, "r-1"),
			message: "Internal server error",
			reference: "Request ID: r-1",
		},
		{
			thrown: "ApiError with a field and a request id (400)",
			error: new ApiError("Invalid ID format", 400, "VALIDATION", "id", "r-2"),
			message: "Invalid ID format",
			reference: "Request ID: r-2",
		},
		{
			thrown: "ApiError without a request id",
			error: new ApiError("Failed to fetch clients", 502),
			message: "Failed to fetch clients",
			reference: null,
		},
		{
			thrown: "AppError (Direct load)",
			error: new AppError("Internal server error", "INTERNAL", 500),
			message: "Internal server error",
			reference: null,
		},
		{
			thrown: "plain Error",
			error: new Error("Network down"),
			message: "Network down",
			reference: null,
		},
		{
			thrown: "a thrown non-Error",
			error: "boom",
			message: "An unexpected error occurred",
			reference: null,
		},
	])("$thrown", ({ error, message, reference }) => {
		const html = shown(error);

		expect(html).toContain(message);
		if (reference) expect(html).toContain(reference);
		else expect(html).not.toContain("Request ID");
	});
});
