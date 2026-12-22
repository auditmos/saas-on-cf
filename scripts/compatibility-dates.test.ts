import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { installedRuntimes, newestSupportedDate } from "./bump-stale-compat-dates";

const THRESHOLD_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const DATE_FIELD_RE = /\bcompatibilityDate\s*:\s*"(\d{4}-\d{2}-\d{2})"/;
const SKIP_DIRS = new Set([
	"node_modules",
	".cloudflare",
	".wrangler",
	".git",
	"dist",
	".turbo",
	"coverage",
]);

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

function findConfigFiles(dir: string, results: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			findConfigFiles(full, results);
		} else if (entry.name === "cloudflare.config.ts") {
			results.push(full);
		}
	}
	return results;
}

const files = findConfigFiles(repoRoot);

describe("cloudflare.config.ts compatibilityDate freshness", () => {
	it("finds at least one cloudflare.config.ts file", () => {
		expect(files.length).toBeGreaterThan(0);
	});

	for (const file of files) {
		const relative = file.slice(repoRoot.length + 1);
		it(`${relative} has compatibilityDate within ${THRESHOLD_DAYS} days`, () => {
			const content = readFileSync(file, "utf8");
			const match = content.match(DATE_FIELD_RE);
			const dateStr = match?.[1];
			expect(dateStr, `no compatibilityDate field in ${relative}`).toBeDefined();
			if (!dateStr) return;
			const parsed = Date.parse(dateStr);
			expect(Number.isNaN(parsed), `unparseable compatibilityDate in ${relative}`).toBe(false);
			const ageDays = (Date.now() - parsed) / MS_PER_DAY;
			expect(
				ageDays,
				`${relative} compatibilityDate is ${Math.floor(ageDays)}d old (threshold ${THRESHOLD_DAYS}d) — run \`pnpm tsx scripts/bump-stale-compat-dates.ts\` to bump`,
			).toBeLessThanOrEqual(THRESHOLD_DAYS);
		});

		// workerd refuses a Worker dated later than it knows, so a date past the
		// oldest local runtime stops `cf dev`, `vite dev` or the test pool.
		it(`${relative} has compatibilityDate no newer than its local runtimes support`, () => {
			const dateStr = readFileSync(file, "utf8").match(DATE_FIELD_RE)?.[1];
			const runtimes = installedRuntimes(dirname(file));
			const supported = newestSupportedDate(runtimes);
			expect(supported, `no local workerd found for ${relative}`).toBeDefined();
			if (!dateStr || !supported) return;

			const list = runtimes.map((r) => `${r.tool} → workerd ${r.workerd}`).join(", ");
			expect(
				dateStr <= supported,
				`${relative} compatibilityDate ${dateStr} is newer than ${supported}, the newest date its local runtimes support (${list}) — upgrade them, or lower the date`,
			).toBe(true);
		});
	}
});
