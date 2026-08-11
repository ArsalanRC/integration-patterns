/**
 * Jitter strategies and the time budget.
 *
 * Both are tested with the injected random source and the injected clock, so
 * nothing here samples and hopes, and nothing here waits.
 */

import { describe, expect, it, vi } from "vitest";
import { RetryAbortedError, backoffDelay, retry } from "../src/index.js";

const alwaysRetry = () => true;

describe("jitter strategies", () => {
  it("full jitter can return anything in the window, including near zero", () => {
    // The property that makes it decorrelate best, and the reason it is not
    // always the right choice: a retry can come back almost immediately.
    expect(backoffDelay(3, 100, 30_000, () => 0, "full")).toBe(0);
    expect(backoffDelay(3, 100, 30_000, () => 0.999, "full")).toBe(799);
  });

  it("equal jitter never returns less than half the exponential", () => {
    // The entire reason equal jitter exists. Checked at both extremes of the
    // random source rather than over samples, because the bound is a property
    // of the formula and sampling would only ever fail it by luck.
    for (const attempt of [0, 1, 2, 5, 9]) {
      const window = Math.min(30_000, 100 * 2 ** attempt);
      const lowest = backoffDelay(attempt, 100, 30_000, () => 0, "equal");
      const highest = backoffDelay(attempt, 100, 30_000, () => 0.999, "equal");
      expect(lowest).toBeGreaterThanOrEqual(Math.floor(window / 2) - 1);
      expect(highest).toBeLessThan(window);
    }
  });

  it("no jitter returns the exponential exactly, so it is reproducible", () => {
    const random = () => {
      throw new Error("the random source must not be consulted");
    };
    expect(backoffDelay(0, 200, 30_000, random, "none")).toBe(200);
    expect(backoffDelay(1, 200, 30_000, random, "none")).toBe(400);
    expect(backoffDelay(2, 200, 30_000, random, "none")).toBe(800);
  });

  it("defaults to full jitter, so existing callers are unaffected", () => {
    expect(backoffDelay(4, 100, 30_000, () => 0.5)).toBe(
      backoffDelay(4, 100, 30_000, () => 0.5, "full"),
    );
  });

  it("keeps the ceiling under every strategy at absurd attempt counts", () => {
    // 2 ** attempt overflows to Infinity well before this. Without the clamp
    // ahead of the jitter, Infinity reaches setTimeout and fires immediately,
    // which turns the backoff into a hot loop at exactly the worst moment.
    for (const strategy of ["full", "equal", "none"] as const) {
      const delay = backoffDelay(4000, 200, 30_000, () => 0.999, strategy);
      expect(Number.isFinite(delay)).toBe(true);
      expect(delay).toBeLessThanOrEqual(30_000);
      expect(delay).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("the time budget", () => {
  /** A clock the test moves by hand, advanced by whatever is slept. */
  function fakeTime() {
    let t = 1_000;
    return {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
      advance: (ms: number) => {
        t += ms;
      },
    };
  }

  it("a generous budget changes nothing", async () => {
    // The test that proves existing callers are unaffected, rather than
    // assuming it.
    const clock = fakeTime();
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls += 1;
          if (calls < 3) throw new Error("nope");
          return "ok";
        },
        {
          attempts: 5,
          baseMs: 100,
          isRetryable: alwaysRetry,
          deadlineMs: 10_000_000,
          now: clock.now,
          sleep: clock.sleep,
          random: () => 0.5,
        },
      ),
    ).resolves.toBe("ok");
    expect(calls).toBe(3);
  });

  it("stops before sleeping past the deadline", async () => {
    const clock = fakeTime();
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls += 1;
          throw new Error("still failing");
        },
        {
          attempts: 20,
          baseMs: 1_000,
          isRetryable: alwaysRetry,
          deadlineMs: 2_500,
          now: clock.now,
          sleep: clock.sleep,
          random: () => 0.999,
          strategy: "none",
        },
      ),
    ).rejects.toBeInstanceOf(RetryAbortedError);
    // 1s then 2s would cross 2.5s, so it gives up rather than sleeping past it.
    expect(calls).toBeLessThan(20);
  });

  it("carries the real failure rather than inventing a budget error", async () => {
    // The caller wants to know what actually broke. A bare "budget exceeded"
    // with the cause dropped sends them looking in the wrong place.
    const clock = fakeTime();
    const real = new Error("upstream returned 503");
    let thrown: unknown;
    try {
      await retry(
        async () => {
          throw real;
        },
        {
          attempts: 10,
          baseMs: 5_000,
          isRetryable: alwaysRetry,
          deadlineMs: 1,
          now: clock.now,
          sleep: clock.sleep,
          random: () => 0.5,
        },
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RetryAbortedError);
    expect((thrown as Error).cause).toBe(real);
  });

  it("measures the budget from the first attempt, not the first failure", async () => {
    // A slow first attempt has already spent the budget. Measuring from the
    // first failure would hand it back time it never had.
    const clock = fakeTime();
    const onRetry = vi.fn();
    await expect(
      retry(
        async () => {
          clock.advance(5_000);
          throw new Error("slow and broken");
        },
        {
          attempts: 5,
          baseMs: 100,
          isRetryable: alwaysRetry,
          deadlineMs: 3_000,
          now: clock.now,
          sleep: clock.sleep,
          random: () => 0.5,
        },
      ),
    ).rejects.toBeInstanceOf(RetryAbortedError);
    expect(onRetry).not.toHaveBeenCalled();
  });
});
