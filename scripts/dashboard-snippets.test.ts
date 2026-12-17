/**
 * Guardrail: every section of a dashboard page's "Key Code" snippet is the
 * current code it claims to show.
 *
 * The demo pages print code next to the behaviour it produces. A snippet that
 * drifts teaches the reader code the repository no longer runs (#77: `throw new
 * Error` where binding.ts throws `toApiError`, a `{ message, code }` body
 * data-service never sends, an `onSuccess: (result) => …` for a function that
 * returns nothing).
 *
 * A section runs from a non-blank line to the next blank line. One that starts
 * with `// <path>.ts` shows that file under `apps/user-application/src`; any
 * other shows the page's own code (its `Route`, search schema, queries,
 * mutations). Every line of it that is not a comment has to be a line of that
 * code; indentation, a trailing ` // …` remark and the quote character aside.
 * Leaving lines out is fine; changing one is not. The page is read without its
 * snippets, so a snippet cannot vouch for itself.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appSrc = resolve(
	dirname(new URL(import.meta.url).pathname),
	"..",
	"apps/user-application/src",
);
const DASHBOARD = "routes/_auth/dashboard";

/** The 15 pages that show a "Key Code" card. */
const PAGES = ["direct", "binding", "api"].flatMap((pattern) =>
	["create", "read", "update", "delete", "list"].map((page) => `${pattern}/${page}.tsx`),
);

const SNIPPET = /<pre[^>]*>\s*\{`([\s\S]*?)`\}\s*<\/pre>/g;
const KEY_CODE = /Key Code[^<]*<\/CardTitle>[\s\S]*?<pre[^>]*>\s*\{`([\s\S]*?)`\}\s*<\/pre>/g;
const FILE_HEADER = /^\/\/ ((?:lib|core)\/[\w./-]+\.tsx?)$/;

/** The text a template literal displays: `\``, `\${` and `\\` unescaped. */
const displayed = (raw: string) => raw.replace(/\\([`$\\])/g, "$1");

/** A line as code: no indentation, no trailing ` // …` remark, either quote character. */
const asCode = (line: string) =>
	line
		.replace(/\s\/\/\s.*$/, "")
		.trim()
		.replaceAll("'", '"');

const read = (file: string) => readFileSync(join(appSrc, file), "utf8");

/** The lines of `file` as code; a dashboard page without its own snippets. */
function codeOf(file: string): Set<string> {
	return new Set(read(file).replace(SNIPPET, "").split("\n").map(asCode));
}

interface Section {
	page: string;
	file: string;
	lines: string[];
}

/** A snippet's blank-line-separated blocks, each as its non-blank lines, trimmed. */
const blocksOf = (snippet: string) =>
	snippet.split(/\n\s*\n/).map((block) =>
		block
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
	);

/** A block shows the file its first line names, else the page; comments claim nothing. */
const sectionOf = (page: string, block: string[]): Section => ({
	page,
	file: FILE_HEADER.exec(block[0] ?? "")?.[1] ?? `${DASHBOARD}/${page}`,
	lines: block.filter((line) => !line.startsWith("//")).map(asCode),
});

const sectionsOf = (page: string): Section[] =>
	[...read(`${DASHBOARD}/${page}`).matchAll(KEY_CODE)]
		.flatMap(([, raw]) => blocksOf(displayed(raw ?? "")))
		.map((block) => sectionOf(page, block))
		.filter((section) => section.lines.length > 0);

const sections = PAGES.flatMap(sectionsOf);
const label = ({ page, file }: Section) =>
	`${page} → ${file === `${DASHBOARD}/${page}` ? "the page" : file}`;

describe("dashboard snippets show the current code", () => {
	it.each(PAGES)("finds a Key Code snippet with code in %s (guards the parser)", (page) => {
		expect(sections.some((section) => section.page === page)).toBe(true);
	});

	it("finds the sections #77 named", () => {
		const named = new Set(sections.map(label));
		expect(named).toContain("api/delete.tsx → lib/api-client.ts");
		expect(named).toContain("binding/list.tsx → core/functions/clients/binding.ts");
		expect(named).toContain("binding/read.tsx → core/functions/clients/binding.ts");
		expect(named).toContain("direct/delete.tsx → the page");
	});

	it("reads a page without its snippets, so a snippet cannot vouch for itself", () => {
		expect(codeOf(`${DASHBOARD}/direct/create.tsx`)).not.toContain(
			asCode("// core/functions/clients/direct.ts"),
		);
		expect(codeOf(`${DASHBOARD}/direct/create.tsx`)).toContain(
			asCode("const placed = usePlacedError(mutation.error, CLIENT_INPUTS);"),
		);
	});

	it.each(sections.map((section) => [label(section), section] as const))("%s", (_, section) => {
		const actual = codeOf(section.file);
		expect(section.lines.filter((line) => !actual.has(line))).toEqual([]);
	});
});
