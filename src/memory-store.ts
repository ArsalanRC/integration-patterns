/**
 * In-memory idempotency store.
 *
 * For tests and single-process development only. It is deliberately not
 * exported as a production option: the moment you run two instances, two
 * separate Maps stop protecting you from anything. Use the Postgres schema in
 * `schema.sql` when more than one process can receive the same message.
 *
 * It is still useful as an executable specification of what `claim` has to
 * guarantee, which is the part people get wrong when writing their own.
 */

import type { IdempotencyRecord, IdempotencyStore } from "./idempotency.js";

export class MemoryIdempotencyStore<T = unknown> implements IdempotencyStore<T> {
  private readonly records = new Map<string, IdempotencyRecord<T>>();

  /**
   * Atomic by virtue of JavaScript's single-threaded event loop: there is no
   * await between the read and the write, so no other task can interleave.
   * Adding an await in the middle would silently break the guarantee.
   */
  async claim(key: string, now: number): Promise<"claimed" | IdempotencyRecord<T>> {
    const existing = this.records.get(key);
    if (existing) return existing;
    this.records.set(key, { key, state: "in_flight", claimedAt: now });
    return "claimed";
  }

  async complete(key: string, result: T): Promise<void> {
    const existing = this.records.get(key);
    this.records.set(key, {
      key,
      state: "done",
      result,
      claimedAt: existing?.claimedAt ?? Date.now(),
    });
  }

  async release(key: string): Promise<void> {
    this.records.delete(key);
  }

  async get(key: string): Promise<IdempotencyRecord<T> | undefined> {
    return this.records.get(key);
  }

  /** Test helper. Not part of the {@link IdempotencyStore} contract. */
  clear(): void {
    this.records.clear();
  }

  get size(): number {
    return this.records.size;
  }
}
