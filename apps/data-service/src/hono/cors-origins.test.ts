import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { App } from "./app";

// The rule (#96): in dev, an origin is also allowed when `URL` parses it with scheme `https:` and
// a hostname ending in `.localhost`, on any port. Every other environment reads ALLOWED_ORIGINS only.

/** What the browser is told about `origin`: by the preflight, and by the request after it. */
async function allowOrigin(origin: string, vars: Partial<Env>): Promise<(string | null)[]> {
	const answers = [
		new Request("http://localhost/clients", {
			method: "OPTIONS",
			headers: { origin, "Access-Control-Request-Method": "POST" },
		}),
		new Request("http://localhost/health/live", { headers: { origin } }),
	].map((request) => App.fetch(request, { ...env, ...vars }));
	return (await Promise.all(answers)).map((res) => res.headers.get("access-control-allow-origin"));
}

describe("the origins data-service lets a browser call it from", () => {
	it.each([
		["http://localhost:3000", true],
		["http://127.0.0.1:3000", true],
		["https://saas-on-cf.localhost", true],
		["https://fix-ui.saas-on-cf.localhost", true],
		["https://saas-on-cf.localhost:1355", true],
		["https://other.localhost", true],
		["http://saas-on-cf.localhost", false],
		["https://saas-on-cf.localhost.example.com", false],
		["https://evillocalhost", false],
		["null", false],
		// Further forms of the same rule.
		["https://localhost", false],
		["https://localhost:3000", false],
		["http://localhost:5173", false],
		["https://example.com/.localhost", false],
		["https://example.com?x=.localhost", false],
		["https://saas-on-cf.localhost@example.com", false],
		["ws://saas-on-cf.localhost", false],
		["not a url", false],
	])("dev, %s: allowed %s", async (origin, allowed) => {
		const answer = allowed ? origin : null;
		expect(await allowOrigin(origin, { CLOUDFLARE_ENV: "dev" })).toEqual([answer, answer]);
	});

	it.each(["staging", "production"] as const)(
		"%s: a .localhost origin is allowed only when ALLOWED_ORIGINS lists it",
		async (environment) => {
			const origin = "https://saas-on-cf.localhost";
			const vars = { CLOUDFLARE_ENV: environment } as unknown as Partial<Env>;

			expect(await allowOrigin(origin, { ...vars, ALLOWED_ORIGINS: "" })).toEqual([null, null]);
			expect(
				await allowOrigin(origin, { ...vars, ALLOWED_ORIGINS: "https://app.example.com" }),
			).toEqual([null, null]);
			expect(await allowOrigin(origin, { ...vars, ALLOWED_ORIGINS: origin })).toEqual([
				origin,
				origin,
			]);
		},
	);
});
