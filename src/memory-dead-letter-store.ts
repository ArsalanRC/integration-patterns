/**
 * In-memory dead-letter store.
 *
 * For tests and single-process development, exactly like
 * {@link MemoryIdempotencyStore}, and for the same reason: two instances mean
 * two separate Maps, and a dead letter recorded in a process that then exits
 * was never recorded at all.
 *
 * A real one is a table. The columns are the fields of `DeadLetter`, the id is
 * whatever your database hands out, and `list` is an `ORDER BY dead_lettered_at`
 * with a `LIMIT`. There is nothing clever in it, which is why this file is a
 * specification rather than a product.
 */

import type { DeadLetter, DeadLetterStore } from "./dead-letter.js";

export class MemoryDeadLetterStore<T = unknown> implements DeadLetterStore<T> {
  private readonly entries = new Map<string, DeadLetter<T>>();
  private nextId = 1;

  async add(entry: Omit<DeadLetter<T>, "id">): Promise<DeadLetter<T>> {
    const id = String(this.nextId++);
    const stored: DeadLetter<T> = { ...entry, id };
    this.entries.set(id, stored);
    return stored;
  }

  /**
   * Oldest first.
   *
   * Insertion order would give the same answer here, since ids only go up, but
   * sorting on the timestamp is what a table would do and the two can disagree
   * once entries are replayed and re-added. Matching the real implementation
   * matters more than saving the sort.
   */
  async list(limit?: number): Promise<DeadLetter<T>[]> {
    const all = [...this.entries.values()].sort(
      (a, b) => a.deadLetteredAt - b.deadLetteredAt
    );
    return limit === undefined ? all : all.slice(0, limit);
  }

  async get(id: string): Promise<DeadLetter<T> | undefined> {
    return this.entries.get(id);
  }

  async remove(id: string): Promise<boolean> {
    return this.entries.delete(id);
  }

  /** Test helper. Not part of the {@link DeadLetterStore} contract. */
  clear(): void {
    this.entries.clear();
    this.nextId = 1;
  }

  get size(): number {
    return this.entries.size;
  }
}
