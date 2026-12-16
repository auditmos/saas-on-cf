import { createExecutionContext, env } from "cloudflare:test";
import { InvariantError } from "@repo/data-ops/errors";
import DataService from "./index";

describe("DataService entry", () => {
	it("refuses to start without CLOUDFLARE_ENV: an InvariantError", () => {
		const start = () => new DataService(createExecutionContext(), { ...env, CLOUDFLARE_ENV: "" });

		expect(start).toThrow(InvariantError);
		expect(start).toThrow(
			expect.objectContaining({
				name: "InvariantError",
				message: "CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
			}),
		);
	});
});
