/**
 * Guardrail for where secrets live: one file per mode in each app, declared in
 * that app's `cloudflare.config.ts`, mirrored by an empty committed example,
 * never committed itself and never readable by a coding agent. The values of a
 * developer's own files are checked at `pnpm dev` and at every build, by
 * `localSecrets`; CI has no such file, so it checks the examples.
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPTIONAL_SECRETS as DATA_SERVICE_OPTIONAL } from "../apps/data-service/cloudflare.config";
import { OPTIONAL_SECRETS as USER_APPLICATION_OPTIONAL } from "../apps/user-application/cloudflare.config";
import {
	declaredSecrets,
	localSecrets,
	SECRET_MODES,
	type SecretsContract,
	secretsFile,
} from "./secret-files";
import { repoRoot, WORKERS, type WorkerProject } from "./worker-config";

const OPTIONAL: Record<WorkerProject["name"], readonly string[]> = {
	"data-service": DATA_SERVICE_OPTIONAL,
	"user-application": USER_APPLICATION_OPTIONAL,
};

const APPS = WORKERS.map((project) => ({
	name: project.name,
	dir: project.dir,
	modes: Object.keys(project.environmentByMode),
	contract: { config: project.evaluate, optional: OPTIONAL[project.name] } as SecretsContract,
}));

const read = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

const SECRET_FILES = SECRET_MODES.map(secretsFile);
/** What Vite builds into the browser bundle: user-application's only, and no secret. */
const VITE_ENV_FILES = [".env", ".env.staging", ".env.production"].map(
	(file) => `apps/user-application/${file}`,
);
/** Every file that may hold a credential, the names used before `.dev.vars.<mode>` included. */
const PRIVATE_FILES = [
	".env",
	...VITE_ENV_FILES,
	...APPS.flatMap(({ dir }) =>
		[...SECRET_FILES, ".staging.vars", ".production.vars"].map((file) => `${dir}/${file}`),
	),
];
const EXAMPLES = [
	"apps/user-application/.env.example",
	"packages/data-ops/.env.example",
	...APPS.flatMap(({ dir }) => SECRET_FILES.map((file) => `${dir}/${file}.example`)),
];

const GIT = { timeout: 20_000, killSignal: "SIGKILL" } as const;

const temporary: string[] = [];

function temporaryDir(): string {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "secret-files-"));
	temporary.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

describe("one secrets file per mode", () => {
	it("is named the way Vite and cf look for it", () => {
		expect(SECRET_FILES).toEqual([".dev.vars", ".dev.vars.staging", ".dev.vars.production"]);
	});

	for (const app of APPS) {
		it(`${app.name}: every mode with a secrets file is a mode of its config`, () => {
			expect(app.modes).toEqual(expect.arrayContaining([...SECRET_MODES]));
		});

		it.each(SECRET_MODES)(
			`${app.name}: has an example for %s listing exactly its declared secrets`,
			(mode) => {
				const example = parseEnv(read(`${app.dir}/${secretsFile(mode)}.example`));
				expect(Object.keys(example).sort()).toEqual(declaredSecrets(app.contract, mode).sort());
			},
		);

		it(`${app.name}: lets only a declared secret stay empty`, () => {
			for (const mode of SECRET_MODES) {
				expect(declaredSecrets(app.contract, mode)).toEqual(
					expect.arrayContaining([...app.contract.optional]),
				);
			}
		});

		// Two formats teach a fork author to fill in whichever they find first.
		it(`${app.name}: carries no other example file`, () => {
			const expected = [...SECRET_FILES, ...(app.name === "user-application" ? [".env"] : [])].map(
				(file) => `${file}.example`,
			);
			const found = readdirSync(join(repoRoot, app.dir)).filter((name) => /example/.test(name));
			expect(found.sort()).toEqual(expected.sort());
		});
	}

	// A placeholder passes every check for an empty value, and would be deployed.
	it.each(EXAMPLES)("%s carries no value", (file) => {
		expect(Object.values(parseEnv(read(file))).filter((value) => value !== "")).toEqual([]);
	});
});

