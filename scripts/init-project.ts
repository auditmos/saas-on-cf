#!/usr/bin/env tsx
/**
 * One-shot project bootstrap. Idempotent — safe to re-run.
 *
 * 1. Prompt for kebab-case project name, production domain, staging subdomain prefix.
 * 2. Set the name in root package.json and in every Worker's cloudflare.config.ts, where the
 *    `projectName` constant names the Workers and the health responses, and in portless.json,
 *    which names the local hosts (skip if already set).
 * 3. Warn if a cloudflare.config.ts lacks the staging or production mode.
 * 4. Fan out *.example templates into per-environment files (skip if exists).
 * 5. Set the custom domains for staging + production from the supplied domain, and the
 *    data-service URL the staging + production frontends are built with.
 * 6. Print a next-steps checklist.
 *
 * Flags: --name, --domain, --staging-prefix, --non-interactive, --help.
 * Override target root via INIT_PROJECT_ROOT env var (used by tests).
 *
 * Sub-package names (`@repo/data-ops`, etc.) are intentionally NOT renamed —
 * pnpm filter scripts depend on them.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { SECRET_MODES, secretsFile } from "./secret-files";

const ROOT = process.env.INIT_PROJECT_ROOT
	? path.resolve(process.env.INIT_PROJECT_ROOT)
	: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type RenameTarget = {
	file: string;
	mode: "package-name" | "project-name-constant" | "portless-names";
};
type EnvTemplate = { template: string; targets: string[] };
type RenameResult = "renamed" | "skipped" | "missing";
type FanoutResult = "copied" | "skipped" | "no-template";

const RENAME_TARGETS: RenameTarget[] = [
	{ file: "package.json", mode: "package-name" },
	{ file: "apps/data-service/cloudflare.config.ts", mode: "project-name-constant" },
	{ file: "apps/user-application/cloudflare.config.ts", mode: "project-name-constant" },
	{ file: "portless.json", mode: "portless-names" },
];

const ENV_TEMPLATES: EnvTemplate[] = [
	{
		template: "apps/user-application/.env.example",
		targets: [
			"apps/user-application/.env",
			"apps/user-application/.env.staging",
			"apps/user-application/.env.production",
		],
	},
	// One secrets file per mode and Worker, each from its own example: they are never merged.
	...["apps/data-service", "apps/user-application"].flatMap((app) =>
		SECRET_MODES.map((mode) => ({
			template: `${app}/${secretsFile(mode)}.example`,
			targets: [`${app}/${secretsFile(mode)}`],
		})),
	),
	{
		template: "packages/data-ops/.env.example",
		targets: [
			"packages/data-ops/.env.dev",
			"packages/data-ops/.env.staging",
			"packages/data-ops/.env.production",
		],
	},
];

const CONFIG_FILES = [
	"apps/data-service/cloudflare.config.ts",
	"apps/user-application/cloudflare.config.ts",
];
/** The entries of `ENVIRONMENT_BY_MODE` a deploy needs: `--mode staging` and `--mode production`. */
const REQUIRED_MODES = ['staging: "staging"', 'production: "production"'];

type WorkerKind = "data-service" | "user-application";

export interface RouteConfig {
	domain: string;
	stagingPrefix: string;
}

const DOMAIN_CONFIGS: { file: string; kind: WorkerKind }[] = [
	{ file: "apps/data-service/cloudflare.config.ts", kind: "data-service" },
	{ file: "apps/user-application/cloudflare.config.ts", kind: "user-application" },
];

function canonicalDomain(
	env: "staging" | "production",
	config: RouteConfig,
	kind: WorkerKind,
): string {
	const { domain, stagingPrefix } = config;
	if (kind === "data-service") {
		return env === "staging" ? `api-${stagingPrefix}.${domain}` : `api.${domain}`;
	}
	return env === "staging" ? `${stagingPrefix}.${domain}` : domain;
}

// Each entry of `ENVIRONMENTS` in a cloudflare.config.ts opens with its `domains`
// array, so the array is found without parsing TypeScript.
function rewriteEnvDomains(content: string, env: "staging" | "production", domain: string): string {
	const domainsRe = new RegExp(`(\\b${env}: \\{\\s*domains: )\\[[^\\]]*\\]`);
	return content.replace(domainsRe, `$1["${domain}"]`);
}

