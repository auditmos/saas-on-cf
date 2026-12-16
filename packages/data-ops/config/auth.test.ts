describe("better-auth CLI config", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.stubEnv("DATABASE_HOST", "h");
		vi.stubEnv("DATABASE_USERNAME", "u");
		vi.stubEnv("DATABASE_PASSWORD", "p");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each(["DATABASE_HOST", "DATABASE_USERNAME", "DATABASE_PASSWORD"])(
		"rejects with an InvariantError when %s is unset",
		async (name) => {
			vi.stubEnv(name, "");

			const error = await import("./auth").catch((e: unknown) => e);
			const { InvariantError } = await import("../src/errors");

			expect(error).toBeInstanceOf(InvariantError);
			expect(error).toMatchObject({
				name: "InvariantError",
				message: "Missing required DATABASE_* environment variables",
			});
		},
	);
});
