import { bindings, defineConfig } from "cf/config";
import { portlessWorker } from "../../scripts/portless.ts";

/** The name every Worker name is built from. `pnpm run init-project` sets it. */
const projectName = "saas-on-cf";

export { projectName };

/**
 * `--mode` selects the environment this Worker is built for, and Vite loads
 * `.env.<mode>` beside it. `development` is what `cf dev` passes when no mode
 * is given; it runs the dev environment. `production` is also the mode a
 * build or a deploy without `--mode` runs in. This file cannot tell the two
 * apart; `requireMode` in scripts/require-mode.ts can, and refuses the one
 * nobody typed. `scripts/cloudflare-config.test.ts` reads this map.
 */
export const ENVIRONMENT_BY_MODE = {
	development: "dev",
	staging: "staging",
	production: "production",
} as const;

type Mode = keyof typeof ENVIRONMENT_BY_MODE;
type Environment = (typeof ENVIRONMENT_BY_MODE)[Mode];

interface EnvironmentSettings {
	/** Custom domains, e.g. `["example.com"]`. `pnpm run init-project` fills them in. */
	domains: string[];
	rateLimitNamespaces: { serverFn: string; auth: string };
}

/** Each environment is its own Worker, with its own rate-limit namespaces. */
const ENVIRONMENTS: Record<Environment, EnvironmentSettings> = {
	dev: {
		domains: [],
		rateLimitNamespaces: { serverFn: "2001", auth: "2011" },
	},
	staging: {
		domains: [],
		rateLimitNamespaces: { serverFn: "2002", auth: "2012" },
	},
	production: {
		domains: [],
		rateLimitNamespaces: { serverFn: "2003", auth: "2013" },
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
	BETTER_AUTH_SECRET: bindings.secret(),
	BETTER_AUTH_BASE_URL: bindings.secret(),
	BETTER_AUTH_COOKIE_DOMAIN: bindings.secret(),
	DATA_SERVICE_API_TOKEN: bindings.secret(),
};

/** Secrets the Worker runs without: each still has its line in the file, and may be empty. */
export const OPTIONAL_SECRETS: readonly string[] = [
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
			name: portless.workerName(`${projectName}-ua-${environment}`),
			entrypoint: "./src/server.ts",
			compatibilityDate: "2026-11-17",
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
				// What `GET /api/health` reports as `service`.
				SERVICE_NAME: bindings.text<string>(`${projectName}-ua`),
				// Each environment binds its own backend, never another one's.
				// `scripts/cloudflare-config.test.ts` checks it.
				DATA_SERVICE: bindings.worker({
					worker: portless.workerName(`${projectName}-ds-${environment}`),
				}),
				// The thresholds mirror RATE_LIMIT_POLICY in @repo/data-ops/rate-limit, which is
				// where it is decided. `scripts/rate-limit-policy.test.ts` fails if the two
				// disagree.
				RATE_LIMITER_SERVER_FN: bindings.rateLimit({
					namespace: settings.rateLimitNamespaces.serverFn,
					simple: { limit: 100, period: 60 },
				}),
				RATE_LIMITER_AUTH: bindings.rateLimit({
					namespace: settings.rateLimitNamespaces.auth,
					simple: { limit: 10, period: 60 },
				}),
				...SECRETS,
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
