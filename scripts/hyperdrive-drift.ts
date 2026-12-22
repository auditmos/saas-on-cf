const NON_NEON_ADAPTERS = ["drizzle-orm/postgres-js", "drizzle-orm/node-postgres"] as const;

type NonNeonAdapter = (typeof NON_NEON_ADAPTERS)[number];

export interface DriftReport {
	adapter: "neon" | "non-neon";
	adapterImport: string;
	missingHyperdrive: string[];
}

export interface DriftInput {
	setupSource: string;
	/** Each Worker's bindings, one map per mode of its `cloudflare.config.ts`. */
	workers: Array<{ name: string; modes: Bindings[] }>;
}

function detectAdapter(setupSource: string): { kind: "neon" | "non-neon"; importPath: string } {
	for (const adapter of NON_NEON_ADAPTERS) {
		if (setupSource.includes(`"${adapter}"`) || setupSource.includes(`'${adapter}'`)) {
			return { kind: "non-neon", importPath: adapter satisfies NonNeonAdapter };
		}
	}
	return { kind: "neon", importPath: "drizzle-orm/neon-http" };
}

/** One mode's bindings, as `cloudflare.config.ts` returns them under `worker.env`. */
type Bindings = Record<string, { type: string }>;

/** A binding in any one mode counts: staging and production need not both use Hyperdrive. */
function hasHyperdriveBinding(modes: Bindings[]): boolean {
	return modes.some((env) => Object.values(env).some((binding) => binding.type === "hyperdrive"));
}

export function checkHyperdriveDrift(input: DriftInput): DriftReport {
	const adapter = detectAdapter(input.setupSource);
	if (adapter.kind === "neon") {
		return { adapter: "neon", adapterImport: adapter.importPath, missingHyperdrive: [] };
	}
	const missingHyperdrive = input.workers
		.filter((w) => !hasHyperdriveBinding(w.modes))
		.map((w) => w.name);
	return { adapter: "non-neon", adapterImport: adapter.importPath, missingHyperdrive };
}
