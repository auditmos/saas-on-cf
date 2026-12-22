// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { Sheet, SheetContent, SheetTitle } from "./sheet";

/**
 * #98: a portal renders straight into `body`, which sets no text colour, so
 * what a shared component renders there sets the theme's own. Without it the
 * text is black, on a dark panel too.
 */

const TITLE = "A title";

const OPEN = [
	{
		name: "DialogContent",
		element: (className?: string) =>
			createElement(
				Dialog,
				{ open: true },
				createElement(
					DialogContent,
					{ className, "aria-describedby": undefined },
					createElement(DialogTitle, null, TITLE),
				),
			),
	},
	{
		name: "SheetContent",
		element: (className?: string) =>
			createElement(
				Sheet,
				{ open: true },
				createElement(
					SheetContent,
					{ className, "aria-describedby": undefined },
					createElement(SheetTitle, null, TITLE),
				),
			),
	},
];

describe.each(OPEN)("an open $name", ({ element }) => {
	it("sets the theme's text colour around its title and its close button", () => {
		const { container } = render(element());
		const content = screen.getByRole("dialog");

		expect(container.contains(content), "rendered in place, not in a portal").toBe(false);
		expect(content.classList.contains("text-foreground")).toBe(true);
		expect(content.contains(screen.getByText(TITLE))).toBe(true);
		expect(content.contains(screen.getByRole("button", { name: "Close" }))).toBe(true);
	});

	it("keeps it beside a caller's own classes", () => {
		render(element("w-[300px] bg-background/95"));

		expect(screen.getByRole("dialog").classList.contains("text-foreground")).toBe(true);
	});
});