/** Vite's env file for each deployed environment: what `vite build --mode <env>` reads. */
const FRONTEND_ENV_FILES = {
	staging: "apps/user-application/.env.staging",
	production: "apps/user-application/.env.production",
} as const;

/**
 * Sets `VITE_DATA_SERVICE_URL`, the URL the browser's API client calls, in the
 * content of an env file. Like the configs' domains it follows the domain given,
 * so a second run with another domain replaces it.
 */
function applyDataServiceUrl(content: string, url: string): string {
	const line = `VITE_DATA_SERVICE_URL=${url}`;
	if (/^VITE_DATA_SERVICE_URL=.*$/m.test(content)) {
		return content.replace(/^VITE_DATA_SERVICE_URL=.*$/m, line);
	}
	return `${content}${content === "" || content.endsWith("\n") ? "" : "\n"}${line}\n`;
}

export function applyRouteConfig(content: string, config: RouteConfig, kind: WorkerKind): string {
	let result = content;
	for (const env of ["staging", "production"] as const) {
		result = rewriteEnvDomains(result, env, canonicalDomain(env, config, kind));
	}
	return result;
}

/**
 * What is left to do by hand. A run that was given a domain has set the API URL
 * itself, so it does not ask for it and names that domain as the one to share.
 */
function nextSteps(domain: string): string[] {
	return [
		...STEPS_BEFORE_API_URL,
		...(domain ? [] : API_URL_WITHOUT_A_DOMAIN),
		"The dashboard's API pages call data-service from the browser. Deployed, they also",
		"  need ALLOWED_ORIGINS (data-service) set to the frontend's URL and",
		...(domain
			? [`  BETTER_AUTH_COOKIE_DOMAIN (both apps) set to the domain both Workers share: ${domain}`]
			: [
					"  BETTER_AUTH_COOKIE_DOMAIN (both apps) set to the domain both Workers share:",
					"  example.com, or <account>.workers.dev without a custom domain.",
				]),
		...STEPS_AFTER_API_URL,
	];
}

const STEPS_BEFORE_API_URL = [
	"Fill DB credentials (DATABASE_HOST/USERNAME/PASSWORD) in:",
	"  - apps/data-service/.dev.vars{,.staging,.production}",
	"  - apps/user-application/.dev.vars{,.staging,.production}",
	"  - packages/data-ops/.env.{dev,staging,production}",
	"  Get from https://console.neon.tech",
	"Set BETTER_AUTH_SECRET and BETTER_AUTH_BASE_URL to the same values in both apps'",
	"  .dev.vars* files — data-service refuses to start without either.",
	"  Generate the secret with: openssl rand -base64 32",
	"  BETTER_AUTH_COOKIE_DOMAIN is optional; when set, the same in both apps.",
	"Set DATA_SERVICE_API_TOKEN (user-application) and API_TOKEN (data-service)",
	"  to the same value per env — the bearer for the service binding.",
	"`pnpm run dev:*` and every build name what a .dev.vars* file is missing.",
];

const API_URL_WITHOUT_A_DOMAIN = [
	"Without a domain, set VITE_DATA_SERVICE_URL in apps/user-application/.env.staging",
	"  and .env.production to that environment's data-service URL (its workers.dev",
	"  address). Left empty, the deployed frontend calls http://localhost:8788.",
];

const STEPS_AFTER_API_URL = [
	"A Worker's first deploy uploads its file:",
	"  pnpm run deploy:staging:data-service --secrets-file .dev.vars.staging",
	"(optional) Delete the example `client` domain when ready — see README Step 8.",
	"Run setup + migrations: pnpm run setup && pnpm run db:generate:dev && pnpm run db:migrate:dev",
	"Start dev (two terminals):",
	"  pnpm run dev:data-service       # API on :8788",
	"  pnpm run dev:user-application   # frontend on :3000",
	"Sign up, then approve the account (every sign-up starts unapproved):",
	"  update auth_user set approved = true where email = '<your email>';",
	"  See README: Approving an account.",
];

// ── helpers ──────────────────────────────────────────────────────────

function abs(...segments: string[]): string {
	return path.join(ROOT, ...segments);
}

async function prompt(question: string): Promise<string> {
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	return new Promise((resolve) => {
		rl.question(question, (answer) => {
			rl.close();
			resolve(answer.trim());
		});
	});
}

