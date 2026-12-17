import { env } from "cloudflare:test";
import { getDb } from "@repo/data-ops/database/setup";
import { afterEach, describe, expect, it, vi } from "vitest";
import health from "./health-handlers";

// The database boundary: `checkDatabase` runs for real against this double.
vi.mock("@repo/data-ops/database/setup", () => ({ getDb: vi.fn() }));

afterEach(() => {
	vi.restoreAllMocks();
});

function readyReq(ip: string) {
	return new Request("http://localhost/ready", {
		headers: { "cf-connecting-ip": ip },
	});
}

function randIp() {
	const o = () => Math.floor(Math.random() * 250) + 1;
	return `10.${o()}.${o()}.${o()}`;
}

describe("GET /health/ready", () => {
	it("never returns 429, even when hammered well past any rate-limit budget", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const ip = randIp();

		for (let i = 0; i < 30; i++) {
			const res = await health.fetch(readyReq(ip), env);
			expect(res.status, `request #${i + 1} returned ${res.status}`).not.toBe(429);
		}
	});

	it("answers 503 for an unreachable database and logs it redacted with the Worker's env (2026-12-17)", async () => {
		const password = "db-password-dummy-123";
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.mocked(getDb).mockReturnValue({
			execute: async () => {
				throw new Error(`password ${password} rejected`);
			},
		} as unknown as ReturnType<typeof getDb>);

		const res = await health.fetch(readyReq(randIp()), { ...env, DATABASE_PASSWORD: password });

		expect(res.status).toBe(503);
		expect(logged).toHaveBeenCalledTimes(1);
		const line = logged.mock.calls[0]?.[0] as string;
		expect(JSON.parse(line)).toMatchObject({
			message: "health_check_failed",
			check: "database",
			error: { name: "Error", message: "password [redacted] rejected" },
		});
		expect(line).not.toContain(password);
	});
});
