import type { AsyncLocalStorage } from "node:async_hooks";
import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/react-router/ssr/client";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import type { ServerFnIdentity } from "@/core/public-server-fns";

class HarnessError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "HarnessError";
	}
}

type ChainNode = Record<string, unknown>;
const CHAINING = new Set(["middleware", "validator"]);

/** Each server function built through the shim, to the object the compiler would give its identity. */
const extractedOf = new WeakMap<object, { serverFnMeta?: ServerFnIdentity & { id: string } }>();

const compileLike = (node: ChainNode): ChainNode =>
	new Proxy(node, {
		get(target, prop, receiver) {
			const value = Reflect.get(target, prop, receiver);
			if (typeof value !== "function") return value;
			if (prop === "handler") {
				return (impl: object) => {
					const fn = (value as (...a: unknown[]) => object).call(target, impl, impl);
					extractedOf.set(fn, impl);
					return fn;
				};
			}
			if (CHAINING.has(prop as string)) {
				return (...args: unknown[]) =>
					compileLike((value as (...a: unknown[]) => ChainNode).apply(target, args));
			}
			return value;
		},
	});

/**
 * The Vite compiler rewrites `.handler(impl)` into `.handler(rpcStub, impl)` for
 * the server build; only the second argument runs server-side. Vitest does not
 * run that transform, so without this shim every handler body would be a no-op
 * and "the database was never touched" would assert nothing. Use it as the
 * factory of `vi.mock("@tanstack/react-start", …)`, so handler bodies really
 * execute.
 */
export function compileLikeStart<T extends { createServerFn: unknown }>(actual: T): T {
	return {
		...actual,
		createServerFn: (...args: unknown[]) =>
			compileLike((actual.createServerFn as (...a: unknown[]) => ChainNode)(...args)),
	};
}

/**
 * Gives `fn` the identity (`serverFnMeta`) the compiler attaches in production.
 * Without it the middleware sees no name, as it does for every function the
 * shim builds.
 */
export function identify<T>(fn: T, identity: Required<ServerFnIdentity>): T {
	const extracted = extractedOf.get(fn as object);
	if (!extracted)
		throw new HarnessError("identify() needs a server function built through the shim");
	extracted.serverFnMeta = { id: identity.name, ...identity };
	return fn;
}

const START_STORAGE_KEY = Symbol.for("tanstack-start:start-storage-context");

type ServerFn = {
	__executeServer: (opts: {
		data: unknown;
		context: Record<string, unknown>;
		method: string;
	}) => Promise<{ result?: unknown; error?: unknown }>;
};

/**
 * Runs `fn` the way Start's server handler does, global middleware included.
 *
 * `asPublic` runs `fn` the way production runs a PUBLIC_SERVER_FNS entry. The
 * compiler's identity metadata is missing here, so the global middleware would
 * treat it as protected; for a public function it only adds
 * `{ auth: { status: "public" } }`, so leaving it out changes nothing else.
 */
export async function invoke(fn: unknown, data: unknown, { asPublic = false } = {}) {
	const { startInstance } = await import("@/start");
	const startOptions = await startInstance.getOptions();
	const storage = (globalThis as unknown as Record<symbol, AsyncLocalStorage<unknown>>)[
		START_STORAGE_KEY
	];
	if (!storage) throw new HarnessError("TanStack Start storage context is not registered");

	return storage.run(
		{
			startOptions: asPublic ? { ...startOptions, functionMiddleware: [] } : startOptions,
			request: new Request("https://app.example.com/_serverFn/test"),
			contextAfterGlobalMiddlewares: {},
			executedRequestMiddlewares: new Set(),
		},
		() =>
			(fn as ServerFn).__executeServer({
				data,
				context: {},
				method: "POST",
			}),
	);
}

export function errorOf(outcome: { error?: unknown }): { code?: string; message?: string } {
	const error = outcome.error as { code?: string; message?: string } | undefined;
	return error ?? {};
}

/**
 * `error` the way the browser receives it: serialized with the plugin list
 * Start builds (the app's `serializationAdapters`, then router-core's default
 * plugins, `ShallowErrorPlugin` among them) and deserialized again. `payload`
 * is the JSON that would cross the wire.
 */
export async function arrivesAs(error: unknown): Promise<{ payload: string; error: unknown }> {
	const { startInstance } = await import("@/start");
	const { serializationAdapters } = await startInstance.getOptions();
	return roundTrip(error, [
		...(serializationAdapters ?? []).map(makeSerovalPlugin),
		...createDefaultSerovalPlugins(),
	]);
}

/** `error` through router-core's default plugins alone, as if the app registered no adapter. */
export function arrivesWithoutAdapters(
	error: unknown,
): Promise<{ payload: string; error: unknown }> {
	return roundTrip(error, createDefaultSerovalPlugins());
}

async function roundTrip(
	error: unknown,
	plugins: ReturnType<typeof createDefaultSerovalPlugins>,
): Promise<{ payload: string; error: unknown }> {
	const payload = JSON.stringify(await toCrossJSONAsync({ error }, { refs: new Map(), plugins }));
	const arrived = fromCrossJSON<{ error: unknown }>(JSON.parse(payload), {
		refs: new Map(),
		plugins,
	});
	return { payload, error: arrived.error };
}
