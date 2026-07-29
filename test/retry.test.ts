import { describe, it, expect, vi } from "vitest";
import {
  retry,
  backoffDelay,
  isRetryableHttpError,
  RetryExhaustedError,
  RetryAbortedError,
} from "../src/index.js";

const always = () => true;
const never = () => false;
/** No real waiting, and record what the delays would have been. */
const recorder = () => {
  const delays: number[] = [];
  return { delays, sleep: async (ms: number) => void delays.push(ms) };
};

describe("retry", () => {
  it("returns immediately when the first attempt succeeds", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    await expect(retry(fn, { isRetryable: always, sleep: async () => {} })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries a transient failure and then succeeds", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error("ETIMEDOUT"))
      .mockRejectedValueOnce(new Error("ETIMEDOUT"))
      .mockResolvedValue("ok");

    await expect(retry(fn, { isRetryable: always, sleep: async () => {} })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("passes the attempt number to the function", async () => {
    const seen: number[] = [];
    await retry(
      async (attempt) => {
        seen.push(attempt);
        if (attempt < 2) throw new Error("again");
        return "ok";
      },
      { isRetryable: always, sleep: async () => {} }
    );
    expect(seen).toEqual([0, 1, 2]);
  });

  it("stops immediately on a non-retryable error", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("422 unprocessable"));
    await expect(retry(fn, { isRetryable: never, sleep: async () => {} })).rejects.toBeInstanceOf(
      RetryExhaustedError
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("exposes the last error as the cause when it gives up", async () => {
    const boom = new Error("still down");
    const fn = vi.fn().mockRejectedValue(boom);

    await expect(
      retry(fn, { attempts: 2, isRetryable: always, sleep: async () => {} })
    ).rejects.toMatchObject({ attempts: 2, cause: boom });
  });

  it("does not sleep after the final attempt", async () => {
    const { delays, sleep } = recorder();
    const fn = vi.fn().mockRejectedValue(new Error("down"));

    await expect(retry(fn, { attempts: 3, isRetryable: always, sleep })).rejects.toBeInstanceOf(
      RetryExhaustedError
    );
    // Three attempts means two waits, not three. A trailing sleep delays the
    // caller's failure for no benefit whatsoever.
    expect(delays).toHaveLength(2);
  });

  it("grows the backoff window exponentially", async () => {
    const { delays, sleep } = recorder();
    const fn = vi.fn().mockRejectedValue(new Error("down"));

    await expect(
      retry(fn, {
        attempts: 4,
        baseMs: 100,
        isRetryable: always,
        sleep,
        random: () => 1, // top of the window, so the shape is visible
      })
    ).rejects.toBeInstanceOf(RetryExhaustedError);

    expect(delays).toEqual([100, 200, 400]);
  });

  it("caps the backoff window", async () => {
    const { delays, sleep } = recorder();
    const fn = vi.fn().mockRejectedValue(new Error("down"));

    await expect(
      retry(fn, {
        attempts: 6,
        baseMs: 1_000,
        maxDelayMs: 2_500,
        isRetryable: always,
        sleep,
        random: () => 1,
      })
    ).rejects.toBeInstanceOf(RetryExhaustedError);

    expect(Math.max(...delays)).toBeLessThanOrEqual(2_500);
  });

  it("gives up once the deadline would be exceeded", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("down"));

    await expect(
      retry(fn, {
        attempts: 10,
        baseMs: 10_000,
        deadlineMs: 50,
        isRetryable: always,
        sleep: async () => {},
        random: () => 1,
      })
    ).rejects.toBeInstanceOf(RetryAbortedError);
    // It must not have slept past its own deadline first.
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    const fn = vi.fn().mockImplementation(async () => {
      controller.abort();
      throw new Error("down");
    });

    await expect(
      retry(fn, {
        attempts: 5,
        isRetryable: always,
        signal: controller.signal,
        sleep: async () => {},
      })
    ).rejects.toBeInstanceOf(RetryAbortedError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("reports each retry to onRetry", async () => {
    const onRetry = vi.fn();
    const fn = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue("ok");

    await retry(fn, { isRetryable: always, sleep: async () => {}, onRetry });

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry.mock.calls[0][0]).toMatchObject({ attempt: 0 });
  });

  it("rejects a nonsensical attempt count", async () => {
    await expect(retry(async () => "x", { attempts: 0, isRetryable: always })).rejects.toBeInstanceOf(
      TypeError
    );
  });
});

describe("backoffDelay", () => {
  it("always picks from inside the window, which is what decorrelates clients", () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const window = Math.min(30_000, 100 * 2 ** attempt);
      for (let i = 0; i < 50; i++) {
        const d = backoffDelay(attempt, 100, 30_000, Math.random);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThan(Math.max(window, 1));
      }
    }
  });

  it("spreads across the window rather than clustering", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(backoffDelay(5, 100, 30_000, Math.random));
    // Fixed-delay-plus-noise would produce a handful of near-identical values.
    expect(seen.size).toBeGreaterThan(50);
  });
});

describe("isRetryableHttpError", () => {
  it("retries when there is no status at all (DNS, reset, TLS, timeout)", () => {
    expect(isRetryableHttpError(new Error("ECONNRESET"))).toBe(true);
    expect(isRetryableHttpError(null)).toBe(true);
  });

  it("retries 408, 429 and 5xx", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isRetryableHttpError({ status })).toBe(true);
    }
  });

  it("does not retry a 4xx the server will reject identically", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(isRetryableHttpError({ status })).toBe(false);
    }
  });

  it("reads statusCode as well as status", () => {
    expect(isRetryableHttpError({ statusCode: 503 })).toBe(true);
    expect(isRetryableHttpError({ statusCode: 404 })).toBe(false);
  });
});
