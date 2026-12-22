/**
 * `pnpm dev:portless` gives both apps their URLs through `PORTLESS_URL_*`
 * variables. These tests hold what the apps make of them, and that without them
 * nothing changes. The project's name is read, so they hold after `init-project`.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { repoRoot, WORKERS, type WorkerProject, type WorkerSettings } from "./worker-config";

const { name: NAME } = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
	name: string;
};
const ENV_NAME = NAME.toUpperCase().replace(/[-.]/g, "_");
const FRONT = `PORTLESS_URL_${ENV_NAME}`;

beforeEach(() => {
	vi.stubEnv(FRONT, undefined);
	vi.stubEnv("PORT", undefined);
});

afterEach(() => {
	vi.unstubAllEnvs();
});

function workerOf(project: WorkerProject, mode: string): WorkerSettings {
	const { worker } = project.evaluate({ mode, isPreview: false });
	if (!worker) throw new Error(`${project.name} returns no Worker for mode "${mode}"`);
	return worker;
}

function project(name: WorkerProject["name"]): WorkerProject {
	const found = WORKERS.find((candidate) => candidate.name === name);
	if (!found) throw new Error(`no Worker named ${name}`);
	return found;
}

/** The names the two apps give the local Workers, and the one the frontend binds. */
function localNames(): { dataService: string; userApplication: string; binding: unknown } {
	const userApplication = workerOf(project("user-application"), "development");
	return {
		dataService: workerOf(project("data-service"), "development").name,
		userApplication: userApplication.name,
		binding: userApplication.env?.DATA_SERVICE?.worker,
	};
}

describe("pnpm dev:portless", () => {
	const read = (file: string) => JSON.parse(readFileSync(resolve(repoRoot, file), "utf8"));

	it("runs portless, pinned to an exact version", () => {
		const { scripts, devDependencies } = read("package.json");
		expect(scripts["dev:portless"]).toBe("portless");
		expect(devDependencies.portless).toMatch(/^\d+\.\d+\.\d+$/);
	});

	it("starts both apps under the project's name", () => {
		expect(read("portless.json")).toEqual({
			apps: {
				"apps/user-application": { name: NAME },
				"apps/data-service": { name: `api.${NAME}` },
			},
		});
	});

	// `PORTLESS=0 pnpm dev:portless` runs the root's `dev` script (#99).
	it("has a bypass at the root: `dev` runs both apps' own `dev` scripts, in parallel", () => {
		const { dev } = read("package.json").scripts as { dev?: string };
		const [command, ...filters] = (dev ?? "").split(" --filter ");
		expect(command).toBe("pnpm run --parallel");
		const started = filters.map((filter) => filter.replace(/ dev$/, "")).sort();
		expect(started).toEqual(WORKERS.map(({ dir }) => read(`${dir}/package.json`).name).sort());
		expect(dev).toMatch(/ dev$/);
	});

	// CI, builds and deploys do not use it.
	it("is the only script or workflow that runs portless", () => {
		const manifests = ["package.json", ...WORKERS.map(({ dir }) => `${dir}/package.json`)];
		const running = manifests.flatMap((file) =>
			Object.entries(read(file).scripts as Record<string, string>).flatMap(([name, script]) =>
				script.includes("portless") ? `${file} ${name}` : [],
			),
		);
		expect(running).toEqual(["package.json dev:portless"]);

		const workflows = resolve(repoRoot, ".github/workflows");
		const using = readdirSync(workflows).filter((file) =>
			readFileSync(join(workflows, file), "utf8").includes("portless"),
		);
		expect(using).toEqual([]);
	});
});

/** What these tests call of Vite, a dependency of the apps and not of the root package. */
interface ViteApi {
	loadConfigFromFile: (
		env: { command: "serve"; mode: string },
		file: string,
	) => Promise<{ config: { server?: { port?: number } } } | null>;
	createServer: (config: object) => Promise<{
		listen: () => Promise<unknown>;
		close: () => Promise<void>;
	}>;
}

/**
 * portless hands each app its port in `PORT`, and proxies that one only: a dev
 * server that moved to the next free port would answer nobody.
 */
describe("the port of a dev server", () => {
	const PORTS = {
		"data-service": { config: "vite.config.mts", port: 8788 },
		"user-application": { config: "vite.config.ts", port: 3000 },
	} as const;

	describe.each(WORKERS)("$name", ({ name, dir }) => {
		const cwd = resolve(repoRoot, dir);
		const { config, port } = PORTS[name];

		/** The app's server options with this `PORT`, and the Vite that reads them. */
		async function serverOptions(value: string | undefined) {
			vi.stubEnv("PORT", value);
			const vite = (await import(
				createRequire(join(cwd, "package.json")).resolve("vite")
			)) as ViteApi;
			const loaded = await vite.loadConfigFromFile(
				{ command: "serve", mode: "development" },
				join(cwd, config),
			);
			return { vite, server: loaded?.config.server };
		}

		it.each([
			[undefined, port],
			["", port],
			["4123", 4123],
		])("PORT=%j: port %i", async (value, expected) => {
			expect((await serverOptions(value)).server?.port).toBe(expected);
		});

		it("is taken: the server fails instead of moving", async () => {
			const holder = createServer();
			await new Promise<void>((done) => holder.listen(0, "localhost", done));
			const { port: taken } = holder.address() as AddressInfo;
			const { vite, server } = await serverOptions(String(taken));
			const root = mkdtempSync(join(tmpdir(), "taken-port-"));
			// The app's server options alone: its plugins would start a Worker, and Vite
			// refuses a second dev server in a folder where a developer runs one.
			const dev = await vite.createServer({ configFile: false, logLevel: "silent", root, server });
			try {
				await expect(dev.listen()).rejects.toThrow(`Port ${taken} is already in use`);
			} finally {
				await dev.close();
				holder.close();
				rmSync(root, { recursive: true, force: true });
			}
		});

		// A `--port` there would win over the config, and portless would proxy a port nobody serves.
		it("comes from the config: the dev script names none", () => {
			const { scripts } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
				scripts: Record<string, string>;
			};
			expect(scripts.dev).toMatch(/^cf dev\b/);
			expect(scripts.dev).not.toContain("--port");
		});
	});
});

