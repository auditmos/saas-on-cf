import { createExecutionContext, env } from "cloudflare:test";
import DataService from "./index";

describe("DataService entry", () => {
	it("refuses to start without CLOUDFLARE_ENV", () => {
		expect(() => new DataService(createExecutionContext(), { ...env, CLOUDFLARE_ENV: "" })).toThrow(
			expect.objectContaining({
				name: "MissingCloudflareEnvError",
				message: "CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
			}),
		);
	});
});
