/**
 * What the apps read from portless, the proxy behind `pnpm dev:portless`. It
 * starts both apps with each one's URL in a `PORTLESS_URL_<name>` variable; in a
 * linked git worktree the URL's hostname starts with the branch's label. Without
 * these variables every function here changes nothing.
 */
/// <reference types="node" />
import { createHash } from "node:crypto";

/** The longest name a Worker can have. */
const MAX_WORKER_NAME = 63;

/** The URL portless gave the app `portless.json` calls `name`. */
export function portlessUrl(name: string): string | undefined {
	return process.env[`PORTLESS_URL_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`] || undefined;
}

/** Appends a branch label; one that does not fit ends in a hash, so two long labels stay apart. */
function withLabel(workerName: string, label: string): string {
	const full = `${workerName}-${label}`;
	if (full.length <= MAX_WORKER_NAME) return full;
	const hash = createHash("sha256").update(label).digest("hex").slice(0, 6);
	return `${full.slice(0, MAX_WORKER_NAME - hash.length - 1).replace(/-+$/, "")}-${hash}`;
}

interface PortlessWorker {
	/** The two auth values both apps share, in place of those in `.dev.vars`. */
	auth?: { baseUrl: string; cookieDomain: string };
	/** The local name of a Worker: a worktree's own, since the dev registry holds one per name. */
	workerName: (name: string) => string;
}

/** What portless changes in a Worker's configuration, for the mode `cf dev` runs in only. */
export function portlessWorker(projectName: string, mode: string): PortlessWorker {
	const unchanged: PortlessWorker = { workerName: (name) => name };
	const baseUrl = mode === "development" ? portlessUrl(projectName) : undefined;
	if (!baseUrl) return unchanged;

	const cookieDomain = `${projectName}.localhost`;
	const { hostname } = new URL(baseUrl);
	const auth = { baseUrl, cookieDomain };
	if (hostname === cookieDomain) return { ...unchanged, auth };
	if (!hostname.endsWith(`.${cookieDomain}`)) return unchanged;
	const label = hostname.slice(0, -cookieDomain.length - 1).replaceAll(".", "-");
	return { auth, workerName: (name) => withLabel(name, label) };
}
