/**
 * Idempotency: run an effect at most once, no matter how many times the
 * message arrives.
 *
 * Every webhook sender worth using retries on timeout, and a timeout does not
 * tell the sender whether you processed the message or not. So duplicates are
 * not an edge case, they are the normal operating condition. The only question
 * is whether the receiver was built for them.
 *
 * The store is an interface rather than a table, because the same logic has to
 * work over Postgres in production and over a Map in a test. `schema.sql`
 * carries the Postgres implementation.
 */

import { DuplicateInFlightError } from "./errors.js";

export type IdempotencyState = "in_flight" | "done";

export interface IdempotencyRecord<T = unknown> {
  key: string;
  state: IdempotencyState;
  /** Present only once `state` is "done". */
  result?: T;
  /** When the claim was taken, so stale in-flight claims can be reaped. */
  claimedAt: number;
}

/**
 * Durable memory of what has already been handled.
 *
 * `claim` MUST be atomic. If two workers can both be told they won the same
 * key, the whole pattern collapses and you are back to double-processing. In
 * Postgres that atomicity comes from `INSERT ... ON CONFLICT DO NOTHING`, not
 * from a SELECT followed by an INSERT.
 */
export interface IdempotencyStore<T = unknown> {
  /**
   * Atomically take the key if it is free.
   *
   * Returns "claimed" when this caller won, or the existing record when
   * somebody else already holds or completed it.
   */
  claim(key: string, now: number): Promise<"claimed" | IdempotencyRecord<T>>;
  /** Record the result and mark the key done. */
  complete(key: string, result: T): Promise<void>;
  /** Release a failed claim so the next delivery can retry it. */
  release(key: string): Promise<void>;
  get(key: string): Promise<IdempotencyRecord<T> | undefined>;
}

export interface IdempotencyOptions {
  /**
   * How long a claim may sit in flight before another worker is allowed to
   * take it over. This is a crash-recovery valve: a worker that dies mid-task
   * would otherwise block that key forever.
   *
   * Set it comfortably longer than your slowest legitimate handler. Too short
   * and you reintroduce the double-processing you are trying to prevent.
   * Defaults to 5 minutes.
   */
  staleClaimMs?: number;
  /** Injectable clock, for tests. */
  now?: () => number;
}

const DEFAULT_STALE_CLAIM_MS = 5 * 60_000;

/**
 * Run `handler` at most once for `key`.
 *
 * - First delivery: claims the key, runs the handler, stores the result.
 * - Later deliveries: returns the stored result without running anything.
 * - Concurrent delivery: throws {@link DuplicateInFlightError}.
 * - Handler throws: the claim is released, so a retry can genuinely retry.
 *
 * That last point is the one people get wrong. Marking a key done before the
 * work succeeds turns one transient failure into permanent silent data loss,
 * because every future delivery is treated as a duplicate and dropped.
 */
export async function withIdempotency<T>(
  store: IdempotencyStore<T>,
  key: string,
  handler: () => Promise<T>,
  options: IdempotencyOptions = {}
): Promise<T> {
  const now = options.now ?? Date.now;
  const staleMs = options.staleClaimMs ?? DEFAULT_STALE_CLAIM_MS;

  const claim = await store.claim(key, now());

  if (claim !== "claimed") {
    if (claim.state === "done") return claim.result as T;

    // Held by someone else. Take it over only if that claim is old enough that
    // the holder must be dead.
    if (now() - claim.claimedAt < staleMs) throw new DuplicateInFlightError(key);

    await store.release(key);
    const retaken = await store.claim(key, now());
    if (retaken !== "claimed") {
      // Another worker beat us to the reclaim. Theirs is fresh, so back off.
      if (retaken.state === "done") return retaken.result as T;
      throw new DuplicateInFlightError(key);
    }
  }

  try {
    const result = await handler();
    await store.complete(key, result);
    return result;
  } catch (error) {
    await store.release(key);
    throw error;
  }
}