function readJson<T = unknown>(file: string): T {
	return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
}

function writeJson(file: string, value: unknown): void {
	fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`, "utf-8");
}

function renamePackageJson(file: string, name: string): "renamed" | "skipped" {
	const pkg = readJson<{ name?: string }>(file);
	if (pkg.name === name) return "skipped";
	pkg.name = name;
	writeJson(file, pkg);
	return "renamed";
}

/**
 * Sets the one constant every Worker name is built from. Replacing the old name wherever it
 * occurs would also hit a new name or a domain that contains it, again on every run.
 */
function renameConstant(file: string, name: string): RenameResult {
	const content = fs.readFileSync(file, "utf-8");
	const declaration = /^const projectName = ".*";$/m;
	if (!declaration.test(content)) return "missing";
	const replaced = content.replace(declaration, `const projectName = "${name}";`);
	if (replaced === content) return "skipped";
	fs.writeFileSync(file, replaced, "utf-8");
	return "renamed";
}

function applyRename(target: RenameTarget, name: string): RenameResult {
	const file = abs(target.file);
	if (!fs.existsSync(file)) return "missing";
	switch (target.mode) {
		case "package-name":
			return renamePackageJson(file, name);
		case "project-name-constant":
			return renameConstant(file, name);
		case "portless-names":
			return renamePortlessApps(file, name);
	}
}

/** Sets the hosts `pnpm dev:portless` serves the apps at: `<name>.localhost` and `api.<name>.localhost`. */
function renamePortlessApps(file: string, name: string): RenameResult {
	const config = readJson<{ apps?: Record<string, { name?: string }> }>(file);
	const frontend = config.apps?.["apps/user-application"];
	const api = config.apps?.["apps/data-service"];
	if (!frontend || !api) return "missing";
	if (frontend.name === name && api.name === `api.${name}`) return "skipped";
	frontend.name = name;
	api.name = `api.${name}`;
	writeJson(file, config);
	return "renamed";
}

function checkConfigModes(file: string, required: string[]): string[] {
	if (!fs.existsSync(file)) return [`${file}: file not found`];
	const content = fs.readFileSync(file, "utf-8");
	return required
		.filter((entry) => !content.includes(entry))
		.map((entry) => `${file}: ENVIRONMENT_BY_MODE lacks \`${entry}\``);
}

function fanoutEnv(template: string, target: string): FanoutResult {
	const templatePath = abs(template);
	const targetPath = abs(target);
	if (!fs.existsSync(templatePath)) return "no-template";
	if (fs.existsSync(targetPath)) return "skipped";
	fs.mkdirSync(path.dirname(targetPath), { recursive: true });
	fs.copyFileSync(templatePath, targetPath);
	return "copied";
}

function symbolFor(result: RenameResult | FanoutResult): string {
	if (result === "renamed" || result === "copied") return "✓";
	if (result === "skipped") return "·";
	return "✗";
}

// ── steps ────────────────────────────────────────────────────────────

function stepRename(name: string): void {
	console.log("[1/5] Rename project references");
	for (const target of RENAME_TARGETS) {
		const result = applyRename(target, name);
		console.log(`      ${symbolFor(result)} ${target.file} (${result})`);
	}
}

function stepVerifyConfig(): void {
	console.log("\n[2/5] Verify cloudflare.config.ts modes");
	const warnings = CONFIG_FILES.flatMap((file) => checkConfigModes(abs(file), REQUIRED_MODES));
	if (warnings.length === 0) {
		console.log("      ✓ every cloudflare.config.ts declares the staging and production modes");
		return;
	}
	for (const w of warnings) console.log(`      ⚠ ${w}`);
	console.log("      (warn-only — script does not modify the config's structure)");
}

function stepFanoutEnv(): void {
	console.log("\n[3/5] Create per-environment env files");
	for (const { template, targets } of ENV_TEMPLATES) {
		for (const target of targets) {
			const result = fanoutEnv(template, target);
			const detail = result === "copied" ? `from ${template}` : result;
			console.log(`      ${symbolFor(result)} ${target} (${detail})`);
		}
	}
}

