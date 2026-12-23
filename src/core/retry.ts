import {
  RETRY_INITIAL_DELAY,
  RETRY_MAX_DELAY,
  RETRY_EXPONENTIAL_BASE,
  RETRY_JITTER_MIN,
  RETRY_JITTER_MAX,
  RETRYABLE_STATUS_CODES,
  BILLABLE_RETRYABLE_STATUS_CODES,
} from '../lib/constants.js';
import type { RetryConfig } from './types.js';

/** @internal */
const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 2,
  initialDelay: RETRY_INITIAL_DELAY,
  maxDelay: RETRY_MAX_DELAY,
  exponentialBase: RETRY_EXPONENTIAL_BASE,
  jitterMin: RETRY_JITTER_MIN,
  jitterMax: RETRY_JITTER_MAX,
};

/**
 * Calculates the delay before the next retry attempt using exponential backoff with jitter.
 *
 * If a `retryAfter` value is provided (from a `Retry-After` header), the calculated
 * delay will be at least that long.
 *
 * @param attempt - The zero-based retry attempt number.
 * @param config - Partial retry configuration overrides.
 * @param retryAfter - Optional `Retry-After` header value in seconds.
 * @returns The delay in milliseconds before the next retry.
 */
export function calculateRetryDelay(
  attempt: number,
  config: Partial<RetryConfig> = {},
  retryAfter?: number,
): number {
  const {
    initialDelay = DEFAULT_RETRY_CONFIG.initialDelay,
    maxDelay = DEFAULT_RETRY_CONFIG.maxDelay,
    exponentialBase = DEFAULT_RETRY_CONFIG.exponentialBase,
    jitterMin = DEFAULT_RETRY_CONFIG.jitterMin,
    jitterMax = DEFAULT_RETRY_CONFIG.jitterMax,
  } = config;

  const baseDelay = initialDelay * Math.pow(exponentialBase, attempt);
  const jitterFactor = jitterMin + Math.random() * (jitterMax - jitterMin);
  const delayWithJitter = baseDelay + baseDelay * jitterFactor;
  const cappedDelay = Math.min(delayWithJitter, maxDelay);

  if (retryAfter !== undefined) {
    const retryAfterMs = retryAfter * 1000;
    return Math.max(cappedDelay, retryAfterMs);
  }

  return cappedDelay;
}

/**
 * Determines whether a request should be retried.
 *
 * Returns `true` when the attempt count is below `maxRetries` and the failure
 * is either a connection error or a retryable HTTP status code (429, 5xx).
 *
 * @param attempt - The zero-based retry attempt number.
 * @param maxRetries - The maximum number of retries allowed.
 * @param statusCode - The HTTP status code, if available.
 * @param isConnectionError - Whether the failure was a connection error.
 * @returns `true` if the request should be retried.
 */
export function shouldRetry(
  attempt: number,
  maxRetries: number,
  statusCode?: number,
  isConnectionError: boolean = false,
): boolean {
  if (attempt >= maxRetries) {
    return false;
  }

  if (isConnectionError) {
    return true;
  }

  if (statusCode !== undefined) {
    return (RETRYABLE_STATUS_CODES as readonly number[]).includes(statusCode);
  }

  return false;
}

/**
 * Error codes that only occur before the request is sent. An allowlist: others,
 * such as `ECONNRESET`, can also occur afterwards.
 */
const NOT_SENT_CODES: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

/** Codes that prove the same only when the system call that failed is `connect`. */
const NOT_SENT_CONNECT_CODES: ReadonlySet<unknown> = new Set(['ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT']);

/**
 * Returns `true` only when the error proves that the request never reached the
 * server (DNS failure, refused connection, unreachable host, connect timeout). Anything else,
 * including an unknown error, returns `false`.
 *
 * `fetch` reports a generic `TypeError` with the real error in `cause`, which
 * is an `AggregateError` when it tried several addresses.
 *
 * @internal
 */
export function wasNeverSent(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code, syscall, cause, errors } = error as Error & Record<'code' | 'syscall' | 'errors', unknown>;
  if (Array.isArray(errors) && errors.length > 0) return errors.every(wasNeverSent);
  if (syscall === 'connect' && NOT_SENT_CONNECT_CODES.has(code)) return true;
  return NOT_SENT_CODES.has(code) || (cause !== error && wasNeverSent(cause));
}

/**
 * Determines whether a request that starts billable work should be retried.
 *
 * Only when the server did not start the work: it was never reached, or it
 * answered 429 or 503. After a timeout, a dropped connection or any other 5xx
 * the server may still be processing, and a retry could be billed again.
 *
 * @internal
 */
export function shouldRetryBillable(
  attempt: number,
  maxRetries: number,
  failure: { statusCode: number } | { error: unknown },
): boolean {
  if (attempt >= maxRetries) return false;
  return 'statusCode' in failure
    ? (BILLABLE_RETRYABLE_STATUS_CODES as readonly number[]).includes(failure.statusCode)
    : wasNeverSent(failure.error);
}
