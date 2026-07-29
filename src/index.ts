/** Public surface. */

export {
  IntegrationError,
  DuplicateInFlightError,
  RetryExhaustedError,
  RetryAbortedError,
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

export { MemoryIdempotencyStore } from "./memory-store.js";
