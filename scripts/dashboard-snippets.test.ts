/**
 * Guardrail: a dashboard page's "Key Code" snippet that names a source file
 * shows that file's code as it is.
 *
 * The demo pages print code next to the behaviour it produces. A snippet that
 * drifts from the file it names teaches the reader code the repository no
 * longer runs (#77: `throw new Error` where binding.ts throws `toApiError`, a
 * `{ message, code }` body data-service never sends).
 *
 * A section starts at a line `// <path>.ts` and runs to the next blank line.
 * Every line of it that is not a comment has to be a line of `<path>` under
 * `apps/user-application/src`; indentation, a trailing ` // …` remark and the
 * quote character aside.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appSrc = resolve(
	dirname(new URL(import.meta.url).pathname),
	"..",
	"apps/user-application/src",
);
const dashboard = join(appSrc, "routes/_auth/dashboard");

const SNIPPET = /<pre[^>]*>\s*\{`([\s\S]*?)`\}\s*<\/pre>/g;
const FILE_HEADER = /^\/\/ ((?:lib|core)\/[\w./-]+\.tsx?)$/;

/** The text a template literal displays: `\``, `\${` and `\\` unescaped. */
const displayed = (raw: string) => raw.replace(/\\([`$\\])/g, "$1");

/** A line as code: no indentation, no trailing ` // …` remark, either quote character. */
const asCode = (line: string) =>
	line
		.replace(/\s\/\/\s.*$/, "")
		.trim()
		.replaceAll("'", '"');

interface Section {
	page: string;
	file: string;
	lines: string[];
}

function sectionsOf(page: string): Section[] {
	const sections: Section[] = [];
	const source = readFileSync(join(dashboard, page), "utf8");
	for (const [, raw] of source.matchAll(SNIPPET)) {
		let current: Section | null = null;
		for (const line of displayed(raw ?? "").split("\n")) {
			const header = FILE_HEADER.exec(line.trim());
			if (header?.[1]) {
				current = { page, file: header[1], lines: [] };
				sections.push(current);
			} else if (line.trim() === "") {
				current = null;
			} else if (current && !line.trim().startsWith("//")) {
				current.lines.push(asCode(line));
			}
		}
	}
	return sections;
}

const pages = readdirSync(dashboard, { recursive: true, encoding: "utf8" }).filter((path) =>
	path.endsWith(".tsx"),
);
const sections = pages.flatMap(sectionsOf);

describe("dashboard snippets show the code of the file they name", () => {
	it("finds the snippets the pages show (guards against a parser that matches nothing)", () => {
		const named = new Set(sections.map(({ page, file }) => `${page} → ${file}`));
		expect(named).toContain("api/delete.tsx → lib/api-client.ts");
		expect(named).toContain("binding/list.tsx → core/functions/clients/binding.ts");
		expect(named).toContain("binding/read.tsx → core/functions/clients/binding.ts");
	});

	it.each(sections.map((section) => [`${section.page} → ${section.file}`, section] as const))(
		"%s",
		(_, { file, lines }) => {
			const actual = new Set(readFileSync(join(appSrc, file), "utf8").split("\n").map(asCode));
			expect(lines.length).toBeGreaterThan(0);
			expect(lines.filter((line) => !actual.has(line))).toEqual([]);
		},
	);
});
