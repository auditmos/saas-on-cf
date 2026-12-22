import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyRouteConfig } from "./init-project";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");
const DATA_SERVICE_CONFIG = "apps/data-service/cloudflare.config.ts";
const USER_APP_CONFIG = "apps/user-application/cloudflare.config.ts";

function readConfig(path: string, root = repoRoot): string {
	return readFileSync(join(root, path), "utf-8");
}

/** The `domains` array an environment's entry of `ENVIRONMENTS` holds in a config's source. */
function domainsOf(content: string, env: "dev" | "staging" | "production"): string[] {
	const match = new RegExp(`\\b${env}: \\{\\s*domains: (\\[[^\\]]*\\])`).exec(content);
	if (!match?.[1]) throw new Error(`no domains array for ${env}`);
	return JSON.parse(match[1]) as string[];
}

describe("applyRouteConfig", () => {
	describe("data-service kind", () => {
		it("sets the staging + production custom domains in the template", () => {
			const result = applyRouteConfig(
				readConfig(DATA_SERVICE_CONFIG),
				{ domain: "example.com", stagingPrefix: "staging" },
				"data-service",
			);

			expect(domainsOf(result, "staging")).toEqual(["api-staging.example.com"]);
			expect(domainsOf(result, "production")).toEqual(["api.example.com"]);
		});

		it("leaves the dev environment without a domain", () => {
			const original = readConfig(DATA_SERVICE_CONFIG);
			const result = applyRouteConfig(
				original,
				{ domain: "example.com", stagingPrefix: "staging" },
				"data-service",
			);

			expect(domainsOf(result, "dev")).toEqual(domainsOf(original, "dev"));
		});
	});

	describe("user-application kind", () => {
		it("sets the staging + production custom domains in the template", () => {
			const result = applyRouteConfig(
				readConfig(USER_APP_CONFIG),
				{ domain: "example.com", stagingPrefix: "staging" },
				"user-application",
			);

			expect(domainsOf(result, "staging")).toEqual(["staging.example.com"]);
			expect(domainsOf(result, "production")).toEqual(["example.com"]);
		});
	});

	describe("idempotency", () => {
		for (const [kind, path] of [
			["data-service", DATA_SERVICE_CONFIG],
			["user-application", USER_APP_CONFIG],
		] as const) {
			it(`${kind}: second run with same config produces identical output`, () => {
				const config = { domain: "example.com", stagingPrefix: "staging" };

				const firstRun = applyRouteConfig(readConfig(path), config, kind);
				const secondRun = applyRouteConfig(firstRun, config, kind);

				expect(secondRun).toBe(firstRun);
			});
		}
	});

	// A new project's first commit runs `lint:ci`, which fails on an unformatted file.
	describe("formatting", () => {
		it.each([
			["data-service", "apps/data-service/cloudflare.config.ts"],
			["user-application", "apps/user-application/cloudflare.config.ts"],
		] as const)("%s: the config is still formatted, whatever the domain's length", (kind, path) => {
			for (const domain of ["a.co", "a-rather-long-project-name.example.com"]) {
				const content = applyRouteConfig(
					readConfig(path),
					{ domain, stagingPrefix: "staging" },
					kind,
				);
				const formatted = execFileSync(
					resolve(repoRoot, "node_modules/.bin/biome"),
					["format", `--stdin-file-path=${path}`],
					{ cwd: repoRoot, input: content, encoding: "utf8" },
				);

				expect(content, domain).toBe(formatted);
			}
		});
	});

	describe("update", () => {
		it("re-running with a different domain overwrites the previous domains", () => {
			const first = applyRouteConfig(
				readConfig(DATA_SERVICE_CONFIG),
				{ domain: "first.com", stagingPrefix: "staging" },
				"data-service",
			);
			const second = applyRouteConfig(
				first,
				{ domain: "second.com", stagingPrefix: "dev" },
				"data-service",
			);

			expect(domainsOf(second, "staging")).toEqual(["api-dev.second.com"]);
			expect(domainsOf(second, "production")).toEqual(["api.second.com"]);
			expect(second).not.toContain("first.com");
		});
	});
});

