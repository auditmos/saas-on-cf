/**
 * The same file in all five templates (tstack-on-cf, hono-on-cf, saas-on-cf,
 * astro-on-cf, effect-on-cf): change one, change the others.
 */

import { describe, expect, it } from "vitest";
import {
	DepsReportError,
	findMajors,
	isReport,
	type MajorUpgrade,
	parseOutdated,
	planIssueAction,
	renderReport,
	renderTable,
} from "./deps-report-lib";

/** What `pnpm outdated -r --format json` prints for these `name: [current, latest]` pairs. */
function outdated(versions: Record<string, [string, string]>, dependents = ["app"]): string {
	const entries = Object.entries(versions).map(([name, [current, latest]]) => [
		name,
		{
			current,
			latest,
			wanted: current,
			dependentPackages: dependents.map((dependent) => ({ name: dependent, location: "/x" })),
		},
	]);
	return JSON.stringify(Object.fromEntries(entries));
}

const namesOf = (majors: MajorUpgrade[]): string[] => majors.map((major) => major.name);

describe("findMajors", () => {
	it.each([
		["a new major", "1.2.3", "2.0.0", true],
		["a major several ahead", "4.9.9", "7.0.1", true],
		["a minor", "1.2.3", "1.9.0", false],
		["a patch", "1.2.3", "1.2.9", false],
		["a minor below 1.0, where a minor may break", "0.7.6", "0.9.3", true],
		["a patch below 1.0", "0.7.6", "0.7.9", false],
		["the first stable release", "0.7.6", "1.0.0", true],
		["a patch below 0.1, where a patch may break", "0.0.3", "0.0.4", true],
		["an older latest", "2.0.0", "1.9.9", false],
		["a version it cannot read", "workspace:*", "2.0.0", false],
	])("%s: %s → %s", (_case, current, latest, listed) => {
		const majors = findMajors(parseOutdated(outdated({ pkg: [current, latest] })));
		expect(namesOf(majors)).toEqual(listed ? ["pkg"] : []);
	});

	it("lists them by name, each with the packages that use it", () => {
		const json = outdated({ zod: ["3.1.0", "4.0.0"], hono: ["4.2.0", "5.0.0"] }, ["web", "api"]);
		expect(findMajors(parseOutdated(json))).toEqual([
			{ name: "hono", current: "4.2.0", latest: "5.0.0", packages: ["api", "web"] },
			{ name: "zod", current: "3.1.0", latest: "4.0.0", packages: ["api", "web"] },
		]);
	});
});

describe("parseOutdated", () => {
	it("reads an empty scan as nothing outdated", () => {
		expect(parseOutdated("{}")).toEqual({});
	});

	// A failed scan read as an empty one would close the issue.
	it.each([
		["no output", ""],
		["an error message", "ERR_PNPM_FETCH_500 registry is down"],
		["JSON of another shape", "[]"],
		["an entry without versions", '{"hono":{"current":"4.2.0"}}'],
	])("throws on %s", (_case, output) => {
		expect(() => parseOutdated(output)).toThrow(DepsReportError);
	});
});

describe("renderTable", () => {
	const hono = { name: "hono", current: "4.2.0", latest: "5.0.0" };

	it("has no Used by column in a repository of one package", () => {
		expect(renderTable([{ ...hono, packages: ["app"] }])).toBe(
			"| Package | Installed | Latest |\n| --- | --- | --- |\n| `hono` | `4.2.0` | `5.0.0` |",
		);
	});

	it("says which packages use each one when there are several", () => {
		const table = renderTable([
			{ ...hono, packages: ["api"] },
			{ name: "zod", current: "3.1.0", latest: "4.0.0", packages: ["api", "web"] },
		]);
		expect(table).toContain("| Package | Installed | Latest | Used by |");
		expect(table).toContain("| `zod` | `3.1.0` | `4.0.0` | `api`, `web` |");
	});
});

describe("renderReport", () => {
	const majors = (latest: string): MajorUpgrade[] =>
		findMajors(parseOutdated(outdated({ hono: ["4.2.0", latest] })));

	it("counts in the singular and the plural", () => {
		expect(renderReport(majors("5.0.0")).body).toContain("1 dependency has a major upgrade");
		const two = findMajors(
			parseOutdated(outdated({ hono: ["4.2.0", "5.0.0"], zod: ["3.1.0", "4.0.0"] })),
		);
		expect(renderReport(two).body).toContain("2 dependencies have a major upgrade");
	});

	it("marks its body, so the job knows its own issue", () => {
		expect(isReport(renderReport(majors("5.0.0")).body)).toBe(true);
		expect(isReport("Someone else's issue about dependencies")).toBe(false);
	});

	it("gives the same list the same fingerprint, and another list another", () => {
		expect(renderReport(majors("5.0.0")).fingerprint).toBe(
			renderReport(majors("5.0.0")).fingerprint,
		);
		expect(renderReport(majors("6.0.0")).fingerprint).not.toBe(
			renderReport(majors("5.0.0")).fingerprint,
		);
	});
});

describe("planIssueAction", () => {
	const some = renderReport(findMajors(parseOutdated(outdated({ hono: ["4.2.0", "5.0.0"] }))));
	const more = renderReport(findMajors(parseOutdated(outdated({ hono: ["4.2.0", "6.0.0"] }))));
	const none = renderReport([]);

	it.each([
		["opens an issue for the first major", [], some, { action: "create" }],
		["does nothing with no major and no issue", [], none, { action: "none" }],
		[
			"leaves an issue that lists exactly these",
			[{ number: 7, body: some.body }],
			some,
			{ action: "skip", issue: 7 },
		],
		[
			"rewrites an issue that lists others",
			[{ number: 7, body: some.body }],
			more,
			{ action: "update", issue: 7 },
		],
		[
			"closes the issue once nothing is left",
			[{ number: 7, body: some.body }],
			none,
			{ action: "close", issue: 7 },
		],
	])("%s", (_case, open, report, action) => {
		expect(planIssueAction(open, report)).toEqual(action);
	});
});
