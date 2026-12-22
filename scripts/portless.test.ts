/**
 * `pnpm dev:portless` gives both apps their URLs through `PORTLESS_URL_*`
 * variables. These tests hold what the apps make of them, and that without them
 * nothing changes. The project's name is read, so they hold after `init-project`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { repoRoot, WORKERS, type WorkerProject, type WorkerSettings } from "./worker-config";

const { name: NAME } = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
	name: string;
};
const ENV_NAME = NAME.toUpperCase().replace(/[-.]/g, "_");
const FRONT = `PORTLESS_URL_${ENV_NAME}`;
const API = `PORTLESS_URL_API_${ENV_NAME}`;

beforeEach(() => {
	vi.stubEnv(FRONT, undefined);
	vi.stubEnv(API, undefined);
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
