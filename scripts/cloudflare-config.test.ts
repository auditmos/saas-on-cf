import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { requireMode } from "./require-mode";
import { bindingsOf, modesOf, repoRoot, WORKERS } from "./worker-config";

const MANIFESTS = [
	"package.json",
	"apps/data-service/package.json",
	"apps/user-application/package.json",
	"packages/data-ops/package.json",
];

interface Manifest {
	scripts?: Record<string, string>;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
}

function readManifest(path: string): Manifest {
	return JSON.parse(readFileSync(resolve(repoRoot, path), "utf8")) as Manifest;
}

/**
 * `cf` reads `cloudflare.config.ts` and nothing else. A Wrangler configuration
 * file beside it is ignored, so whatever it says drifts from what is deployed
 * while still looking like the truth; one without it stops `cf` altogether.
 */
describe("cloudflare.config.ts is the only Worker configuration", () => {
	const SKIP_DIRS = new Set(["node_modules", ".git", ".cloudflare", ".wrangler", "dist"]);
	const WRANGLER_FILES = new Set([
		"wrangler.json",
		"wrangler.jsonc",
		"wrangler.toml",
		"wrangler.config.ts",
	]);

	function findWranglerFiles(dir: string, found: string[] = []): string[] {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (SKIP_DIRS.has(entry.name)) continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) findWranglerFiles(full, found);
			else if (WRANGLER_FILES.has(entry.name)) found.push(full.slice(repoRoot.length + 1));
		}
		return found;
	}

	it("the repo holds no Wrangler configuration file", () => {
		expect(
			findWranglerFiles(repoRoot),
			"cf ignores a Wrangler configuration file: move what it declares into cloudflare.config.ts and delete it",
		).toEqual([]);
	});

	for (const project of WORKERS) {
		it(`${project.name}: has a cloudflare.config.ts`, () => {
			expect(existsSync(resolve(repoRoot, project.configPath))).toBe(true);
		});
	}

	for (const manifest of MANIFESTS) {
		it(`${manifest}: neither depends on wrangler nor runs it`, () => {
			const { scripts = {}, dependencies = {}, devDependencies = {} } = readManifest(manifest);

			expect(Object.keys({ ...dependencies, ...devDependencies })).not.toContain("wrangler");
			for (const [name, command] of Object.entries(scripts)) {
				expect(
					/\bwrangler\b/.test(command),
					`${manifest} script "${name}" runs wrangler, which does not read cloudflare.config.ts`,
				).toBe(false);
			}
		});
	}
});

describe("every mode builds the environment it is named for", () => {
	for (const project of WORKERS) {
		it(`${project.name}: has a staging and a production mode`, () => {
			expect(project.environmentByMode).toMatchObject({
				staging: "staging",
				production: "production",
			});
		});

		it(`${project.name}: every mode sets CLOUDFLARE_ENV to its environment`, () => {
			for (const { mode, environment, worker } of modesOf(project)) {
				expect(
					worker.env?.CLOUDFLARE_ENV,
					`${project.configPath} mode "${mode}" must set CLOUDFLARE_ENV to "${environment}"`,
				).toEqual({ type: "text", value: environment });
			}
		});

		it(`${project.name}: every mode names the Worker after its environment`, () => {
			for (const { mode, environment, worker } of modesOf(project)) {
				expect(
					worker.name.endsWith(`-${environment}`),
					`${project.configPath} mode "${mode}" deploys "${worker.name}", which is not the ${environment} Worker`,
				).toBe(true);
			}
		});

		it(`${project.name}: refuses a mode it does not know`, () => {
			expect(() => project.evaluate({ mode: "stagin", isPreview: false })).toThrow(
				'Unknown mode "stagin"',
			);
		});

		// `cf workers secrets update` and the other API commands load the file
		// without a mode. Throwing there would stop them.
		it(`${project.name}: gives a command that has no mode no Worker, and no error`, () => {
			expect(project.evaluate({ mode: undefined, isPreview: false })).toEqual({});
		});
	}
});

/**
 * A service binding names the Worker it talks to, and getting that wrong points
 * one environment's frontend at another's data.
 */
describe("no environment binds another environment's backend", () => {
	for (const project of WORKERS) {
		it(`${project.name}: every mode binds only its own environment's Workers`, () => {
			for (const { mode, environment, worker } of modesOf(project)) {
				for (const [name, binding] of bindingsOf(worker, "worker")) {
					expect(
						String(binding.worker).endsWith(`-${environment}`),
						`${project.configPath} mode "${mode}" binds ${name} to "${binding.worker}", which belongs to another environment`,
					).toBe(true);
				}
			}
		});
	}

	it("user-application: every mode binds DATA_SERVICE to that environment's data-service", () => {
		const [dataService, userApplication] = WORKERS;
		if (!dataService || !userApplication) throw new Error("expected both Workers");
		const backendByEnvironment = new Map(
			modesOf(dataService).map(({ environment, worker }) => [environment, worker.name]),
		);

		for (const { mode, environment, worker } of modesOf(userApplication)) {
			expect(
				worker.env?.DATA_SERVICE,
				`${userApplication.configPath} mode "${mode}" must bind DATA_SERVICE itself`,
			).toEqual({ type: "worker", worker: backendByEnvironment.get(environment) });
		}
	});
});