function stepWireRoutes(config: RouteConfig): void {
	console.log("\n[4/5] Set custom domains");
	for (const { file, kind } of DOMAIN_CONFIGS) {
		const targetPath = abs(file);
		if (!fs.existsSync(targetPath)) {
			console.log(`      ✗ ${file} (missing)`);
			continue;
		}
		const content = fs.readFileSync(targetPath, "utf-8");
		const updated = applyRouteConfig(content, config, kind);
		if (updated === content) {
			console.log(`      · ${file} (skipped)`);
			continue;
		}
		fs.writeFileSync(targetPath, updated, "utf-8");
		console.log(`      ✓ ${file} (set ${kind} domains)`);
	}
	// The frontend's browser client calls data-service at its custom domain.
	for (const env of ["staging", "production"] as const) {
		const file = FRONTEND_ENV_FILES[env];
		const targetPath = abs(file);
		if (!fs.existsSync(targetPath)) {
			console.log(`      ✗ ${file} (missing)`);
			continue;
		}
		const content = fs.readFileSync(targetPath, "utf-8");
		const url = `https://${canonicalDomain(env, config, "data-service")}`;
		const updated = applyDataServiceUrl(content, url);
		if (updated === content) {
			console.log(`      · ${file} (skipped)`);
			continue;
		}
		fs.writeFileSync(targetPath, updated, "utf-8");
		console.log(`      ✓ ${file} (set VITE_DATA_SERVICE_URL)`);
	}
}

function stepNextSteps(name: string, domain: string): void {
	console.log("\n[5/5] Next steps:\n");
	for (const step of nextSteps(domain)) console.log(`  ${step}`);
	console.log(
		`\n✓ Project "${name}" initialized. Re-run anytime — already-applied steps are skipped.`,
	);
}

// ── CLI args ─────────────────────────────────────────────────────────

const USAGE = `Usage: pnpm run init-project [--name <name>] [--domain <domain>]
                             [--staging-prefix <prefix>] [--non-interactive]

Names the project, creates its env files from the examples and, given a domain,
sets the custom domains. Safe to run again: it asks for what a flag does not give.

  --name <name>              Project name, kebab-case (e.g. my-app)
  --domain <domain>          Production domain (e.g. example.com); omit for workers.dev
  --staging-prefix <prefix>  Staging subdomain prefix (default: staging)
  --non-interactive          Never prompt: no domain and the default prefix unless given
  -h, --help                 Print this help and change nothing
`;

interface CliArgs {
	help: boolean;
	name?: string;
	domain?: string;
	stagingPrefix?: string;
	nonInteractive: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
	const out: CliArgs = { help: false, nonInteractive: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		switch (arg) {
			case "--help":
			case "-h":
				out.help = true;
				break;
			case "--non-interactive":
				out.nonInteractive = true;
				break;
			case "--name":
				out.name = argv[++i];
				break;
			case "--domain":
				out.domain = argv[++i];
				break;
			case "--staging-prefix":
				out.stagingPrefix = argv[++i];
				break;
		}
	}
	return out;
}

// ── main ─────────────────────────────────────────────────────────────

const KEBAB_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

async function main(): Promise<void> {
	const args = parseCliArgs(process.argv.slice(2));
	if (args.help) {
		process.stdout.write(USAGE);
		return;
	}

	const name = args.name ?? (await prompt("Project name (kebab-case): "));
	if (!KEBAB_RE.test(name)) {
		console.error("✗ Invalid name. Must be kebab-case (e.g. my-app).");
		process.exit(1);
	}

	const domainAnswer =
		args.domain ??
		(args.nonInteractive
			? ""
			: await prompt("Production domain (e.g. example.com, blank to skip): "));
	const domain = domainAnswer.trim();

	const stagingPrefixAnswer =
		args.stagingPrefix ??
		(args.nonInteractive ? "staging" : await prompt("Staging subdomain prefix [staging]: "));
	const stagingPrefix = stagingPrefixAnswer.trim() || "staging";

	console.log(`\n→ Initializing project: ${name}\n`);
	stepRename(name);
	stepVerifyConfig();
	stepFanoutEnv();
	if (domain) {
		stepWireRoutes({ domain, stagingPrefix });
	} else {
		console.log("\n[4/5] Set custom domains — skipped (no domain provided)");
	}
	stepNextSteps(name, domain);
}

const isCliEntry = process.argv[1] === fileURLToPath(import.meta.url);
if (isCliEntry) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
