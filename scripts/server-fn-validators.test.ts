import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

/**
 * Every `.validator(` call in the server functions parses through `parseInput`
 * (#84, #91): only `parseInput` turns bad input into `VALIDATION` 400; a
 * validator that calls `schema.parse(data)` itself answers a typo with a
 * logged 500, and lint, types and the other tests accept it.
 *
 * The rule, read from the TypeScript AST: the call's whole argument must
 * contain a call to `parseInput(`, imported under that name from
 * PARSE_INPUT_MODULE. Anything else fails, with no opt-out: a schema passed
 * directly, a function defined elsewhere (wrap it in an arrow that calls
 * `parseInput`), an alias of `parseInput`, a `parseInput` from anywhere else.
 */

const PARSE_INPUT_MODULE = "@/core/middleware/server-fn-errors";

/** True when the file imports `parseInput`, under that name, from PARSE_INPUT_MODULE. */
function importsParseInput(file: ts.SourceFile): boolean {
	return file.statements.some((statement) => {
		if (!ts.isImportDeclaration(statement)) return false;
		if (!ts.isStringLiteral(statement.moduleSpecifier)) return false;
		if (statement.moduleSpecifier.text !== PARSE_INPUT_MODULE) return false;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings)) return false;
		return bindings.elements.some(
			(element) => element.name.text === "parseInput" && element.propertyName === undefined,
		);
	});
}

function callsParseInput(node: ts.Node): boolean {
	if (
		ts.isCallExpression(node) &&
		ts.isIdentifier(node.expression) &&
		node.expression.text === "parseInput"
	) {
		return true;
	}
	return ts.forEachChild(node, (child) => callsParseInput(child) || undefined) ?? false;
}

interface ValidatorCall {
	/** 1-based line of the `validator` name. */
	line: number;
	parsesInput: boolean;
}

function validatorCalls(fileName: string, source: string): ValidatorCall[] {
	const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
	const imported = importsParseInput(file);
	const calls: ValidatorCall[] = [];
	const visit = (node: ts.Node): void => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "validator"
		) {
			const { line } = file.getLineAndCharacterOfPosition(node.expression.name.getStart(file));
			calls.push({
				line: line + 1,
				parsesInput: imported && node.arguments.some(callsParseInput),
			});
		}
		ts.forEachChild(node, visit);
	};
	visit(file);
	return calls;
}

/** One line per `.validator(` call whose argument does not call `parseInput`. */
function validatorFindings(fileName: string, source: string): string[] {
	return validatorCalls(fileName, source)
		.filter((call) => !call.parsesInput)
		.map(
			(call) =>
				`${fileName}:${call.line}: .validator( does not call parseInput( imported from "${PARSE_INPUT_MODULE}"; write .validator((data: unknown) => parseInput(Schema, data))`,
		);
}

const PROBE = "apps/user-application/src/core/functions/probe.ts";

const IMPORT = `import { parseInput } from "${PARSE_INPUT_MODULE}";`;

/**
 * A server-function file: `firstLine` on line 1, and one `.validator(` call,
 * on line 6, that takes `argument`.
 */
function serverFn(argument: string, firstLine = IMPORT): string {
	return `${firstLine}
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const probe = createServerFn()
	.validator(${argument})
	.handler(async (ctx) => ctx.data);
`;
}

const FINDING_AT_6 = `${PROBE}:6: .validator( does not call parseInput( imported from "${PARSE_INPUT_MODULE}"; write .validator((data: unknown) => parseInput(Schema, data))`;

describe("the validator check, on a string of source", () => {
	it.each([
		["an arrow calling parseInput", "(data: unknown) => parseInput(Schema, data)"],
		["an arrow typed by z.infer", "(data: z.infer<typeof S>) => parseInput(S, data)"],
		[
			"an argument that spans lines",
			"(data: unknown) =>\n\t\tparseInput(\n\t\t\tSchema,\n\t\t\tdata,\n\t\t)",
		],
	])("passes %s", (_label, argument) => {
		expect(validatorFindings(PROBE, serverFn(argument))).toEqual([]);
	});

	it.each([
		["an arrow calling Schema.parse", "(data: unknown) => Schema.parse(data)"],
		["a schema passed directly", "Schema"],
		["a function defined elsewhere", "validateThing"],
		["an argument that spans lines", "(data: unknown) =>\n\t\tSchema.parse(\n\t\t\tdata,\n\t\t)"],
	])("fails %s, naming the file and the line", (_label, argument) => {
		expect(validatorFindings(PROBE, serverFn(argument))).toEqual([FINDING_AT_6]);
	});

	it.each([
		[
			"defined in the file",
			"const parseInput = (schema: z.ZodType, data: unknown) => schema.parse(data);",
			"(data: unknown) => parseInput(Schema, data)",
		],
		[
			"imported from another module",
			'import { parseInput } from "@/lib/parse";',
			"(data: unknown) => parseInput(Schema, data)",
		],
		[
			"imported under an alias",
			`import { parseInput as parse } from "${PARSE_INPUT_MODULE}";`,
			"(data: unknown) => parse(Schema, data)",
		],
	])("fails a parseInput %s", (_label, firstLine, argument) => {
		expect(validatorFindings(PROBE, serverFn(argument, firstLine))).toEqual([FINDING_AT_6]);
	});

	it("judges each .validator( call on its own", () => {
		const source = `${serverFn("(data: unknown) => parseInput(Schema, data)")}
export const second = createServerFn()
	.validator((data: unknown) => Schema.parse(data))
	.handler(async (ctx) => ctx.data);
`;

		expect(source.split("\n")[9]).toBe("\t.validator((data: unknown) => Schema.parse(data))");
		expect(validatorFindings(PROBE, source)).toEqual([FINDING_AT_6.replace(":6:", ":10:")]);
	});
});

const ROOT = join(import.meta.dirname, "..");
const FUNCTIONS = "apps/user-application/src/core/functions";

describe("the server functions", () => {
	const files = readdirSync(join(ROOT, FUNCTIONS), { recursive: true, encoding: "utf8" })
		.filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
		.map((path) => {
			const fileName = `${FUNCTIONS}/${path}`;
			return { fileName, source: readFileSync(join(ROOT, fileName), "utf8") };
		});

	it("parse every .validator( argument through parseInput", () => {
		expect(files.flatMap((f) => validatorFindings(f.fileName, f.source))).toEqual([]);
	});

	// Without one, a renamed method or a broken walk would pass unseen.
	it("have validators for the check to judge", () => {
		expect(files.flatMap((f) => validatorCalls(f.fileName, f.source)).length).toBeGreaterThan(0);
	});
});
