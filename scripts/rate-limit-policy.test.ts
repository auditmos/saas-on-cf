/**
 * Guardrails for the rate-limit policy.
 *
 * The policy module is only a single source of truth if nothing else states a
 * limit. These assertions are what keep that true: they fail when a threshold
 * reappears at a call site, when a Worker's declared bindings drift from the
 * policy, or when the `unsafe` escape hatch comes back.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// Source, not the built package: this guardrail must run before anything is built.
import { RATE_LIMIT_POLICY } from "../packages/data-ops/src/rate-limit/policy";
import { bindingsOf, modesOf, repoRoot, WORKERS as workers } from "./worker-config";

function sourceFiles(dir: string): string[] {
	const root = resolve(repoRoot, dir, "src");
	const found: string[] = [];

	const walk = (current: string) => {
		for (const entry of readdirSync(current)) {
			if (entry === "node_modules") continue;
			const full = join(current, entry);
			if (statSync(full).isDirectory()) {
				walk(full);
				continue;
			}
			if (!/\.(ts|tsx)$/.test(entry)) continue;
			if (entry.includes(".test.")) continue;
			found.push(full);
		}
	};

	walk(root);
	return found;
}

describe("limits are declared as rate-limit bindings", () => {
	for (const worker of workers) {
		it(`${worker.name}: declares a limiter in every mode`, () => {
			const modes = modesOf(worker);

			expect(modes.length).toBeGreaterThan(0);
			for (const { mode, worker: settings } of modes) {
				expect(
					bindingsOf(settings, "rate-limit").length,
					`${worker.configPath} mode "${mode}" declares no rate-limit binding`,
				).toBeGreaterThan(0);
			}
		});

		it(`${worker.name}: does not use the unsafe escape hatch`, () => {
			for (const { mode, worker: settings } of modesOf(worker)) {
				expect(
					settings.unsafe,
					`${worker.configPath} mode "${mode}" declares an unsafe block`,
				).toBeUndefined();
			}
		});

		it(`${worker.name}: every declared limiter matches the policy`, () => {
			const expected = RATE_LIMIT_POLICY.filter((rule) => rule.worker === worker.name);

			for (const { mode, worker: settings } of modesOf(worker)) {
				const byName = new Map(bindingsOf(settings, "rate-limit"));

				for (const rule of expected) {
					const declared = byName.get(rule.binding);
					expect(
						declared,
						`${worker.configPath} mode "${mode}" is missing "${rule.binding}" for rule ${rule.id}`,
					).toBeDefined();
					expect(
						declared?.simple,
						`${worker.configPath} mode "${mode}" "${rule.binding}" disagrees with rule ${rule.id}`,
					).toEqual({ limit: rule.limit, period: rule.period });
				}

				for (const name of byName.keys()) {
					expect(
						expected.some((rule) => rule.binding === name),
						`${worker.configPath} mode "${mode}" declares "${name}", which no policy rule uses`,
					).toBe(true);
				}
			}
		});

		it(`${worker.name}: gives every limiter its own namespace`, () => {
			for (const { mode, worker: settings } of modesOf(worker)) {
				const ids = bindingsOf(settings, "rate-limit").map(([, binding]) => binding.namespace);
				expect(new Set(ids).size, `${worker.configPath} mode "${mode}" reuses a namespace`).toBe(
					ids.length,
				);
			}
		});
	}
});

describe("no rate-limit threshold appears at a call site", () => {
	/** `limit: 10`, `period = 60`, `window: 30` — a number where a policy reference belongs. */
	const THRESHOLD = /\b(limit|period|window)\s*[:=]\s*\d+/;

	const thresholdsIn = (file: string): string[] =>
		readFileSync(file, "utf8")
			.split("\n")
			.map((line, index) => ({ line, number: index + 1 }))
			.filter(({ line }) => THRESHOLD.test(line.replace(/\/\/.*$/, "")))
			.map(({ line, number }) => `${file.slice(repoRoot.length + 1)}:${number} — ${line.trim()}`);

	const mentionsRateLimiting = (file: string): boolean =>
		/rateLimit|RATE_LIMIT|RATE_LIMITER/i.test(readFileSync(file, "utf8"));

	for (const worker of workers) {
		it(`${worker.name}: states no threshold in any rate-limit-aware source file`, () => {
			const offenders = sourceFiles(worker.dir).filter(mentionsRateLimiting).flatMap(thresholdsIn);

			expect(offenders, "thresholds belong in RATE_LIMIT_POLICY, not at call sites").toEqual([]);
		});
	}

	it("the policy is the only place a threshold is written", () => {
		const policy = readFileSync(
			resolve(repoRoot, "packages/data-ops/src/rate-limit/policy.ts"),
			"utf8",
		);

		expect(THRESHOLD.test(policy)).toBe(true);
	});

	it("every rule the policy declares is bound to a Worker this repo ships", () => {
		const names = new Set(workers.map((worker) => worker.name));

		for (const rule of RATE_LIMIT_POLICY) {
			expect(names.has(rule.worker), `rule ${rule.id} targets unknown worker`).toBe(true);
		}
	});

	it("gives every rule a distinct id, so budgets cannot collide", () => {
		const ids = RATE_LIMIT_POLICY.map((rule) => rule.id);

		expect(new Set(ids).size).toBe(ids.length);
	});
});
