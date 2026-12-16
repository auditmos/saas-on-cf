describe("getDb", () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it("throws an InvariantError before initDatabase() runs", async () => {
		const setup = await import("./setup");
		const { InvariantError } = await import("../errors");

		expect(() => setup.getDb()).toThrow(InvariantError);
		expect(() => setup.getDb()).toThrow(
			expect.objectContaining({ name: "InvariantError", message: "Database not initialized" }),
		);
	});

	it("returns the instance once initDatabase() has run", async () => {
		const setup = await import("./setup");

		const db = setup.initDatabase({ host: "h", username: "u", password: "p" });

		expect(setup.getDb()).toBe(db);
	});
});