describe("user-application's .env.example", () => {
	function sourceFiles(dir: string): string[] {
		return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) return sourceFiles(full);
			return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
		});
	}

	// A `VITE_` variable is built into the browser bundle, so it is never a secret
	// and never a Worker binding: it has its own file, which Vite reads per mode.
	it("lists exactly the variables the source reads from import.meta.env", () => {
		const readBySource = new Set(
			sourceFiles(join(repoRoot, "apps/user-application/src")).flatMap((file) => {
				// A comment may name a variable the code must not read.
				const code = readFileSync(file, "utf8")
					.split("\n")
					.filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
					.join("\n");
				return [...code.matchAll(/import\.meta\.env\.(VITE_[A-Z0-9_]+)/g)].map((match) => match[1]);
			}),
		);
		const example = parseEnv(read("apps/user-application/.env.example"));
		expect(Object.keys(example).sort()).toEqual([...readBySource].sort());
	});
});

describe("what git may commit", () => {
	const ignored = (file: string): boolean =>
		spawnSync("git", ["check-ignore", "--quiet", "--no-index", file], { cwd: repoRoot, ...GIT })
			.status === 0;

	it.each(PRIVATE_FILES)("never %s", (file) => {
		expect(ignored(file)).toBe(true);
	});

	it.each(EXAMPLES)("%s", (file) => {
		expect(ignored(file)).toBe(false);
	});
});

describe("what a coding agent may read", () => {
	// Claude Code reads its deny rules as gitignore patterns, so git can judge them.
	const denied = (file: string): boolean => {
		const { permissions } = JSON.parse(read(".claude/settings.json")) as {
			permissions: { deny: string[] };
		};
		const patterns = permissions.deny.flatMap((rule) => /^Read\((.+)\)$/.exec(rule)?.[1] ?? []);
		const dir = temporaryDir();
		execFileSync("git", ["init", "--quiet"], { cwd: dir, ...GIT });
		writeFileSync(join(dir, ".gitignore"), patterns.join("\n"));
		return spawnSync("git", ["check-ignore", "--quiet", file], { cwd: dir, ...GIT }).status === 0;
	};

	it.each(PRIVATE_FILES)("never %s", (file) => {
		expect(denied(file)).toBe(true);
	});

	it.each(EXAMPLES)("%s", (file) => {
		expect(denied(file)).toBe(false);
	});
});

