import { bindings, defineConfig } from "cf/config";
import { portlessWorker } from "../../scripts/portless.ts";

/** The name every Worker name is built from. `pnpm run init-project` sets it. */
const projectName = "saas-on-cf";

/**
 * `--mode` selects the environment this Worker is built for. `development` is
 * what `cf dev` passes when no mode is given and `test` what Vitest passes;
 * both run the dev environment. `production` is also the mode a build or a
 * deploy without `--mode` runs in. This file cannot tell the two apart;
 * `requireMode` in scripts/require-mode.ts can, and refuses the one nobody
 * typed. `scripts/cloudflare-config.test.ts` reads this map.
 */
export const ENVIRONMENT_BY_MODE = {
	development: "dev",
	test: "dev",
	staging: "staging",
	production: "production",
} as const;

type Mode = keyof typeof ENVIRONMENT_BY_MODE;
type Environment = (typeof ENVIRONMENT_BY_MODE)[Mode];

interface EnvironmentSettings {
	/** Custom domains, e.g. `["api.example.com"]`. `pnpm run init-project` fills them in. */
	domains: string[];
	rateLimitNamespaces: { mutations: string; reads: string };
}

/** Each environment is its own Worker, with its own rate-limit namespaces. */
const ENVIRONMENTS: Record<Environment, EnvironmentSettings> = {
	dev: {
		domains: [],
		rateLimitNamespaces: { mutations: "1001", reads: "1011" },
		// cacheKvId: "eed883194c594bf8ac25811ec3d37751",
	},
	staging: {
		domains: [],
		rateLimitNamespaces: { mutations: "1002", reads: "1012" },
		// cacheKvId: "eb683052a4dd40b3a87d212c23b36c0c",
	},
	production: {
		domains: [],
		rateLimitNamespaces: { mutations: "1003", reads: "1013" },
		// cacheKvId: "7688a332f25e416795f71a004b557f65",
	},
};

function isMode(mode: string): mode is Mode {
	return Object.hasOwn(ENVIRONMENT_BY_MODE, mode);
}

/**
 * Source of truth for the Worker's secret names. Drives the generated `Env`,
 * and makes `cf deploy` fail with a named list when one was never set on the
 * Worker. Each `.dev.vars*.example` lists the same names, and
 * `scripts/log-redaction.test.ts` classifies each one. `pnpm dev` and every
 * build check the filled-in file (`scripts/secret-files.ts`).
 */
const SECRETS = {
	DATABASE_HOST: bindings.secret(),
	DATABASE_USERNAME: bindings.secret(),
	DATABASE_PASSWORD: bindings.secret(),
	API_TOKEN: bindings.secret(),
	ALLOWED_ORIGINS: bindings.secret(),
	BETTER_AUTH_SECRET: bindings.secret(),
	BETTER_AUTH_BASE_URL: bindings.secret(),
	BETTER_AUTH_COOKIE_DOMAIN: bindings.secret(),
};

/** Secrets the Worker runs without: each still has its line in the file, and may be empty. */
export const OPTIONAL_SECRETS: readonly string[] = [
	"ALLOWED_ORIGINS",
	"BETTER_AUTH_COOKIE_DOMAIN",
] satisfies (keyof typeof SECRETS)[];

export default defineConfig(({ mode }) => {
	// A command that only calls the Cloudflare API (`cf workers secrets update`)
	// loads this file without a mode and needs no Worker from it. `never` keeps
	// this branch out of the `Env` that `cf workers types` infers from the return type.
	if (mode === undefined) return {} as never;
	if (!isMode(mode)) {
		throw new Error(
			`Unknown mode "${mode}": pass --mode ${Object.keys(ENVIRONMENT_BY_MODE).join(", ")}.`,
		);
	}
	const environment = ENVIRONMENT_BY_MODE[mode];
	const settings = ENVIRONMENTS[environment];
	const portless = portlessWorker(projectName, mode);

	return {
		worker: {
			name: portless.workerName(`${projectName}-ds-${environment}`),
			entrypoint: "./src/index.ts",
			compatibilityDate: "2026-11-19",
			compatibilityFlags: ["nodejs_compat"],
			// Each Worker gets its own hostname; a custom domain creates its DNS record and certificate.
			domains: settings.domains.length > 0 ? settings.domains : undefined,
			observability: {
				enabled: true,
				logs: { headSamplingRate: 1 },
				traces: { enabled: true, headSamplingRate: 0.01 },
			},
			env: {
				CLOUDFLARE_ENV: bindings.text(environment),
				// What `GET /health/ready` reports as `service`.
				SERVICE_NAME: bindings.text<string>(projectName),
				// Thresholds mirror RATE_LIMIT_POLICY in @repo/data-ops/rate-limit, which is
				// where they are decided. `scripts/rate-limit-policy.test.ts` fails if the two
				// disagree.
				RATE_LIMITER_MUTATIONS: bindings.rateLimit({
					namespace: settings.rateLimitNamespaces.mutations,
					simple: { limit: 10, period: 60 },
				}),
				RATE_LIMITER_READS: bindings.rateLimit({
					namespace: settings.rateLimitNamespaces.reads,
					simple: { limit: 60, period: 60 },
				}),
				// CACHE: bindings.kv({ id: settings.cacheKvId, dev: { remote: true } }),
				// Vitest gets none, so a test never reads a real `.dev.vars` value;
				// `vitest.config.mts` passes the two the entry needs. The cast keeps every
				// secret a `string` on `Env`.
				...(mode === "test" ? ({} as typeof SECRETS) : SECRETS),
				// Text, because `cf dev` reads a secret from `.dev.vars` alone when that file
				// exists. The cast keeps `Env` the same with portless and without it.
				...((portless.auth && {
					BETTER_AUTH_BASE_URL: bindings.text(portless.auth.baseUrl),
					BETTER_AUTH_COOKIE_DOMAIN: bindings.text(portless.auth.cookieDomain),
				}) as unknown as Pick<
					typeof SECRETS,
					"BETTER_AUTH_BASE_URL" | "BETTER_AUTH_COOKIE_DOMAIN"
				>),
			},
		},
	};
});
