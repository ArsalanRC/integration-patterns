/**
 * Errors this library throws.
 *
 * Every one of them is something a caller might reasonably want to branch on,
 * which is why they are classes rather than strings. A webhook handler needs to
 * tell "this is a duplicate, reply 200 and move on" apart from "this genuinely
 * failed, reply 500 so the sender retries", and it cannot do that by matching
 * on a message.
 */

/** Base class, so `catch (e) { if (e instanceof IntegrationError) ... }` works. */
export class IntegrationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = new.target.name;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

/**
 * The same idempotency key is already being processed by someone else, right
 * now. The work is not lost and is not duplicated: another worker holds it.
 *
 * Reply 409 and let the sender retry, or wait and poll. Do NOT reply 200,
 * because the in-flight attempt may still fail and you would have told the
 * sender it succeeded.
 */
export class DuplicateInFlightError extends IntegrationError {
  constructor(readonly key: string) {
    super(`Idempotency key "${key}" is already in flight`);
  }
}

/** Every attempt failed. `cause` is the last error, `attempts` is how many ran. */
export class RetryExhaustedError extends IntegrationError {
  constructor(
    readonly attempts: number,
    options: { cause: unknown }
  ) {
    super(`Gave up after ${attempts} attempt(s)`, options);
  }
}

/** The caller's deadline passed, or their AbortSignal fired, mid-retry. */
export class RetryAbortedError extends IntegrationError {
  constructor(
    readonly attempts: number,
    reason: string,
    options?: { cause?: unknown }
  ) {
    super(`Aborted after ${attempts} attempt(s): ${reason}`, options);
  }
}
