import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkHyperdriveDrift } from "./hyperdrive-drift";
import { modesOf, repoRoot, WORKERS } from "./worker-config";

const SETUP_FILE = resolve(repoRoot, "packages/data-ops/src/database/setup.ts");

describe("hyperdrive drift", () => {
	it("passes for the current Neon-based repo state", () => {
		const report = checkHyperdriveDrift({
			setupSource: readFileSync(SETUP_FILE, "utf8"),
			workers: WORKERS.map((project) => ({
				name: project.name,
				modes: modesOf(project).map(({ worker }) => worker.env ?? {}),
			})),
		});
		expect(
			report.adapter,
			"Neon adapter expected — switch to drizzle-orm/postgres-js or node-postgres requires hyperdrive bindings; see packages/data-ops/AGENTS.md",
		).toBe("neon");
		expect(report.missingHyperdrive).toEqual([]);
	});

	it("reports non-Neon adapter + missing hyperdrive bindings on a synthetic fork", () => {
		const report = checkHyperdriveDrift({
			setupSource: `import { drizzle } from "drizzle-orm/postgres-js";`,
			workers: [
				{ name: "data-service", modes: [{ CLOUDFLARE_ENV: { type: "text" } }] },
				{ name: "user-application", modes: [{}] },
			],
		});
		expect(report.adapter).toBe("non-neon");
		expect(report.adapterImport).toBe("drizzle-orm/postgres-js");
		expect(report.missingHyperdrive).toEqual(["data-service", "user-application"]);
	});

	it("passes for non-Neon adapter when both configs declare hyperdrive bindings", () => {
		const report = checkHyperdriveDrift({
			setupSource: `import { drizzle } from "drizzle-orm/postgres-js";`,
			workers: [
				{ name: "data-service", modes: [{ HYPERDRIVE: { type: "hyperdrive" } }] },
				// A binding in one mode only (production) is also acceptable.
				{ name: "user-application", modes: [{}, { HYPERDRIVE: { type: "hyperdrive" } }] },
			],
		});
		expect(report.adapter).toBe("non-neon");
		expect(report.missingHyperdrive).toEqual([]);
	});
});
