/**
 * Test support for the local rate limiter: keeps a test that spends a
 * limiter's budget inside one window of that limiter.
 *
 * The local limiter (miniflare's `ratelimit-object.worker.js`) counts in
 * windows aligned to the wall clock, `epoch = Math.floor(Date.now() / (period
 * * 1000))`, and starts every key at 0 in a new window. A test that spends a
 * budget and then expects a 429 fails when a window begins between its first
 * request and its last (#91). The limiter reads its own clock in a Durable
 * Object, so fake timers in the test cannot hold it.
 */

import { InvariantError } from "../errors";
import type { RateLimitPeriod } from "./policy";

/**
 * Time a test needs inside one window: vitest's default `testTimeout` (5 s; no
 * config here changes it), so a test that passes ran wholly inside the window,
 * plus 1 s for the gap between the hook and the test and for workerd's clock,
 * which advances only on I/O. Waiting up to this long stays inside the default
 * `hookTimeout` of 10 s.
 */
export const WINDOW_MARGIN_MS = 6_000;

export interface WindowClock {
	now(): number;
	sleep(ms: number): Promise<void>;
}

const SYSTEM_CLOCK: WindowClock = {
	now: () => Date.now(),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Resolves once at least `needMs` is left in the current window of a limiter
 * of `period` seconds, waiting for the next window when less is left. Call it
 * in `beforeEach`, not in the test, so the wait does not count against the
 * test's own timeout.
 */
export async function startInsideOneWindow(
	period: RateLimitPeriod,
	needMs: number = WINDOW_MARGIN_MS,
	clock: WindowClock = SYSTEM_CLOCK,
): Promise<void> {
	const windowMs = period * 1000;
	if (needMs > windowMs) {
		throw new InvariantError(`a ${needMs} ms margin never fits a ${windowMs} ms window`);
	}
	const left = (): number => windowMs - (clock.now() % windowMs);
	while (left() < needMs) await clock.sleep(left());
}
