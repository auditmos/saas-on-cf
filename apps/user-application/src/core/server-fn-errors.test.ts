import { AppError } from "@repo/data-ops/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestEnv } from "@/test/cloudflare-workers";
import { arrivesAs, arrivesWithoutAdapters } from "@/test/server-fn-harness";

vi.mock("@tanstack/react-start", async (importOriginal) => {
	const { compileLikeStart } = await import("@/test/server-fn-harness");
	return compileLikeStart(await importOriginal<typeof import("@tanstack/react-start")>());
});

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }));

vi.mock("@repo/data-ops/auth/server", () => ({
	getAuth: () => ({ api: { getSession: mockGetSession } }),
}));

beforeEach(() => {
	vi.clearAllMocks();
	resetTestEnv();
	mockGetSession.mockResolvedValue(null);
});

describe("appErrorAdapter — an AppError crosses the server-function boundary whole", () => {
	it("takes precedence over router-core's ShallowErrorPlugin", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesAs(thrown)).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({
			message: "Email already exists",
			code: "CONFLICT",
			status: 409,
			field: "email",
		});
	});

	it("keeps an AppError without a field free of a field key", async () => {
		const arrived = (await arrivesAs(new AppError("Client not found", "NOT_FOUND", 404))).error;

		expect(arrived).toBeInstanceOf(AppError);
		expect(arrived).toMatchObject({ code: "NOT_FOUND", status: 404 });
		expect(Object.hasOwn(arrived as object, "field")).toBe(false);
	});

	it("without the adapter, ShallowErrorPlugin keeps only the message (the control)", async () => {
		const thrown = new AppError("Email already exists", "CONFLICT", 409, "email");

		const arrived = (await arrivesWithoutAdapters(thrown)).error;

		expect(arrived).not.toBeInstanceOf(AppError);
		expect(arrived).toBeInstanceOf(Error);
		expect(arrived).not.toHaveProperty("code");
	});
});
