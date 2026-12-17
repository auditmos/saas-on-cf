import { describe, expect, it } from "vitest";
import { InvariantError } from "../errors";
import type { RateLimitPeriod } from "./policy";
import { startInsideOneWindow, WINDOW_MARGIN_MS, type WindowClock } from "./window";

/** A multiple of 60 s (and so of 10 s): the start of a window of either period. */
const WINDOW_START = 1_797_495_840_000;

/**
 * A clock `left` ms before the end of a window. `sleep` moves it forward by the
 * time asked, `early` ms short on the first call, as a timer may wake early.
 */
function clockWithLeft(period: RateLimitPeriod, left: number, early = 0) {
	const windowMs = period * 1000;
	let now = WINDOW_START + windowMs - left;
	let shortBy = early;
	const sleeps: number[] = [];
	const clock: WindowClock = {
		now: () => now,
		sleep: async (ms) => {
			sleeps.push(ms);
			now += ms - shortBy;
			shortBy = 0;
		},
	};
	return { clock, sleeps, leftNow: () => windowMs - (now % windowMs) };
}

describe("startInsideOneWindow", () => {
	it("needs the default test timeout of 5 s plus 1 s of slack", () => {
		expect(WINDOW_MARGIN_MS).toBe(6_000);
	});

	describe.each([60, 10] as const)("with period %i", (period) => {
		const windowMs = period * 1000;

		it.each([
			["a whole window", windowMs],
			["exactly the margin", WINDOW_MARGIN_MS],
		])("starts at once with %s left", async (_label, left) => {
			const { clock, sleeps, leftNow } = clockWithLeft(period, left);

			await startInsideOneWindow(period, WINDOW_MARGIN_MS, clock);

			expect(sleeps).toEqual([]);
			expect(leftNow()).toBe(left);
		});

		it.each([
			["1 ms less than the margin", WINDOW_MARGIN_MS - 1],
			["1 ms", 1],
		])("waits for the next window with %s left, then starts", async (_label, left) => {
			const { clock, sleeps, leftNow } = clockWithLeft(period, left);

			await startInsideOneWindow(period, WINDOW_MARGIN_MS, clock);

			expect(sleeps).toEqual([left]);
			expect(leftNow(), "a whole window left").toBe(windowMs);
		});

		it("waits again when the timer wakes 1 ms before the window ends", async () => {
			const { clock, sleeps, leftNow } = clockWithLeft(period, 1_000, 1);

			await startInsideOneWindow(period, WINDOW_MARGIN_MS, clock);

			expect(sleeps).toEqual([1_000, 1]);
			expect(leftNow()).toBe(windowMs);
		});
	});

	it("uses the margin it is given", async () => {
		const { clock, sleeps } = clockWithLeft(60, 2_000);

		await startInsideOneWindow(60, 2_000, clock);
		expect(sleeps).toEqual([]);

		await startInsideOneWindow(60, 2_001, clock);
		expect(sleeps).toEqual([2_000]);
	});

	it("refuses a margin longer than the window, which it could never find", async () => {
		const { clock } = clockWithLeft(10, 10_000);

		await expect(startInsideOneWindow(10, 10_001, clock)).rejects.toBeInstanceOf(InvariantError);
	});

	it("waits on the real clock by default", async () => {
		const started = Date.now();

		await startInsideOneWindow(10, 1);

		expect(Date.now() - started).toBeLessThan(100);
	});
});