/**
 * `production` is also the mode a build or a deploy gets when none is passed,
 * and the config sees the same mode either way. Accepting it unasked would make
 * the shortest command the one that ships production.
 */
describe("a production build is asked for by name", () => {
	/** Runs the guard as `vite build <args>` would. */
	function build(mode: string, ...args: string[]): void {
		const { argv } = process;
		process.argv = ["node", "vite", "build", ...args];
		try {
			requireMode.config({}, { mode });
		} finally {
			process.argv = argv;
		}
	}

	it.each([
		["no mode", []],
		["an empty one, as from `--mode $UNSET`", ["--mode"]],
		["another flag where the mode belongs", ["--mode", "--force"]],
		["a mode that only starts with it", ["--mode", "production-eu"]],
	])("refuses %s", (_label, args) => {
		expect(() => build("production", ...args)).toThrow("--mode staging or --mode production");
	});

	it.each(["development", "staging", "production"])("accepts --mode %s", (mode) => {
		expect(() => build(mode, "--mode", mode)).not.toThrow();
		expect(() => build(mode, `--mode=${mode}`)).not.toThrow();
		expect(() => build(mode, "--mode", mode, "--manifest")).not.toThrow();
	});

	// The real commands: the guard is only worth something if each Vite config
	// uses it, and if `cf` does not start filling in a mode of its own.
	describe.each(WORKERS)("$name", ({ dir }) => {
		it.each([
			["vite", ["build"]],
			["cf", ["build"]],
			["cf", ["deploy", "--dry-run"]],
		])(
			"stops a bare `%s %s`",
			(command, args) => {
				const cwd = resolve(repoRoot, dir);
				const { status, stdout, stderr } = spawnSync(
					join(cwd, "node_modules/.bin", command),
					args,
					{
						cwd,
						encoding: "utf8",
						env: { ...process.env, CF_SEND_TELEMETRY: "false", CI: "1" },
						timeout: 60_000,
						killSignal: "SIGKILL",
					},
				);
				expect(stdout + stderr).toContain("Name the environment to build for");
				expect(status).toBeGreaterThan(0);
			},
			70_000,
		);
	});
});

/**
 * The guardrails above only hold if nothing can build or deploy without
 * choosing a mode. `requireMode` refuses a production build nobody named; this
 * keeps a script from relying on the default in the first place.
 */
describe("no script can build or deploy without choosing a mode", () => {
	const COMMAND = /\b(cf (?:deploy|build)|vite build)\b([^&|;]*)/g;

	for (const manifest of MANIFESTS) {
		it(`${manifest}: every build and deploy passes --mode`, () => {
			const { scripts = {} } = readManifest(manifest);

			for (const [name, script] of Object.entries(scripts)) {
				for (const [, command, args = ""] of script.matchAll(COMMAND)) {
					expect(
						/(^|\s)(--mode|-m)(=|\s)\S/.test(args),
						`${manifest} script "${name}" runs \`${command}\` with no --mode`,
					).toBe(true);
				}
			}
		});
	}
});

/**
 * In local dev, DATA_SERVICE reaches the data-service session through a dev
 * registry: a folder where each session advertises itself. Both apps run the
 * Vite plugin, which uses one default folder. A dev script that names its own
 * splits them, and the binding answers `Worker "…" not found`.
 */
describe("local dev sessions share one dev registry", () => {
	const REGISTRY_RE = /\bCLOUDFLARE_DEV_REGISTRY_PATH=(\S+)\s/;

	it("both dev scripts use the same registry folder", () => {
		const registries = WORKERS.map((project) => {
			const { scripts = {} } = readManifest(`${project.dir}/package.json`);
			const path = REGISTRY_RE.exec(scripts.dev ?? "")?.[1];
			return path ? resolve(repoRoot, project.dir, path) : "<default>";
		});

		expect(new Set(registries).size, `dev registries differ: ${registries.join(", ")}`).toBe(1);
	});
});

describe("data-service's dev server", () => {
	// Vite answers a CORS preflight itself unless told not to, and without the
	// Access-Control-Allow-Credentials header the browser's API client needs.
	it("leaves CORS to the Worker", () => {
		const source = readFileSync(resolve(repoRoot, "apps/data-service/vite.config.mts"), "utf8");

		expect(source).toMatch(/server:\s*\{[^}]*\bcors:\s*false/);
	});
});

/**
 * `pnpm run init-project` gives the root package and both configs the same name,
 * so these hold in a project made from the template as well.
 */
describe("the project's name", () => {
	const { name: projectName } = JSON.parse(
		readFileSync(resolve(repoRoot, "package.json"), "utf8"),
	) as { name: string };
	const SUFFIX = { "data-service": "ds", "user-application": "ua" } as const;
	const SERVICE = {
		"data-service": projectName,
		"user-application": `${projectName}-ua`,
	} as const;

	for (const project of WORKERS) {
		it(`${project.name}: names each Worker after the project and its environment`, () => {
			for (const { environment, worker } of modesOf(project)) {
				expect(worker.name).toBe(`${projectName}-${SUFFIX[project.name]}-${environment}`);
			}
		});

		it(`${project.name}: its health response reports the project's name`, () => {
			for (const { worker } of modesOf(project)) {
				expect(worker.env?.SERVICE_NAME).toMatchObject({
					type: "text",
					value: SERVICE[project.name],
				});
			}
		});
	}
});
