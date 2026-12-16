import { InvariantError } from "@repo/data-ops/errors";
import { afterEach, expect, it } from "vitest";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import server from "./server";

afterEach(() => {
	resetTestEnv();
});

it("refuses to serve without CLOUDFLARE_ENV: an InvariantError", async () => {
	env.CLOUDFLARE_ENV = "";

	const error = await server.fetch(new Request("http://localhost/")).catch((e: unknown) => e);

	expect(error).toBeInstanceOf(InvariantError);
	expect(error).toMatchObject({
		name: "InvariantError",
		message: "CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
	});
});
