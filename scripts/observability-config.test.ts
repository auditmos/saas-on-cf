import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { modesOf, repoRoot, WORKERS } from "./worker-config";

function isRateInRange(value: unknown): boolean {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * A mode returns one complete configuration and inherits nothing, so each is
 * checked on its own: a mode added later gets no observability anybody
 * thought about unless it declares it.
 */
describe("cloudflare.config.ts observability sampling config", () => {
	for (const project of WORKERS) {
		for (const { mode, worker } of modesOf(project)) {
			const where = `${project.configPath} mode "${mode}"`;
			const obs = worker.observability;

			describe(where, () => {
				it("has observability.enabled === true", () => {
					expect(obs?.enabled, `${where} missing observability.enabled`).toBe(true);
				});

				it("has observability.logs.headSamplingRate in [0, 1]", () => {
					expect(
						isRateInRange(obs?.logs?.headSamplingRate),
						`${where} observability.logs.headSamplingRate must be a number in [0,1]`,
					).toBe(true);
				});

				it("has observability.traces.enabled === true", () => {
					expect(obs?.traces?.enabled, `${where} missing observability.traces.enabled`).toBe(true);
				});

				it("has observability.traces.headSamplingRate in [0, 1]", () => {
					expect(
						isRateInRange(obs?.traces?.headSamplingRate),
						`${where} observability.traces.headSamplingRate must be a number in [0,1]`,
					).toBe(true);
				});
			});
		}
	}
});

/**
 * A stack trace nobody can read is not observability. `cf deploy` uploads
 * every source map in the build output and nothing asks for one by name, so
 * the build has to emit it: each Worker's Vite config says so for the `ssr`
 * environment, which is the Worker. Server bundle only: a map beside the
 * client bundle is published, and publishing the sources is a different
 * decision entirely.
 */
describe("each Worker's build emits the source map its deploy uploads", () => {
	const VITE_CONFIGS = [
		"apps/data-service/vite.config.mts",
		"apps/user-application/vite.config.ts",
	];

	for (const path of VITE_CONFIGS) {
		const viteConfig = readFileSync(resolve(repoRoot, path), "utf8").replace(/\s+/g, "");

		it(`${path}: enables source maps for the Worker's bundle`, () => {
			expect(
				/environments:\{[^}]*ssr:\{build:\{[^}]*sourcemap:true/.test(viteConfig),
				`${path} must set environments.ssr.build.sourcemap = true`,
			).toBe(true);
		});

		it(`${path}: does not enable them for a client bundle`, () => {
			expect(
				viteConfig.split("sourcemap:true").length - 1 > 1,
				`a top-level build.sourcemap in ${path} would publish the client's sources — scope it to the ssr environment`,
			).toBe(false);
		});
	}
});
