import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { portlessUrl } from "../../scripts/portless.ts";
import { requireMode } from "../../scripts/require-mode.ts";
import { localSecrets } from "../../scripts/secret-files.ts";
import cloudflareConfig, { OPTIONAL_SECRETS, projectName } from "./cloudflare.config.ts";

const config = defineConfig(({ command }) => {
	// Under `pnpm dev:portless` the browser calls data-service at the URL portless
	// gave it, whatever `.env` says. A build never takes it.
	const apiUrl = command === "serve" ? portlessUrl(`api.${projectName}`) : undefined;

	return {
		// Resolves the `@/*` alias from tsconfig.json.
		resolve: { tsconfigPaths: true },
		define: apiUrl ? { "import.meta.env.VITE_DATA_SERVICE_URL": JSON.stringify(apiUrl) } : {},
		// portless assigns `PORT`. A taken port fails: on another one, neither
		// portless nor data-service's CORS would find this app.
		server: { port: Number(process.env.PORT) || 3000, strictPort: true },
		// `cf deploy` uploads every source map in the build output, and can only
		// upload one that exists: without it the Worker's traces stay minified.
		// Scoped to the server bundle on purpose: turning this on globally would
		// publish the client's sources.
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
			tailwindcss(),
			tanstackStart({
				srcDirectory: "src",
				start: { entry: "./start.tsx" },
				server: { entry: "./server.ts" },
			}),
			viteReact(),
			cloudflare({
				viteEnvironment: {
					name: "ssr",
				},
			}),
		],
	};
});

export default config;
