import type { DSLDiagnostic } from '../types/validation.js';

/** @internal */
function parseNumericHeader(value: string | null): number | undefined {
  if (value === null) return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Base error class for all DocuTray SDK errors.
 */
export class DocuTrayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocuTrayError';
  }
}

/**
 * Thrown when the SDK cannot establish a connection to the API.
 */
export class APIConnectionError extends DocuTrayError {
  /** The underlying error that caused the connection failure. */
  readonly cause: unknown;

  constructor(message: string, { cause }: { cause?: unknown } = {}) {
    super(message);
    this.name = 'APIConnectionError';
    this.cause = cause;
  }
}

/**
 * Thrown when a request exceeds the configured timeout or is aborted.
 *
 * It does not cancel the work on the server. After a timeout in `convert`,
 * `identify`, `split.create()` or `steps.runAsync()` the document may still be
 * processed, and sending it again can be billed again.
 */
export class APITimeoutError extends APIConnectionError {
  constructor(message: string = 'Request timed out', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'APITimeoutError';
  }
}

/**
 * Thrown when the API returns a non-success HTTP status code.
 *
 * Use the {@link APIError.generate} factory to create status-specific subclasses
 * (e.g. {@link BadRequestError}, {@link AuthenticationError}).
 */
export class APIError extends DocuTrayError {
  /** The HTTP status code from the API response. */
  readonly statusCode: number;
  /** The `x-request-id` header from the API response, if present. */
  readonly requestId: string | undefined;
  /** The parsed response body. */
  readonly body: unknown;
  /** The raw response headers. */
  readonly headers: Headers;

  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(message);
    this.name = 'APIError';
    this.statusCode = statusCode;
    this.body = body;
    this.headers = headers;
    this.requestId = headers.get('x-request-id') ?? undefined;
  }

  /**
   * Creates a status-specific error subclass based on the HTTP status code.
   *
   * @param statusCode - The HTTP status code.
   * @param body - The parsed response body.
   * @param message - The error message.
   * @param headers - The response headers.
   * @returns A specific error subclass (e.g. {@link RateLimitError} for 429).
   */
  static generate(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ): APIError {
    switch (statusCode) {
      case 400: {
        const diagnostics = parseDSLDiagnostics(body);
        if (diagnostics) {
          return new DSLValidationError(statusCode, body, message, headers, diagnostics);
        }
        return new BadRequestError(statusCode, body, message, headers);
      }
      case 401:
        return new AuthenticationError(statusCode, body, message, headers);
      case 402:
        return new QuotaExceededError(statusCode, body, message, headers);
      case 403:
        return new PermissionDeniedError(statusCode, body, message, headers);
      case 404:
        return new NotFoundError(statusCode, body, message, headers);
      case 409:
        return new ConflictError(statusCode, body, message, headers);
      case 422:
        return new UnprocessableEntityError(statusCode, body, message, headers);
      case 429:
        return new RateLimitError(statusCode, body, message, headers);
      default:
        if (statusCode >= 500) {
          return new InternalServerError(statusCode, body, message, headers);
        }
        return new APIError(statusCode, body, message, headers);
    }
  }
}

/**
 * Thrown on HTTP 400 Bad Request responses.
 */
export class BadRequestError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'BadRequestError';
  }
}

/**
 * Thrown on HTTP 400 responses when DSL rules fail to compile (on
 * `documentTypes.create()`, `update()` or a `validate()` dry-run).
 *
 * `diagnostics` lists each problem with its 1-based line and column. Messages
 * are written in Spanish by the API. Nothing is saved when this is thrown.
 *
 * @example
 * ```ts
 * try {
 *   await client.documentTypes.update(id, { dslRules });
 * } catch (error) {
 *   if (error instanceof DSLValidationError) {
 *     for (const d of error.diagnostics) console.log(`${d.line}:${d.column} ${d.message}`);
 *   }
 * }
 * ```
 */
export class DSLValidationError extends BadRequestError {
  /** Compilation problems, ordered by position. */
  readonly diagnostics: DSLDiagnostic[];

  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
    diagnostics: DSLDiagnostic[],
  ) {
    super(statusCode, body, message, headers);
    this.name = 'DSLValidationError';
    this.diagnostics = diagnostics;
  }
}

