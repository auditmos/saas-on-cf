import { describe, expect, it } from "vitest";
import {
	planCompatibilityDate,
	readCompatibilityDate,
	replaceCompatibilityDate,
	workerdPackages,
} from "./compat-date-lib";

const FILE = "cloudflare.config.ts";

describe("readCompatibilityDate", () => {
	it("reads the date from a config with comments", () => {
		const source = `const shared = {
			// compatibilityDate: "2020-01-01" was the first one
			compatibilityDate: "2026-05-25", // bumped weekly
		};`;
		expect(readCompatibilityDate(source, FILE)).toBe("2026-05-25");
	});

	it.each([
		["missing", 'name: "app",', /has 0 compatibilityDate/],
		["not a string literal", "compatibilityDate: DATE,", /has 0 compatibilityDate/],
		["not ISO", 'compatibilityDate: "25-05-2026",', /not a YYYY-MM-DD/],
		["not a calendar day", 'compatibilityDate: "2026-02-30",', /not a YYYY-MM-DD/],
		[
			"there twice",
			'compatibilityDate: "2026-05-25",\ncompatibilityDate: "2026-05-26",',
			/has 2 compatibilityDate/,
		],
	])("throws and names the file when the date is %s", (_label, source, reason) => {
		const read = () => readCompatibilityDate(source, FILE);
		expect(read).toThrow(reason);
		expect(read).toThrow(FILE);
	});
});

describe("replaceCompatibilityDate", () => {
	it("changes the date and nothing else", () => {
		const source = '{\n\t// "2026-05-25" is old\n\tcompatibilityDate: "2026-05-25", // keep\n}\n';
		expect(replaceCompatibilityDate(source, "2026-11-19", FILE)).toBe(
			'{\n\t// "2026-05-25" is old\n\tcompatibilityDate: "2026-11-19", // keep\n}\n',
		);
	});

	it("throws and names the file when there is no date to change", () => {
		expect(() => replaceCompatibilityDate("# Template\n", "2026-11-19", "README.md")).toThrow(
			/README\.md has 0 compatibilityDate/,
		);
	});
});

describe("workerdPackages", () => {
	const ls = (dependencies: unknown) =>
		JSON.stringify([{ name: "app", path: "/repo", dependencies }]);

	it("collects every workerd in the tree, however deep, once each", () => {
		const workerd = (version: string) => ({ version, path: `/store/workerd@${version}` });
		const json = ls({
			"@cloudflare/vite-plugin": {
				dependencies: { miniflare: { dependencies: { workerd: workerd("1.20261216.1") } } },
			},
			cf: {
				dependencies: {
					miniflare: { dependencies: { workerd: workerd("1.20261216.1") } },
					"@cloudflare/unenv-preset": { dependencies: { workerd: workerd("1.20261119.1") } },
				},
			},
		});

		expect(workerdPackages(json)).toEqual([
			{ version: "1.20261119.1", path: "/store/workerd@1.20261119.1" },
			{ version: "1.20261216.1", path: "/store/workerd@1.20261216.1" },
		]);
	});

	it("throws when the tree has no workerd, rather than reading that as no limit", () => {
		expect(() => workerdPackages(ls({ hono: { version: "4.13.10", path: "/x" } }))).toThrow(
			/found no workerd/,
		);
	});

	it("throws when pnpm printed something other than JSON", () => {
		expect(() => workerdPackages("ERR_PNPM_NO_LOCKFILE")).toThrow(/no JSON.*ERR_PNPM_NO_LOCKFILE/);
	});
});

describe("planCompatibilityDate", () => {
	const runtime = (compatibilityDate: string, version = "1.x") => ({ version, compatibilityDate });
	const plan = (overrides: Partial<Parameters<typeof planCompatibilityDate>[0]>) =>
		planCompatibilityDate({
			dates: ["2026-05-25"],
			today: "2026-11-23",
			runtimes: [runtime("2026-11-19")],
			staleThresholdDays: 90,
			...overrides,
		});

	it.each([
		["at the threshold", "2026-08-25", 90],
		["inside it", "2026-11-01", 22],
	])("leaves a date %s alone", (_label, current, ageDays) => {
		expect(plan({ dates: [current] })).toEqual({ kind: "fresh", current, ageDays });
	});

	it("bumps to today when every runtime supports it", () => {
		expect(plan({ today: "2026-11-10" })).toEqual({
			kind: "bump",
			current: "2026-05-25",
			target: "2026-11-10",
			ageDays: 169,
			limitedBy: "today",
			stillStale: false,
		});
	});

	// The bot used to bump to today, which workerd refused to start on: the job
	// failed every Tuesday from 2026-11-03.
	it("caps the bump at the oldest runtime", () => {
		const runtimes = [runtime("2026-11-19", "1.20261119.1"), runtime("2026-11-17", "1.20261117.1")];
		expect(plan({ runtimes })).toEqual({
			kind: "bump",
			current: "2026-05-25",
			target: "2026-11-17",
			ageDays: 182,
			limitedBy: "workerd 1.20261117.1",
			stillStale: false,
		});
	});

	it("flags a capped bump that is still past the threshold", () => {
		expect(plan({ runtimes: [runtime("2026-07-08", "1.20260708.1")] })).toMatchObject({
			kind: "bump",
			target: "2026-07-08",
			stillStale: true,
		});
	});

	it.each([
		["the current date", "2026-05-25"],
		["an earlier one", "2026-05-01"],
	])("is blocked when a runtime stops at %s", (_label, newestSupported) => {
		const runtimes = [runtime(newestSupported, "1.old"), runtime("2026-11-19", "1.new")];
		expect(plan({ runtimes })).toEqual({
			kind: "blocked",
			current: "2026-05-25",
			ageDays: 182,
			newestSupported,
			limitedBy: "workerd 1.old",
		});
	});

	it.each([Number.NaN, -1, 1.5])("throws on a threshold of %s days", (staleThresholdDays) => {
		expect(() => plan({ staleThresholdDays })).toThrow(/whole number of days/);
	});

	it("throws with no runtime to cap the date, rather than bumping uncapped", () => {
		expect(() => plan({ runtimes: [] })).toThrow(/no workerd/);
	});

	// A repository with several Workers: one stale date is enough to move them all.
	it("judges several dates by the oldest", () => {
		expect(plan({ dates: ["2026-11-01", "2026-05-25", "2026-10-07"] })).toMatchObject({
			kind: "bump",
			current: "2026-05-25",
			ageDays: 182,
			target: "2026-11-19",
		});
		expect(plan({ dates: ["2026-11-01", "2026-10-07"] })).toEqual({
			kind: "fresh",
			current: "2026-10-07",
			ageDays: 47,
		});
	});

	it("throws with no date to plan for", () => {
		expect(() => plan({ dates: [] })).toThrow(/no compatibilityDate/);
	});

	it.each([
		["a runtime", { runtimes: [runtime("undefined")] }],
		["today", { today: "2026-11-31" }],
		["the current date", { dates: ["May 25"] }],
	])("throws when %s is not a calendar day", (_label, overrides) => {
		expect(() => plan(overrides)).toThrow(/not a YYYY-MM-DD/);
	});
});
