/**
 * Retry with exponential backoff and full jitter.
 *
 * Two things separate a retry that helps from a retry that makes an outage
 * worse.
 *
 * The first is knowing what NOT to retry. A 500 is worth another attempt. A
 * 422 will fail identically every time, and retrying it just burns your budget
 * and delays the error reaching a human. `isRetryable` is required for exactly
 * that reason: there is no safe default, so the caller has to decide.
 *
 * The second is jitter. Without it, every client that failed during the same
 * outage retries at the same instant, and the recovering service is knocked
 * over by its own clients. Full jitter spreads them across the window instead
 * of merely delaying the thundering herd.
 */

import { RetryAbortedError, RetryExhaustedError } from "./errors.js";

export interface RetryOptions {
  /** Total attempts including the first. Default 3. */
  attempts?: number;
  /** First backoff step in ms. Default 200. */
  baseMs?: number;
  /** Ceiling for a single backoff, before jitter. Default 30_000. */
  maxDelayMs?: number;
  /**
   * Decide whether an error is worth another attempt. Required: guessing on
   * the caller's behalf is how permanent failures end up retried for an hour.
   */
  isRetryable: (error: unknown, attempt: number) => boolean;
  /** Give up once this much wall-clock time has passed across all attempts. */
  deadlineMs?: number;
  /** Cancel from outside, e.g. when the inbound request is gone. */
  signal?: AbortSignal;
  /** Called before each wait. Useful for logging and metrics. */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
  /** Injectable, so tests do not spend real seconds asleep. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable, so jitter can be made deterministic in tests. */
  random?: () => number;
  /**
   * Injectable clock, so the deadline can be tested without real waiting.
   *
   * `deadlineMs` existed before this did, and was effectively untestable: the
   * only way to observe it was to set a small budget and actually wait, which
   * is exactly the kind of slow, flaky test that gets deleted six months later.
   * A budget nobody can test is a budget nobody should trust.
   */
  now?: () => number;
  /**
   * How the exponential window is turned into an actual delay. Default
   * `"full"`, which is what every existing caller already gets.
   */
  strategy?: JitterStrategy;
}

/**
 * The three ways to jitter a backoff, and they are not interchangeable.
 *
 * `"full"` picks uniformly from the whole window. It decorrelates clients best
 * and is the default for that reason, but any individual retry can come back
 * almost immediately, which is wrong when the call itself is expensive.
 *
 * `"equal"` waits half the window and then picks from the other half, so a
 * retry never arrives sooner than half the exponential. That is the entire
 * reason it exists: it keeps a floor under the delay while still spreading the
 * herd across half a window.
 *
 * `"none"` is the plain exponential. It is here so a caller can be explicit
 * about wanting reproducible timing, in a test or a demo. Do not run it in
 * production against a shared service: every client that failed together
 * returns together, which is the thundering herd the jitter exists to prevent.
 */
export type JitterStrategy = "full" | "equal" | "none";

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Full jitter, as opposed to "exponential backoff plus a small random nudge".
 *
 * The delay is a uniform random pick from [0, window), where the window grows
 * exponentially. Picking from the whole window is what actually decorrelates
 * clients; adding a few percent of noise to a fixed delay does not.
 */
export function backoffDelay(
  attempt: number,
  baseMs: number,
  maxDelayMs: number,
  random: () => number,
  strategy: JitterStrategy = "full"
): number {
  // Clamped before the jitter is applied, so the ceiling means what it says.
  // `2 ** attempt` overflows to Infinity somewhere past attempt 1024, and
  // Math.min pins it to maxDelayMs rather than letting Infinity through into
  // a setTimeout that would then fire immediately.
  const window = Math.min(maxDelayMs, baseMs * 2 ** attempt);

  switch (strategy) {
    case "none":
      return Math.floor(window);
    case "equal": {
      const half = window / 2;
      return Math.floor(half + random() * half);
    }
    case "full":
    default:
      return Math.floor(random() * window);
  }
}

/** Run `fn`, retrying while `isRetryable` says so and budget remains. */
export async function retry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const {
    attempts = 3,
    baseMs = 200,
    maxDelayMs = 30_000,
    isRetryable,
    deadlineMs,
    signal,
    onRetry,
    sleep = defaultSleep,
    random = Math.random,
    now = Date.now,
    strategy = "full",
  } = options;

  if (attempts < 1) throw new TypeError("attempts must be at least 1");

  const startedAt = now();
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) {
      throw new RetryAbortedError(attempt, "signal aborted", { cause: lastError });
    }

    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;

      const isLast = attempt === attempts - 1;
      if (isLast || !isRetryable(error, attempt)) break;

      const delayMs = backoffDelay(attempt, baseMs, maxDelayMs, random, strategy);

      // Check the deadline against the wait we are about to take, not just the
      // time already spent. Sleeping past your own deadline and only noticing
      // afterwards wastes the very budget the deadline exists to protect.
      // Stop rather than shorten the sleep to land exactly on the deadline.
      // Shortening buys one more attempt that starts with almost no budget
      // left, so it usually fails on the clock mid-flight and the caller waits
      // the full budget to learn nothing new. Stopping returns the real error
      // sooner, and the real error is what the caller actually wants.
      if (deadlineMs !== undefined && now() - startedAt + delayMs >= deadlineMs) {
        throw new RetryAbortedError(attempt + 1, "deadline reached", { cause: error });
      }

      onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs);
    }
  }

  throw new RetryExhaustedError(attempts, { cause: lastError });
}

/**
 * A reasonable starting point for HTTP integrations: retry on transport
 * failures, 408, 429 and 5xx, but never on a 4xx the server will reject
 * identically next time.
 *
 * Treat it as a default to adapt, not a rule. Plenty of real APIs answer with
 * 200 and an error in the body, and no generic predicate can know that.
 */
export function isRetryableHttpError(error: unknown): boolean {
  const status = (error as { status?: number; statusCode?: number } | null)?.status
    ?? (error as { statusCode?: number } | null)?.statusCode;

  // No status at all usually means the request never landed: DNS, TCP reset,
  // TLS, timeout. Those are worth another attempt.
  if (typeof status !== "number") return true;

  if (status === 408 || status === 429) return true;
  return status >= 500 && status <= 599;
}
