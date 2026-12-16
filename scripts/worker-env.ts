import { readFileSync } from "node:fs";

// Wrangler-generated worker-configuration.d.ts contains a NodeJS.ProcessEnv
// declaration that Picks only the env-var (string-typed) members of Cloudflare.Env,
// excluding bindings like RateLimit, Fetcher, etc.
const PROCESS_ENV_PICK_RE =
	/interface\s+ProcessEnv\s+extends\s+StringifyValues<Pick<Cloudflare\.Env,\s*([^>]+)>>/;

/** The env vars a Worker reads, as its `worker-configuration.d.ts` declares them. */
export function declaredEnvVars(typesFile: string): Set<string> {
	const content = readFileSync(typesFile, "utf8");
	const match = content.match(PROCESS_ENV_PICK_RE);
	if (!match?.[1]) {
		throw new Error(`No NodeJS.ProcessEnv Pick<Cloudflare.Env, ...> in ${typesFile}`);
	}
	const keys = match[1]
		.split("|")
		.map((raw) => raw.trim().replace(/^"|"$/g, ""))
		.filter((k) => k.length > 0);
	return new Set(keys);
}
