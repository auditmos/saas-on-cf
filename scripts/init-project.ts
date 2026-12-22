#!/usr/bin/env tsx
/**
 * One-shot project bootstrap. Idempotent — safe to re-run.
 *
 * 1. Prompt for kebab-case project name, production domain, staging subdomain prefix.
 * 2. Rename root package.json + every Worker cloudflare.config.ts (skip if already renamed).
 * 3. Warn if a cloudflare.config.ts lacks the staging or production mode.
 * 4. Fan out *.example templates into per-environment files (skip if exists).
 * 5. Set the custom domains for staging + production from the supplied domain, and the
 *    data-service URL the staging + production frontends are built with.
 * 6. Print a next-steps checklist.
 *
 * Non-interactive flags: --name, --domain, --staging-prefix, --non-interactive.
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
const ORIGINAL_PKG_NAME = "saas-on-cf";

type RenameTarget =
	| { file: string; mode: "package-name" }
	| { file: string; mode: "all-occurrences"; needle: string };
type EnvTemplate = { template: string; targets: string[] };
type RenameResult = "renamed" | "skipped" | "missing";
type FanoutResult = "copied" | "skipped" | "no-template";

const RENAME_TARGETS: RenameTarget[] = [
	{ file: "package.json", mode: "package-name" },
	{
		file: "apps/data-service/cloudflare.config.ts",
		mode: "all-occurrences",
		needle: ORIGINAL_PKG_NAME,
	},
	{
		file: "apps/user-application/cloudflare.config.ts",
		mode: "all-occurrences",
		needle: ORIGINAL_PKG_NAME,
	},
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

const NEXT_STEPS = [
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
	"Without a domain, set VITE_DATA_SERVICE_URL in apps/user-application/.env.staging",
	"  and .env.production to that environment's data-service URL (its workers.dev",
	"  address). Left empty, the deployed frontend calls http://localhost:8788.",
	"A Worker's first deploy uploads its file:",
	"  pnpm run deploy:staging:data-service --secrets-file .dev.vars.staging",
	"(optional) Delete the example `client` domain when ready — see README Step 7.",
	"Run setup + migrations: pnpm run setup && pnpm run db:generate:dev && pnpm run db:migrate:dev",
	"Start dev (two terminals):",
	"  pnpm run dev:data-service       # API on :8788",
	"  pnpm run dev:user-application   # frontend on :3000",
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

function renameAllOccurrences(file: string, name: string, needle: string): "renamed" | "skipped" {
	const content = fs.readFileSync(file, "utf-8");
	const replaced = content.replaceAll(needle, name);
	if (replaced === content) return "skipped";
	fs.writeFileSync(file, replaced, "utf-8");
	return "renamed";
}

function applyRename(target: RenameTarget, name: string): RenameResult {
	const file = abs(target.file);
	if (!fs.existsSync(file)) return "missing";
	if (target.mode === "package-name") return renamePackageJson(file, name);
	return renameAllOccurrences(file, name, target.needle);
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

function stepNextSteps(name: string): void {
	console.log("\n[5/5] Next steps:\n");
	for (const step of NEXT_STEPS) console.log(`  ${step}`);
	console.log(
		`\n✓ Project "${name}" initialized. Re-run anytime — already-applied steps are skipped.`,
	);
}

// ── CLI args ─────────────────────────────────────────────────────────

interface CliArgs {
	name?: string;
	domain?: string;
	stagingPrefix?: string;
	nonInteractive: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
	const out: CliArgs = { nonInteractive: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		switch (arg) {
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
	stepNextSteps(name);
}

const isCliEntry = process.argv[1] === fileURLToPath(import.meta.url);
if (isCliEntry) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
