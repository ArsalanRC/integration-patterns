/** Public surface. */

export {
  IntegrationError,
  DuplicateInFlightError,
  RetryExhaustedError,
  RetryAbortedError,
  DeadLetterWriteError,
} from "./errors.js";

export type {
  IdempotencyState,
  IdempotencyRecord,
  IdempotencyStore,
  IdempotencyOptions,
} from "./idempotency.js";
export { withIdempotency } from "./idempotency.js";

export type { RetryOptions } from "./retry.js";
export { retry, backoffDelay, isRetryableHttpError } from "./retry.js";
export type { JitterStrategy } from "./retry.js";

export type {
  DeadLetter,
  DeadLetterCause,
  DeadLetterStore,
  DeadLetterOptions,
} from "./dead-letter.js";
export { withDeadLetter, replayDeadLetter, describeCause } from "./dead-letter.js";

export { MemoryIdempotencyStore } from "./memory-store.js";
export { MemoryDeadLetterStore } from "./memory-dead-letter-store.js";