describe("init-project CLI", () => {
	const tsxBin = resolve(repoRoot, "node_modules/.bin/tsx");
	const scriptPath = resolve(repoRoot, "scripts/init-project.ts");
	const cliArgs = [
		scriptPath,
		"--name",
		"my-app",
		"--domain",
		"example.com",
		"--staging-prefix",
		"staging",
		"--non-interactive",
	];

	function setupTempRoot(): string {
		const tmp = mkdtempSync(join(tmpdir(), "init-project-test-"));
		for (const config of [DATA_SERVICE_CONFIG, USER_APP_CONFIG]) {
			mkdirSync(dirname(join(tmp, config)), { recursive: true });
			copyFileSync(join(repoRoot, config), join(tmp, config));
		}
		writeFileSync(
			join(tmp, "package.json"),
			`${JSON.stringify({ name: "saas-on-cf" }, null, "\t")}\n`,
		);
		return tmp;
	}

	it("--non-interactive: sets the custom domains in both configs", () => {
		const tmp = setupTempRoot();

		execFileSync(tsxBin, cliArgs, {
			env: { ...process.env, INIT_PROJECT_ROOT: tmp },
			stdio: "pipe",
		});

		const ds = readConfig(DATA_SERVICE_CONFIG, tmp);
		const ua = readConfig(USER_APP_CONFIG, tmp);

		expect(domainsOf(ds, "staging")).toEqual(["api-staging.example.com"]);
		expect(domainsOf(ds, "production")).toEqual(["api.example.com"]);
		expect(domainsOf(ua, "staging")).toEqual(["staging.example.com"]);
		expect(domainsOf(ua, "production")).toEqual(["example.com"]);
	});

	/** The project name a config's source holds: the constant its Worker names are built from. */
	function projectNameOf(content: string): string | undefined {
		return /^const projectName = "(.*)";$/m.exec(content)?.[1];
	}

	it("--name: renames both Workers, and the backend user-application binds", () => {
		const tmp = setupTempRoot();

		execFileSync(tsxBin, cliArgs, {
			env: { ...process.env, INIT_PROJECT_ROOT: tmp },
			stdio: "pipe",
		});

		const ds = readConfig(DATA_SERVICE_CONFIG, tmp);
		const ua = readConfig(USER_APP_CONFIG, tmp);

		expect(projectNameOf(ds)).toBe("my-app");
		expect(projectNameOf(ua)).toBe("my-app");
		expect(ds + ua).not.toContain("saas-on-cf");
		expect(JSON.parse(readFileSync(join(tmp, "package.json"), "utf-8"))).toEqual({
			name: "my-app",
		});
	});

	it("re-running on an already-initialized project leaves files unchanged", () => {
		const tmp = setupTempRoot();
		const env = { ...process.env, INIT_PROJECT_ROOT: tmp };

		execFileSync(tsxBin, cliArgs, { env, stdio: "pipe" });
		const afterFirst = readConfig(DATA_SERVICE_CONFIG, tmp);

		execFileSync(tsxBin, cliArgs, { env, stdio: "pipe" });
		const afterSecond = readConfig(DATA_SERVICE_CONFIG, tmp);

		expect(afterSecond).toBe(afterFirst);
	});

	it("a name that contains the template's own survives a second run", () => {
		const tmp = setupTempRoot();
		const args = [scriptPath, "--name", "saas-on-cf-demo", "--non-interactive"];
		const env = { ...process.env, INIT_PROJECT_ROOT: tmp };

		execFileSync(tsxBin, args, { env, stdio: "pipe" });
		execFileSync(tsxBin, args, { env, stdio: "pipe" });

		expect(projectNameOf(readConfig(DATA_SERVICE_CONFIG, tmp))).toBe("saas-on-cf-demo");
		expect(projectNameOf(readConfig(USER_APP_CONFIG, tmp))).toBe("saas-on-cf-demo");
	});

	it("renames a project that was renamed before", () => {
		const tmp = setupTempRoot();
		const env = { ...process.env, INIT_PROJECT_ROOT: tmp };
		const rename = (name: string) =>
			execFileSync(tsxBin, [scriptPath, "--name", name, "--non-interactive"], {
				env,
				stdio: "pipe",
			});

		rename("my-app");
		rename("other-app");

		const ds = readConfig(DATA_SERVICE_CONFIG, tmp);
		const ua = readConfig(USER_APP_CONFIG, tmp);
		expect(projectNameOf(ds)).toBe("other-app");
		expect(projectNameOf(ua)).toBe("other-app");
		expect(ds + ua).not.toContain("my-app");
		expect(JSON.parse(readFileSync(join(tmp, "package.json"), "utf-8"))).toEqual({
			name: "other-app",
		});
	});

	it("names both portless hosts, replaces them on a second run and keeps the file formatted", () => {
		const tmp = setupTempRoot();
		const file = "portless.json";
		copyFileSync(join(repoRoot, file), join(tmp, file));

		for (const name of ["acme", "other-app"]) {
			execFileSync(tsxBin, [scriptPath, "--name", name, "--non-interactive"], {
				env: { ...process.env, INIT_PROJECT_ROOT: tmp },
				stdio: "pipe",
			});

			const content = readConfig(file, tmp);
			expect(JSON.parse(content)).toEqual({
				apps: {
					"apps/user-application": { name },
					"apps/data-service": { name: `api.${name}` },
				},
			});
			const formatted = execFileSync(
				resolve(repoRoot, "node_modules/.bin/biome"),
				["format", `--stdin-file-path=${file}`],
				{ cwd: repoRoot, input: content, encoding: "utf8" },
			);
			expect(content).toBe(formatted);
		}
	});

	it.each(["--help", "-h"])("%s prints the usage, asks nothing and changes nothing", (flag) => {
		const tmp = setupTempRoot();
		const before = readConfig(DATA_SERVICE_CONFIG, tmp);

		// No stdin: a prompt would never be answered, and the timeout would fail the test.
		const stdout = execFileSync(tsxBin, [scriptPath, flag], {
			env: { ...process.env, INIT_PROJECT_ROOT: tmp },
			stdio: ["ignore", "pipe", "pipe"],
			encoding: "utf-8",
			timeout: 60_000,
			killSignal: "SIGKILL",
		});

		expect(stdout).toContain("Usage: pnpm run init-project");
		for (const option of ["--name", "--domain", "--staging-prefix", "--non-interactive"]) {
			expect(stdout).toContain(option);
		}
		expect(stdout).not.toContain("Project name (kebab-case)");
		expect(readConfig(DATA_SERVICE_CONFIG, tmp)).toBe(before);
		expect(readdirSync(join(tmp, "apps/data-service"))).toEqual(["cloudflare.config.ts"]);
	});
});

