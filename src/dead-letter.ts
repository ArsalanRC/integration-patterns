/**
 * Where a message goes when retrying it is no longer the answer.
 *
 * Retry handles the failures that pass on their own. A dead-letter queue is for
 * the ones that do not: a malformed payload, a schema the consumer no longer
 * understands, an account that was deleted between the send and the delivery.
 * Retrying those forever is how a queue fills up and how the one real incident
 * gets buried under a million copies of the same error.
 *
 * Three things this deliberately is not.
 *
 * **It is not another retry tier.** Nothing here re-runs on a timer. A dead
 * letter is a message waiting for a person, and a queue that quietly drains
 * itself is a queue nobody ever looks at.
 *
 * **It is not a place to put the payload and nothing else.** The next person to
 * open this is trying to answer "why did this fail", and a payload alone makes
 * them reproduce the failure to find out. The error, the attempt count and both
 * timestamps are stored with it.
 *
 * **It is not allowed to fail quietly.** If the store write throws, the message
 * is now nowhere: not delivered, not recorded. That is the worst outcome in this
 * whole library, worse than the original failure, so it is raised as its own
 * error carrying both causes rather than folded into the first one.
 */

import { DeadLetterWriteError } from "./errors.js";

/** What is known about a failure, flattened so it survives being serialised. */
export interface DeadLetterCause {
  /** Constructor name, e.g. "RetryExhaustedError". */
  name: string;
  message: string;
  /**
   * The stack, when there was one. Kept optional because the thrown value is
   * not always an Error: plenty of code throws strings, and a store that
   * assumed otherwise would throw while recording a failure.
   */
  stack?: string;
}

export interface DeadLetter<T = unknown> {
  /** Stable id, assigned by the store. Used to replay or discard one entry. */
  id: string;
  /** The message's own key, when it has one. Usually the idempotency key. */
  key?: string;
  /** The payload, exactly as it arrived. */
  payload: T;
  cause: DeadLetterCause;
  /** How many delivery attempts were made before giving up. */
  attempts: number;
  /** When the first attempt failed. */
  firstFailedAt: number;
  /** When it was written here. */
  deadLetteredAt: number;
}

/** What a dead-letter store has to provide. */
export interface DeadLetterStore<T = unknown> {
  /** Record one entry and return it with its assigned id. */
  add(entry: Omit<DeadLetter<T>, "id">): Promise<DeadLetter<T>>;
  /** Oldest first, so the queue is read in the order it filled. */
  list(limit?: number): Promise<DeadLetter<T>[]>;
  get(id: string): Promise<DeadLetter<T> | undefined>;
  /** Drop one entry. Called after a successful replay, or to discard. */
  remove(id: string): Promise<boolean>;
}

export interface DeadLetterOptions<T> {
  store: DeadLetterStore<T>;
  payload: T;
  key?: string;
  /** Attempts already made, for the record. Defaults to 1. */
  attempts?: number;
  /** When the first attempt failed. Defaults to now. */
  firstFailedAt?: number;
  /** Injectable clock, so tests do not depend on wall time. */
  now?: () => number;
}

/** Flatten a thrown value into something a store can hold. */
export function describeCause(error: unknown): DeadLetterCause {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  // Not everything thrown is an Error. Recording "undefined" here would lose
  // the only evidence there is, so the value is stringified instead.
  return { name: typeof error, message: String(error) };
}

/**
 * Run `fn`, and if it throws, record the failure before rethrowing.
 *
 * The original error always reaches the caller. This wrapper does not decide
 * whether a failure is fatal, because that decision belongs with whoever knows
 * what the message is; pair it with {@link retry} and it receives whatever
 * retry finally gave up on.
 *
 * ```ts
 * await withDeadLetter(
 *   () => retry(() => deliver(msg), { attempts: 5, isRetryable: isRetryableHttpError }),
 *   { store, payload: msg, key: msg.id },
 * );
 * ```
 *
 * @throws the original error, once the entry is safely recorded
 * @throws DeadLetterWriteError when the store itself failed, carrying both
 */
export async function withDeadLetter<T, R>(
  fn: () => Promise<R>,
  options: DeadLetterOptions<T>
): Promise<R> {
  const { store, payload, key, attempts = 1, now = Date.now } = options;

  try {
    return await fn();
  } catch (error) {
    const at = now();
    try {
      await store.add({
        key,
        payload,
        cause: describeCause(error),
        attempts,
        firstFailedAt: options.firstFailedAt ?? at,
        deadLetteredAt: at,
      });
    } catch (writeError) {
      // Both errors matter and neither can be dropped. The original says why
      // delivery failed; the write error says the record of that failure does
      // not exist, which is the part that needs waking somebody up.
      throw new DeadLetterWriteError(error, writeError);
    }
    throw error;
  }
}

/**
 * Hand one dead letter back to a handler, and remove it if that works.
 *
 * One at a time and only when asked, which is the whole point. Replaying the
 * queue in bulk after an outage replays the outage: the entries are there
 * precisely because something was broken, and if it is still broken you have
 * turned one incident into a stampede. Read the cause, fix the thing, replay
 * the entry.
 *
 * A failed replay leaves the entry exactly where it was, so nothing is lost by
 * trying.
 *
 * @returns true when the entry was replayed and removed, false when there is no
 *          entry with that id
 */
export async function replayDeadLetter<T>(
  store: DeadLetterStore<T>,
  id: string,
  handler: (entry: DeadLetter<T>) => Promise<void>
): Promise<boolean> {
  const entry = await store.get(id);
  if (!entry) return false;

  await handler(entry);
  await store.remove(id);
  return true;
}
