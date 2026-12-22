/**
 * Both Workers' `cloudflare.config.ts`, evaluated the way `cf` evaluates them:
 * the default export is called with a mode and returns that mode's Worker.
 * The guardrails in this folder read the result, not the file's text.
 */
import { dirname, resolve } from "node:path";
import dataServiceConfig, {
	ENVIRONMENT_BY_MODE as DATA_SERVICE_MODES,
} from "../apps/data-service/cloudflare.config";
import userApplicationConfig, {
	ENVIRONMENT_BY_MODE as USER_APPLICATION_MODES,
} from "../apps/user-application/cloudflare.config";

export const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");

/** A binding's type, and the options of any type these guardrails read. */
export interface Binding {
	type: string;
	/** `worker`: the Worker it reaches. */
	worker?: unknown;
	/** `rate-limit`: its limit and period, and the counter it counts in. */
	simple?: unknown;
	namespace?: unknown;
}

/** The fields of a Worker's configuration these guardrails read. */
export interface WorkerSettings {
	name: string;
	entrypoint?: string;
	compatibilityDate: string;
	observability?: {
		enabled?: unknown;
		logs?: { headSamplingRate?: unknown };
		traces?: { enabled?: unknown; headSamplingRate?: unknown };
	};
	env?: Record<string, Binding>;
	exports?: Record<string, { type: string }>;
	triggers?: { type: string }[];
	unsafe?: unknown;
}

export interface WorkerProject {
	name: "data-service" | "user-application";
	/** Relative to the repo root. */
	dir: string;
	configPath: string;
	/** Every mode the config accepts, and the environment it builds. */
	environmentByMode: Record<string, string>;
	evaluate: (context: { mode: string | undefined; isPreview: boolean }) => {
		worker?: WorkerSettings;
	};
}

export const WORKERS: WorkerProject[] = [
	{
		name: "data-service",
		dir: "apps/data-service",
		configPath: "apps/data-service/cloudflare.config.ts",
		environmentByMode: DATA_SERVICE_MODES,
		evaluate: dataServiceConfig,
	},
	{
		name: "user-application",
		dir: "apps/user-application",
		configPath: "apps/user-application/cloudflare.config.ts",
		environmentByMode: USER_APPLICATION_MODES,
		evaluate: userApplicationConfig,
	},
];

export interface EvaluatedMode {
	mode: string;
	environment: string;
	worker: WorkerSettings;
}

/** The Worker each of a project's modes builds. */
export function modesOf(project: WorkerProject): EvaluatedMode[] {
	return Object.entries(project.environmentByMode).map(([mode, environment]) => {
		const { worker } = project.evaluate({ mode, isPreview: false });
		if (!worker) throw new Error(`${project.configPath} returns no Worker for mode "${mode}"`);
		return { mode, environment, worker };
	});
}

/** A Worker's bindings of one type (`text`, `secret`, `worker`, `rate-limit`, …), by name. */
export function bindingsOf(worker: WorkerSettings, type: string): [string, Binding][] {
	return Object.entries(worker.env ?? {}).filter(([, binding]) => binding.type === type);
}

/** The names a project gives its bindings of one type, across all of its modes. */
export function bindingNames(project: WorkerProject, type: string): Set<string> {
	return new Set(
		modesOf(project).flatMap(({ worker }) => bindingsOf(worker, type).map(([name]) => name)),
	);
}

/** The env vars a Worker reads: the values its config sets and the secrets it declares. */
export function declaredEnvVars(project: WorkerProject): Set<string> {
	return new Set([...bindingNames(project, "text"), ...bindingNames(project, "secret")]);
}