/**
 * A fork starts with examples only. Each one is copied to every file it stands
 * for, under the name the tool that reads it looks for.
 */
describe("init-project env files", () => {
	const tsxBin = resolve(repoRoot, "node_modules/.bin/tsx");
	const scriptPath = resolve(repoRoot, "scripts/init-project.ts");
	const APPS = ["apps/data-service", "apps/user-application"];
	const FRONTEND = "apps/user-application";

	/** Every example, and the files `init-project` makes of it. */
	const FILES_BY_EXAMPLE: Record<string, string[]> = {
		...Object.fromEntries(
			APPS.flatMap((app) =>
				[".dev.vars", ".dev.vars.staging", ".dev.vars.production"].map((name) => [
					`${app}/${name}.example`,
					[`${app}/${name}`],
				]),
			),
		),
		[`${FRONTEND}/.env.example`]: [".env", ".env.staging", ".env.production"].map(
			(name) => `${FRONTEND}/${name}`,
		),
		"packages/data-ops/.env.example": [".env.dev", ".env.staging", ".env.production"].map(
			(name) => `packages/data-ops/${name}`,
		),
	};
	const EXAMPLES = Object.keys(FILES_BY_EXAMPLE);

	const read = (root: string, file: string): string => readFileSync(join(root, file), "utf-8");

	/** A fresh checkout: the configs and the examples, and no env file yet. */
	function freshCheckout(): string {
		const tmp = mkdtempSync(join(tmpdir(), "init-project-env-"));
		for (const file of [DATA_SERVICE_CONFIG, USER_APP_CONFIG, ...EXAMPLES]) {
			mkdirSync(dirname(join(tmp, file)), { recursive: true });
			copyFileSync(join(repoRoot, file), join(tmp, file));
		}
		writeFileSync(join(tmp, "package.json"), `${JSON.stringify({ name: "saas-on-cf" })}\n`);
		return tmp;
	}

	/** Runs the script and returns what it printed. */
	function init(root: string, ...args: string[]): string {
		return execFileSync(tsxBin, [scriptPath, "--name", "my-app", "--non-interactive", ...args], {
			env: { ...process.env, INIT_PROJECT_ROOT: root },
			stdio: "pipe",
			encoding: "utf-8",
			timeout: 60_000,
			killSignal: "SIGKILL",
		});
	}

	it("knows every example the repo commits", () => {
		const committed = [...APPS, "packages/data-ops", "."].flatMap((dir) =>
			readdirSync(join(repoRoot, dir))
				.filter((name) => name.endsWith(".example"))
				.map((name) => join(dir, name)),
		);
		expect(committed.sort()).toEqual([...EXAMPLES].sort());
	});

	it("copies each example to every file it stands for", () => {
		const tmp = freshCheckout();
		init(tmp);

		for (const [example, files] of Object.entries(FILES_BY_EXAMPLE)) {
			for (const file of files) {
				expect(read(tmp, file), `${file} is a copy of ${example}`).toBe(read(tmp, example));
			}
		}
	});

	it("with a domain, builds the staging and production frontends against that domain's API", () => {
		const tmp = freshCheckout();
		init(tmp, "--domain", "example.com", "--staging-prefix", "preview");

		const example = read(tmp, `${FRONTEND}/.env.example`);
		const withUrl = (url: string): string =>
			example.replace("VITE_DATA_SERVICE_URL=", `VITE_DATA_SERVICE_URL=${url}`);
		expect(read(tmp, `${FRONTEND}/.env.staging`)).toBe(withUrl("https://api-preview.example.com"));
		expect(read(tmp, `${FRONTEND}/.env.production`)).toBe(withUrl("https://api.example.com"));
		// Local dev keeps the fallback, the local data-service.
		expect(read(tmp, `${FRONTEND}/.env`)).toBe(example);
		// The URL is the custom domain the same run gave the data-service Worker.
		expect(domainsOf(readConfig(DATA_SERVICE_CONFIG, tmp), "staging")).toEqual([
			"api-preview.example.com",
		]);
	});

	it("with a domain, the next steps do not ask for the API URL the run has just set", () => {
		const printed = init(freshCheckout(), "--domain", "example.com");

		expect(printed).toContain("(set VITE_DATA_SERVICE_URL)");
		expect(printed).not.toContain("Without a domain");
		expect(printed).not.toContain("workers.dev");
		// The cookie domain to set is the one given, not a placeholder.
		expect(printed).toContain("the domain both Workers share: example.com");
	});

	it("without a domain, the next steps ask for the API URL", () => {
		const printed = init(freshCheckout());

		expect(printed).toContain("Without a domain, set VITE_DATA_SERVICE_URL");
		expect(printed).toContain("<account>.workers.dev");
	});

	it("a second run with another domain moves the API URL with it", () => {
		const tmp = freshCheckout();
		init(tmp, "--domain", "first.com");
		init(tmp, "--domain", "second.com");

		expect(read(tmp, `${FRONTEND}/.env.production`)).toContain(
			"\nVITE_DATA_SERVICE_URL=https://api.second.com\n",
		);
		expect(read(tmp, `${FRONTEND}/.env.production`)).not.toContain("first.com");
	});

	it("never replaces a file someone filled in", () => {
		const tmp = freshCheckout();
		const filled = 'DATABASE_HOST="db.example"\n';
		const files = EXAMPLES.flatMap((example) => FILES_BY_EXAMPLE[example] ?? []);
		for (const file of files) writeFileSync(join(tmp, file), filled);

		init(tmp);

		for (const file of files) expect(read(tmp, file), file).toBe(filled);
	});

	it("adds the API URL to a frontend env file that lacks the line, keeping the rest", () => {
		const tmp = freshCheckout();
		writeFileSync(join(tmp, `${FRONTEND}/.env.staging`), "VITE_OTHER=kept");

		init(tmp, "--domain", "example.com");

		expect(read(tmp, `${FRONTEND}/.env.staging`)).toBe(
			"VITE_OTHER=kept\nVITE_DATA_SERVICE_URL=https://api-staging.example.com\n",
		);
	});
});
