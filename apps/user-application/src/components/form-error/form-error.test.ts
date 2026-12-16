import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FieldError, FormErrorAlert } from "@/components/form-error";

/**
 * The markup a screen reader gets, rendered to a string: no DOM environment.
 * Before #77 every save error sat in an `<Alert>` (`role="alert"`), so it was
 * announced; a message placed under its input has to be announced too.
 */
const markup = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
	renderToStaticMarkup(element);

describe("FieldError — the message placeError put under an input", () => {
	it("is announced: the message sits in an element with role alert", () => {
		const html = markup(createElement(FieldError, { message: "Email already exists" }));

		expect(html).toMatch(/^<p[^>]* role="alert"[^>]*>Email already exists<\/p>$/);
	});

	it("renders nothing without a message", () => {
		expect(markup(createElement(FieldError, { message: undefined }))).toBe("");
		expect(markup(createElement(FieldError, { message: "" }))).toBe("");
	});
});

describe("FormErrorAlert — the whole-form alert placeError chose", () => {
	it("is announced and shows the message with the request id line under it", () => {
		const html = markup(
			createElement(FormErrorAlert, {
				alert: { message: "Internal server error", reference: "Request ID: r-4" },
			}),
		);

		expect(html).toContain('role="alert"');
		expect(html).toMatch(/Internal server error<\/p>.*Request ID: r-4<\/p>/);
	});

	it("shows no request id line when there is none, and nothing without an alert", () => {
		const html = markup(
			createElement(FormErrorAlert, { alert: { message: "Network down", reference: null } }),
		);

		expect(html).toContain("Network down");
		expect(html).not.toContain("Request ID");
		expect(markup(createElement(FormErrorAlert, { alert: null }))).toBe("");
	});
});