describe.each(APPS)("$name: the warnings of a dev server and a build", ({ contract }) => {
	/** A value per declared secret, each recognisable, so a test can prove none is ever printed. */
	const complete = (mode: string): Record<string, string> =>
		Object.fromEntries(declaredSecrets(contract, mode).map((name) => [name, `uniq-${name}`]));

	/** What a run of `command` in `mode` warns about, given these secrets files. */
	function warnings(
		command: "serve" | "build",
		mode: string,
		files: Record<string, Record<string, string>>,
	): string[] {
		const envDir = temporaryDir();
		for (const [name, values] of Object.entries(files)) {
			const lines = Object.entries(values).map(([key, value]) => `${key}="${value}"`);
			writeFileSync(join(envDir, name), lines.join("\n"));
		}
		const seen: string[] = [];
		const config = { command, envDir, logger: { warn: (m: string) => seen.push(m) }, mode };
		const plugin = localSecrets(contract);
		// Vite starts one build per environment; the warnings come once.
		for (const _environment of ["client", "ssr"]) {
			plugin.buildStart.call({ environment: { config } });
		}
		return seen;
	}

	it("are none for complete files", () => {
		expect(warnings("serve", "development", { ".dev.vars": complete("development") })).toEqual([]);
		expect(warnings("build", "staging", { ".dev.vars.staging": complete("staging") })).toEqual([]);
		expect(
			warnings("build", "production", { ".dev.vars.production": complete("production") }),
		).toEqual([]);
	});

	it("name the file and the problem, and never a value", () => {
		const values = { ...complete("staging"), DATABASE_HOST: "", EXTRA: "uniq-extra" };
		expect(warnings("build", "staging", { ".dev.vars.staging": values })).toEqual([
			".dev.vars.staging: empty: DATABASE_HOST",
			".dev.vars.staging: not a secret in cloudflare.config.ts: EXTRA",
		]);
	});

	it.each(["", "   "])("name a secret left as %j", (value) => {
		const values = { ...complete("development"), DATABASE_HOST: value };
		expect(warnings("serve", "development", { ".dev.vars": values })).toEqual([
			".dev.vars: empty: DATABASE_HOST",
		]);
	});

	it("accept an optional secret left empty, but not left out", () => {
		const [optional] = contract.optional;
		if (!optional) throw new Error("every app declares an optional secret");
		const { [optional]: _, ...rest } = complete("production");

		expect(
			warnings("build", "production", { ".dev.vars.production": { ...rest, [optional]: "" } }),
		).toEqual([]);
		expect(warnings("build", "production", { ".dev.vars.production": rest })).toEqual([
			`.dev.vars.production: missing: ${optional}`,
		]);
	});

	it("name a declared secret the file leaves out", () => {
		const { DATABASE_PASSWORD: _, ...rest } = complete("production");
		expect(warnings("build", "production", { ".dev.vars.production": rest })).toEqual([
			".dev.vars.production: missing: DATABASE_PASSWORD",
		]);
	});

	// What a file made before the move still holds: the config sets the first, Vite reads the second.
	it.each(["CLOUDFLARE_ENV", "VITE_DATA_SERVICE_URL"])("name a leftover %s line", (name) => {
		const values = { ...complete("development"), [name]: "uniq-leftover" };
		expect(warnings("serve", "development", { ".dev.vars": values })).toEqual([
			`.dev.vars: not a secret in cloudflare.config.ts: ${name}`,
		]);
	});

	// Under portless the config sets both, and nobody edits `.dev.vars` to switch.
	describe("with the URLs portless gives", () => {
		const { name: project } = JSON.parse(read("package.json")) as { name: string };
		const front = `PORTLESS_URL_${project.toUpperCase().replace(/[-.]/g, "_")}`;

		it("leave out the two values it replaces, and still name every other problem", () => {
			const values = { ...complete("development"), DATABASE_HOST: "", EXTRA: "uniq-extra" };
			vi.stubEnv(front, `https://${project}.localhost`);

			expect(warnings("serve", "development", { ".dev.vars": values })).toEqual([
				".dev.vars: empty: DATABASE_HOST",
				".dev.vars: not a secret in cloudflare.config.ts: EXTRA",
			]);
		});

		it.each(["", undefined])("are as before when the URL is %j", (url) => {
			vi.stubEnv(front, url);
			const { BETTER_AUTH_BASE_URL: _, ...rest } = complete("development");

			expect(warnings("serve", "development", { ".dev.vars": rest })).toEqual([
				".dev.vars: missing: BETTER_AUTH_BASE_URL",
			]);
		});
	});

	it("are about the one file the mode picks", () => {
		const files = { ".dev.vars": { DATABASE_HOST: "" }, ".dev.vars.staging": complete("staging") };
		expect(warnings("serve", "staging", files)).toEqual([]);
	});

	it("leave .dev.vars out of a build for another environment", () => {
		expect(warnings("build", "staging", { ".dev.vars": { DATABASE_HOST: "" } })).toEqual([]);
	});

	it("are none without a file, as in CI", () => {
		expect(warnings("build", "production", {})).toEqual([]);
		expect(warnings("serve", "development", {})).toEqual([]);
	});
});
