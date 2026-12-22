import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { requireMode } from "../../scripts/require-mode.ts";
import { localSecrets } from "../../scripts/secret-files.ts";
import cloudflareConfig, { OPTIONAL_SECRETS } from "./cloudflare.config.ts";

// The Worker and its bindings come from `cloudflare.config.ts`.
export default defineConfig({
	// Resolves the `@/*` alias from tsconfig.json.
	resolve: { tsconfigPaths: true },
	// user-application calls this Worker over its service binding as
	// `https://data-service/...`, a host the dev server refuses unless listed.
	// `cors: false` leaves a preflight to the Worker: Vite would answer it itself,
	// without the `Access-Control-Allow-Credentials` the browser's API client needs.
	// portless (`pnpm dev:portless`) assigns `PORT`. A taken port fails: on another
	// one, neither portless nor the browser's API client would find this Worker.
	server: {
		allowedHosts: ["data-service"],
		cors: false,
		port: Number(process.env.PORT) || 8788,
		strictPort: true,
	},
	// `cf deploy` uploads every source map in the build output, and can only
	// upload one that exists: without it every stack trace in the dashboard
	// points at bundled output. `ssr` is the Worker's environment.
	environments: {
		ssr: {
			build: { sourcemap: true },
		},
	},
	plugins: [
		// Refuses a production build nobody asked for by name: a build without --mode.
		requireMode,
		// Names what is missing, empty or undeclared in this run's `.dev.vars*` file.
		localSecrets({ config: cloudflareConfig, optional: OPTIONAL_SECRETS }),
		cloudflare(),
	],
});
