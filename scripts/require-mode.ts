/**
 * A Vite plugin of each app's Vite config. Every deploy builds first, and Vite
 * runs a build that names no mode as `production`. `cloudflare.config.ts` gets
 * the same mode either way; only the command line tells a forgotten flag from
 * `--mode production`, so nothing is built for production unless someone typed it.
 */
export const requireMode = {
	name: "require-mode",
	apply: "build" as const,
	config: (_config: object, { mode }: { mode: string }): void => {
		const named = /--mode[= ]production(?: |$)/.test(process.argv.join(" "));
		if (mode === "production" && !named) {
			throw new Error("Name the environment to build for: --mode staging or --mode production.");
		}
	},
};
