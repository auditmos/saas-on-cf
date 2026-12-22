/**
 * The entry refuses to start without what it cannot work without, in this
 * order: `CLOUDFLARE_ENV`, then `BETTER_AUTH_SECRET`, then
 * `BETTER_AUTH_BASE_URL`. Unset and `""` both count as missing; a value of
 * only spaces is not checked. `BETTER_AUTH_COOKIE_DOMAIN` is optional.
 */

import { createExecutionContext, env } from "cloudflare:test";
import { InvariantError } from "@repo/data-ops/errors";
import DataService from "./index";

const CLOUDFLARE_ENV_REQUIRED =
	"CLOUDFLARE_ENV is required — cloudflare.config.ts declares it for every mode";
const SECRET_REQUIRED =
	"BETTER_AUTH_SECRET is required — set it in .dev.vars, or as a Worker secret, equal to user-application's";
const BASE_URL_REQUIRED =
	"BETTER_AUTH_BASE_URL is required — set it in .dev.vars, or as a Worker secret, equal to user-application's";

/** The test env, with the database set so a start that passes the checks completes. */
const baseEnv: Env = Object.assign({}, env, {
	DATABASE_HOST: "db.entry-test.invalid/neondb",
	DATABASE_USERNAME: "entry-test-user",
	DATABASE_PASSWORD: "entry-test-password",
});

function start(workerEnv: Env) {
	return () => new DataService(createExecutionContext(), workerEnv);
}

function expectRefusal(starting: () => unknown, message: string) {
	expect(starting).toThrow(InvariantError);
	expect(starting).toThrow(expect.objectContaining({ name: "InvariantError", message }));
}

describe("DataService entry", () => {
	it("starts with the secret and the base URL the test environment provides", () => {
		expect(start(baseEnv)).not.toThrow();
	});

	it("refuses to start without CLOUDFLARE_ENV: an InvariantError", () => {
		expectRefusal(
			start(Object.assign({}, baseEnv, { CLOUDFLARE_ENV: "" })),
			CLOUDFLARE_ENV_REQUIRED,
		);
	});

	it("refuses to start with an empty BETTER_AUTH_SECRET", () => {
		expectRefusal(start(Object.assign({}, baseEnv, { BETTER_AUTH_SECRET: "" })), SECRET_REQUIRED);
	});

	it("refuses to start without BETTER_AUTH_SECRET", () => {
		expectRefusal(start(without(baseEnv, "BETTER_AUTH_SECRET")), SECRET_REQUIRED);
	});

	it("refuses to start with an empty BETTER_AUTH_BASE_URL", () => {
		expectRefusal(
			start(Object.assign({}, baseEnv, { BETTER_AUTH_BASE_URL: "" })),
			BASE_URL_REQUIRED,
		);
	});

	it("refuses to start without BETTER_AUTH_BASE_URL", () => {
		expectRefusal(start(without(baseEnv, "BETTER_AUTH_BASE_URL")), BASE_URL_REQUIRED);
	});

	it("names the secret first when the secret and the base URL are both empty", () => {
		expectRefusal(
			start(Object.assign({}, baseEnv, { BETTER_AUTH_SECRET: "", BETTER_AUTH_BASE_URL: "" })),
			SECRET_REQUIRED,
		);
	});

	it("names CLOUDFLARE_ENV first when it and the secret are both empty", () => {
		expectRefusal(
			start(Object.assign({}, baseEnv, { CLOUDFLARE_ENV: "", BETTER_AUTH_SECRET: "" })),
			CLOUDFLARE_ENV_REQUIRED,
		);
	});

	it("starts with an empty BETTER_AUTH_COOKIE_DOMAIN", () => {
		expect(start(Object.assign({}, baseEnv, { BETTER_AUTH_COOKIE_DOMAIN: "" }))).not.toThrow();
	});

	it("starts without BETTER_AUTH_COOKIE_DOMAIN", () => {
		expect(start(without(baseEnv, "BETTER_AUTH_COOKIE_DOMAIN"))).not.toThrow();
	});
});

/** `workerEnv` with `key` absent, not merely empty. */
function without(workerEnv: Env, key: string): Env {
	return Object.fromEntries(Object.entries(workerEnv).filter(([name]) => name !== key)) as Env;
}
