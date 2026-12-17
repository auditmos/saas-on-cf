/**
 * Guardrail for the log's redaction (contract point 6): the value of every
 * secret env var either Worker reads is `[redacted]` in a logged error's
 * message and stack, as written and percent-encoded. Every env var the apps declare must be classified below,
 * so a credential added to either app cannot reach the log unnoticed.
 */

import { dirname, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Source, not the built package: this guardrail must run before anything is built.
import { logUnhandledError } from "../packages/data-ops/src/errors";
import { declaredEnvVars } from "./worker-env";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

/** Credentials, and the database's address: never in the log. */
const SECRET = [
	"DATABASE_HOST",
	"DATABASE_PASSWORD",
	"DATABASE_USERNAME",
	"BETTER_AUTH_SECRET",
	"API_TOKEN",
	"DATA_SERVICE_API_TOKEN",
];

/** No credential, and what a reader of the log needs to place the failure. */
const READABLE = [
	"CLOUDFLARE_ENV",
	"ALLOWED_ORIGINS",
	"BETTER_AUTH_BASE_URL",
	"BETTER_AUTH_COOKIE_DOMAIN",
	"VITE_DATA_SERVICE_URL",
];

const declared = new Set(
	["data-service", "user-application"].flatMap((app) => [
		...declaredEnvVars(resolve(repoRoot, `apps/${app}/worker-configuration.d.ts`)),
	]),
);

/** An error carrying `value` in exactly one position. */
const POSITIONS = {
	message: (value: string) =>
		Object.assign(new Error(`connect failed with ${value}`), {
			stack: "Error: connect failed\n    at connect (setup.ts:1:1)",
		}),
	stack: (value: string) =>
		Object.assign(new Error("connect failed"), {
			stack: `Error: connect failed\n    at connect (${value}:1:1)`,
		}),
} as const;

const ROWS = SECRET.flatMap((key) =>
	(Object.keys(POSITIONS) as Array<keyof typeof POSITIONS>).map((position) => ({ key, position })),
);

let logged: string[] = [];

beforeEach(() => {
	logged = [];
	vi.spyOn(console, "error").mockImplementation((line: unknown) => {
		logged.push(String(line));
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function logWith(key: string, value: string, error: Error): { message: string; stack: string } {
	logUnhandledError({
		error,
		requestId: "req-1",
		method: "POST",
		route: "/x",
		env: { [key]: value },
	});
	expect(logged).toHaveLength(1);
	return JSON.parse(logged[0] ?? "").error;
}

describe("log redaction covers every env var the Workers declare", () => {
	it("classifies each declared env var exactly once, as secret or readable", () => {
		expect([...SECRET, ...READABLE].sort()).toEqual([...declared].sort());
	});

	it.each(ROWS)("redacts $key in the $position", ({ key, position }) => {
		const value = `value-of-${key}`;

		const logged = logWith(key, value, POSITIONS[position](value));

		expect(logged[position]).toContain("[redacted]");
		expect(JSON.stringify(logged)).not.toContain(value);
	});

	it.each(ROWS)("redacts $key percent-encoded in the $position", ({ key, position }) => {
		const value = `p@ss/${key}:1`;
		const encoded = encodeURIComponent(value);

		const logged = logWith(key, value, POSITIONS[position](encoded));

		expect(logged[position]).toContain("[redacted]");
		expect(JSON.stringify(logged)).not.toContain(encoded);
	});

	it.each(READABLE)("leaves %s readable", (key) => {
		const value = `value-of-${key}`;

		const logged = logWith(key, value, POSITIONS.message(value));

		expect(logged.message).toBe(`connect failed with ${value}`);
	});
});
