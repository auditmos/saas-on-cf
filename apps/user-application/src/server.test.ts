import { afterEach, expect, it } from "vitest";
import { env, resetTestEnv } from "@/test/cloudflare-workers";
import server from "./server";

afterEach(() => {
	resetTestEnv();
});

it("refuses to serve without CLOUDFLARE_ENV", async () => {
	env.CLOUDFLARE_ENV = "";

	await expect(server.fetch(new Request("http://localhost/"))).rejects.toMatchObject({
		name: "MissingCloudflareEnvError",
		message: "CLOUDFLARE_ENV is required — declare it in wrangler.jsonc vars per env block",
	});
});
