/**
 * The file that holds each mode's secrets on a developer's machine, and the
 * check that it is complete. Each app's Vite config runs the check for its own
 * Worker. It reports names, never a value.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** The modes that have a secrets file: `cf dev` runs as `development`, a deploy as `staging` or `production`. */
export const SECRET_MODES = ["development", "staging", "production"] as const;

/**
 * Named the way Vite and `cf` look for it, so the local Worker of a mode reads
 * the same file its first deploy uploads. Never committed; the example it is
 * copied from is, as `<file>.example`.
 */
export function secretsFile(mode: (typeof SECRET_MODES)[number]): string {
	return mode === "development" ? ".dev.vars" : `.dev.vars.${mode}`;
}

/** What the check reads of a Worker's `cloudflare.config.ts`. */
export interface SecretsContract {
	/** The file's default export. */
	config: (context: { mode: string | undefined; isPreview: boolean }) => {
		worker?: { env?: Record<string, { type: string }> };
	};
	/** Its `OPTIONAL_SECRETS`: declared and listed in the file, but allowed to be empty. */
	optional: readonly string[];
}

/** The names the Worker `mode` selects declares with `bindings.secret()`. */
export function declaredSecrets(contract: SecretsContract, mode: string): string[] {
	const env = contract.config({ mode, isPreview: false }).worker?.env ?? {};
	return Object.entries(env).flatMap(([name, { type }]) => (type === "secret" ? name : []));
}

/** The secrets `cloudflare.config.ts` declares as text while portless gives the app its URL. */
const PORTLESS_VALUES = ["BETTER_AUTH_BASE_URL", "BETTER_AUTH_COOKIE_DOMAIN"];

/** What is wrong with the secrets in the file at `path`, for the Worker `mode` selects. */
export function secretProblems(path: string, mode: string, contract: SecretsContract): string[] {
	const values = parseEnv(readFileSync(path, "utf8"));
	const secrets = declaredSecrets(contract, mode);
	const env = contract.config({ mode, isPreview: false }).worker?.env ?? {};
	// Unused in this run, and there for the next one without portless.
	const replaced = PORTLESS_VALUES.filter((name) => env[name]?.type === "text");
	const problems = {
		// `cf deploy --secrets-file` stops on one, and so does a deploy to a Worker that never had it.
		missing: secrets.filter((name) => values[name] === undefined),
		empty: secrets.filter(
			(name) => values[name]?.trim() === "" && !contract.optional.includes(name),
		),
		// Uploaded with the rest, it would become one more secret, or override the value the config gives it.
		"not a secret in cloudflare.config.ts": Object.keys(values).filter(
			(name) => !secrets.includes(name) && !replaced.includes(name),
		),
	};
	return Object.entries(problems).flatMap(([problem, names]) =>
		names.length > 0 ? `${problem}: ${names.join(", ")}` : [],
	);
}

/** The part of Vite's build environment that {@link localSecrets} reads. */
interface ViteEnvironment {
	config: {
		command: "serve" | "build";
		envDir: string | false;
		logger: { warn: (message: string) => void };
		mode: string;
	};
}

/**
 * A Vite plugin that names what is wrong with the secrets file of this run, in
 * every `cf dev` and every build. Only a warning: a checkout without a database
 * still starts and builds, and CI has no such file.
 */
export function localSecrets(contract: SecretsContract) {
	// Every Vite environment starts its own build; one of them is enough to warn once.
	let checked = false;
	return {
		name: "local-secrets",
		buildStart(this: { environment: ViteEnvironment }): void {
			if (checked) return;
			checked = true;
			const { command, envDir, logger, mode } = this.environment.config;
			if (envDir === false) return;
			// The mode's own file replaces `.dev.vars`, which is also what a dev server
			// falls back to. A build for another environment never uploads that one.
			const candidates = [
				`.dev.vars.${mode}`,
				...(command === "serve" || mode === "development" ? [".dev.vars"] : []),
			];
			const file = candidates.find((name) => existsSync(join(envDir, name)));
			if (!file) return;
			for (const problem of secretProblems(join(envDir, file), mode, contract)) {
				logger.warn(`${file}: ${problem}`);
			}
		},
	};
}