describe("the local Workers under portless", () => {
	const UNCHANGED = {
		dataService: `${NAME}-ds-dev`,
		userApplication: `${NAME}-ua-dev`,
		binding: `${NAME}-ds-dev`,
	};

	it.each([undefined, ""])("the frontend's URL %j: everything is as without portless", (url) => {
		vi.stubEnv(FRONT, url);

		for (const worker of WORKERS.map((app) => workerOf(app, "development"))) {
			expect(worker.env?.BETTER_AUTH_BASE_URL).toMatchObject({ type: "secret" });
			expect(worker.env?.BETTER_AUTH_COOKIE_DOMAIN).toMatchObject({ type: "secret" });
		}
		expect(localNames()).toEqual(UNCHANGED);
	});

	it.each([
		[`https://${NAME}.localhost`, UNCHANGED],
		[`https://${NAME}.localhost:1355`, UNCHANGED],
		[
			`https://fix-ui.${NAME}.localhost`,
			{
				dataService: `${NAME}-ds-dev-fix-ui`,
				userApplication: `${NAME}-ua-dev-fix-ui`,
				binding: `${NAME}-ds-dev-fix-ui`,
			},
		],
		[
			`https://fix-ui.${NAME}.localhost:1355`,
			{
				dataService: `${NAME}-ds-dev-fix-ui`,
				userApplication: `${NAME}-ua-dev-fix-ui`,
				binding: `${NAME}-ds-dev-fix-ui`,
			},
		],
	])("%s: both apps sign in at it, and a worktree has its own Workers", (url, names) => {
		vi.stubEnv(FRONT, url);

		for (const worker of WORKERS.map((app) => workerOf(app, "development"))) {
			expect(worker.env?.BETTER_AUTH_BASE_URL).toEqual({ type: "text", value: url });
			expect(worker.env?.BETTER_AUTH_COOKIE_DOMAIN).toEqual({
				type: "text",
				value: `${NAME}.localhost`,
			});
		}
		expect(localNames()).toEqual(names);
	});

	it("every other mode is as without portless", () => {
		for (const app of WORKERS) {
			for (const mode of Object.keys(app.environmentByMode)) {
				if (mode === "development") continue;
				vi.stubEnv(FRONT, undefined);
				const without = workerOf(app, mode);
				vi.stubEnv(FRONT, `https://fix-ui.${NAME}.localhost`);
				expect(workerOf(app, mode), `${app.name} ${mode}`).toEqual(without);
			}
		}
	});

	// A URL of another project says nothing about this one's cookies or Workers.
	it.each([`https://other.localhost`, `https://not${NAME}.localhost`])(
		"%s is not this project's: everything is as without portless",
		(url) => {
			vi.stubEnv(FRONT, url);
			expect(workerOf(project("data-service"), "development").env?.BETTER_AUTH_BASE_URL).toEqual(
				expect.objectContaining({ type: "secret" }),
			);
			expect(localNames()).toEqual(UNCHANGED);
		},
	);

	describe("a branch label too long for a Worker's name", () => {
		const MAX = 63;
		const room = MAX - `${NAME}-ds-dev-`.length;

		function namesFor(label: string) {
			vi.stubEnv(FRONT, `https://${label}.${NAME}.localhost`);
			return localNames();
		}

		it("is kept whole when the name is exactly 63 characters", () => {
			const label = "b".repeat(room);
			const names = namesFor(label);
			expect(names.dataService).toBe(`${NAME}-ds-dev-${label}`);
			expect(names.dataService).toHaveLength(MAX);
		});

		it("is cut to 63 characters, the same way in both apps, one character later", () => {
			const names = namesFor("b".repeat(room + 1));
			expect(names.dataService).toHaveLength(MAX);
			expect(names.dataService.startsWith(`${NAME}-ds-dev-b`)).toBe(true);
			expect(names.userApplication).toBe(names.dataService.replace("-ds-dev-", "-ua-dev-"));
			expect(names.binding).toBe(names.dataService);
		});

		// Two worktrees with one name would reach each other's data-service.
		it("still tells two labels apart that differ only past the cut", () => {
			const start = "b".repeat(room);
			expect(namesFor(`${start}-1`).dataService).not.toBe(namesFor(`${start}-2`).dataService);
		});

		it("leaves no doubled hyphen where the cut meets one", () => {
			const label = `${"b".repeat(room - 8)}-${"c".repeat(20)}`;
			expect(namesFor(label).dataService).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		});
	});
});