/**
 * Returns the DSL diagnostics of a 400 body (`{ error, errors: [{ line, column, message }] }`),
 * or `undefined` when the body is not a DSL compilation error.
 *
 * @internal
 */
function parseDSLDiagnostics(body: unknown): DSLDiagnostic[] | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const errors = (body as Record<string, unknown>).errors;
  if (!Array.isArray(errors) || errors.length === 0) return undefined;
  const isDiagnostic = (entry: unknown): entry is DSLDiagnostic =>
    typeof entry === 'object' && entry !== null
    && typeof (entry as DSLDiagnostic).line === 'number'
    && typeof (entry as DSLDiagnostic).column === 'number'
    && typeof (entry as DSLDiagnostic).message === 'string';
  if (!errors.every(isDiagnostic)) return undefined;
  return errors.map(({ line, column, message }) => ({ line, column, message }));
}

/**
 * Thrown on HTTP 401 Unauthorized responses (invalid or missing API key).
 */
export class AuthenticationError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'AuthenticationError';
  }
}

/**
 * Thrown on HTTP 402 Payment Required responses: the organization has used up
 * its monthly page quota. Not to be confused with {@link RateLimitError} (429),
 * which goes away after a short wait. It is never retried.
 *
 * @example
 * ```ts
 * try {
 *   await client.convert.run({ file, documentTypeCode: 'invoice' });
 * } catch (error) {
 *   if (error instanceof QuotaExceededError) {
 *     console.error(`${error.used} of ${error.quota} pages used, resets on ${error.resetDate}`);
 *   }
 * }
 * ```
 */
export class QuotaExceededError extends APIError {
  /** The `error` text of the response body. */
  readonly error: string | undefined;
  /** Pages included in the monthly quota. */
  readonly quota: number | undefined;
  /** Pages used in the current period. */
  readonly used: number | undefined;
  /** ISO 8601 date when the quota resets. */
  readonly resetDate: string | undefined;

  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'QuotaExceededError';

    const info = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    this.error = typeof info.error === 'string' ? info.error : undefined;
    this.quota = typeof info.quota === 'number' ? info.quota : undefined;
    this.used = typeof info.used === 'number' ? info.used : undefined;
    this.resetDate = typeof info.resetDate === 'string' ? info.resetDate : undefined;
  }
}

/**
 * Thrown on HTTP 403 Forbidden responses (insufficient permissions).
 */
export class PermissionDeniedError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'PermissionDeniedError';
  }
}

/**
 * Thrown on HTTP 404 Not Found responses.
 */
export class NotFoundError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'NotFoundError';
  }
}

/**
 * Thrown on HTTP 409 Conflict responses.
 */
export class ConflictError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'ConflictError';
  }
}

/**
 * Thrown on HTTP 422 Unprocessable Entity responses (validation errors).
 */
export class UnprocessableEntityError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'UnprocessableEntityError';
  }
}

/**
 * Thrown on HTTP 429 Too Many Requests responses.
 *
 * Includes rate-limit metadata extracted from response headers.
 */
export class RateLimitError extends APIError {
  /** Seconds to wait before retrying, from the `Retry-After` header. */
  readonly retryAfter: number | undefined;
  /** The type of rate limit that was hit (e.g. `requests`, `tokens`). */
  readonly limitType: string | undefined;
  /** The maximum number of requests allowed in the current window. */
  readonly limit: number | undefined;
  /** The number of requests remaining in the current window. */
  readonly remaining: number | undefined;
  /** The time when the current rate-limit window resets. */
  readonly resetTime: Date | undefined;

  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'RateLimitError';

    this.retryAfter = parseNumericHeader(headers.get('retry-after'));
    this.limitType = headers.get('x-ratelimit-limit-type') ?? undefined;
    this.limit = parseNumericHeader(headers.get('x-ratelimit-limit'));
    this.remaining = parseNumericHeader(headers.get('x-ratelimit-remaining'));

    const resetSeconds = parseNumericHeader(headers.get('x-ratelimit-reset'));
    this.resetTime = resetSeconds !== undefined ? new Date(resetSeconds * 1000) : undefined;
  }
}

/**
 * Thrown on HTTP 5xx Internal Server Error responses.
 */
export class InternalServerError extends APIError {
  constructor(
    statusCode: number,
    body: unknown,
    message: string,
    headers: Headers,
  ) {
    super(statusCode, body, message, headers);
    this.name = 'InternalServerError';
  }
}
