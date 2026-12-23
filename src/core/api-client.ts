import { VERSION } from '../lib/version.js';
import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT,
  DEFAULT_SYNC_TIMEOUT,
  DEFAULT_MAX_RETRIES,
} from '../lib/constants.js';
import { sleep } from '../lib/utils.js';
import type { ClientOptions, RequestOptions } from './types.js';
import {
  APIError,
  APIConnectionError,
  APITimeoutError,
} from './error.js';
import { calculateRetryDelay, shouldRetry, shouldRetryBillable, wasNeverSent } from './retry.js';
import { RawResponse } from './raw-response.js';

/**
 * How the client treats a request that starts billable work.
 *
 * @internal
 */
export interface BillableRequest {
  /** `true` when the response carries the result, so it can take minutes. */
  sync: boolean;
}

/** @internal */
const BILLING_NOTE =
  'The server may still be processing the document: sending it again can be billed again.';

/**
 * Low-level HTTP client that handles authentication, retries, and error mapping.
 *
 * Most users should use the high-level {@link DocuTray} class instead of
 * interacting with `APIClient` directly.
 */
export class APIClient {
  /** The API key used for authentication. */
  readonly apiKey: string;
  /** The base URL for all API requests. */
  readonly baseURL: string;
  /** Default request timeout in milliseconds. */
  readonly timeout: number;
  /** Default maximum number of retry attempts. */
  readonly maxRetries: number;
  /** @internal Whether the caller chose the timeout, even if it equals the default. */
  private readonly _hasExplicitTimeout: boolean;
  /** @internal */
  private readonly _fetch: typeof globalThis.fetch;

  /**
   * @param options - Client configuration including API key, base URL, timeout, and retries.
   */
  constructor(options: ClientOptions) {
    this.apiKey = options.apiKey;
    this.baseURL = (options.baseURL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT;
    this._hasExplicitTimeout = options.timeout !== undefined;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this._fetch = options.fetch ?? globalThis.fetch;
  }

  /** @internal */
  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.apiKey}`,
      'User-Agent': `docutray-node/${VERSION}`,
      ...extra,
    };
  }

  /** @internal */
  private buildURL(path: string, query?: Record<string, string | number | boolean | undefined>): string {
    const url = new URL(`${this.baseURL}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  /**
   * Sends an HTTP request with automatic retries and error handling.
   *
   * It retries any method after a timeout or a 5xx. The billable methods of the
   * resources (such as `convert.run()`) do not, so prefer them.
   *
   * @param method - HTTP method (GET, POST, PUT, PATCH, DELETE).
   * @param path - API path relative to the base URL.
   * @param body - Request body. `FormData` is sent as multipart; other values are JSON-serialized.
   * @param options - Per-request options.
   * @returns The parsed response body, or a {@link RawResponse} when `options.raw` is `true`.
   * @throws {@link APIError} on non-retryable HTTP errors.
   * @throws {@link APITimeoutError} when the request times out.
   * @throws {@link APIConnectionError} on network failures.
   */
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<T | RawResponse<T>> {
    return this._request<T>(method, path, body, options);
  }

  /**
   * Sends a POST request that starts billable work (conversion, identification,
   * split or step). It is retried only when the server did not start the work.
   *
   * @internal
   */
  async postBillable<T>(
    path: string,
    body: unknown,
    options: RequestOptions | undefined,
    billable: BillableRequest,
  ): Promise<T | RawResponse<T>> {
    return this._request<T>('POST', path, body, options ?? {}, billable);
  }

  /** @internal */
  private async _request<T>(
    method: string,
    path: string,
    body: unknown,
    options: RequestOptions,
    billable?: BillableRequest,
  ): Promise<T | RawResponse<T>> {
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const defaultTimeout = billable?.sync && !this._hasExplicitTimeout ? DEFAULT_SYNC_TIMEOUT : this.timeout;
    const timeout = options.timeout ?? defaultTimeout;
    const billingNote = billable ? `. ${BILLING_NOTE}` : '';
    const url = this.buildURL(path, options.query);
    const headers = this.buildHeaders(options.headers);

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      // Bail immediately if the caller already aborted
      if (options.signal?.aborted) {
        throw new APITimeoutError(
          `Request to ${method} ${path} was aborted`,
        );
      }

      const startedAt = Date.now();
      const controller = new AbortController();
      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout);

      // Forward caller's abort signal, storing the handler for cleanup
      let onSignalAbort: (() => void) | undefined;
      if (options.signal) {
        onSignalAbort = () => controller.abort();
        options.signal.addEventListener('abort', onSignalAbort, { once: true });
      }

      try {
        const fetchOptions: globalThis.RequestInit = {
          method,
          headers,
          signal: controller.signal,
        };

        if (body !== undefined && method !== 'GET') {
          if (body instanceof FormData) {
            fetchOptions.body = body;
            delete (fetchOptions.headers as Record<string, string>)['Content-Type'];
            delete (fetchOptions.headers as Record<string, string>)['content-type'];
          } else {
            (fetchOptions.headers as Record<string, string>)['Content-Type'] = 'application/json';
            fetchOptions.body = JSON.stringify(body);
          }
        }

        const response = await this._fetch(url, fetchOptions);
        clearTimeout(timeoutId);
        if (onSignalAbort && options.signal) {
          options.signal.removeEventListener('abort', onSignalAbort);
        }

        if (response.ok) {
          if (options.raw) {
            return new RawResponse<T>(response);
          }
          const contentType = response.headers.get('content-type') ?? '';
          if (contentType.includes('application/json')) {
            return (await response.json()) as T;
          }
          return (await response.text()) as T;
        }

        let errorBody: unknown;
        try {
          errorBody = await response.json();
        } catch {
          errorBody = await response.text().catch(() => null);
        }

        let errorMessage =
          extractErrorMessage(errorBody) ?? `Request failed with status ${response.status}`;
        // A proxy that stopped waiting: the server may still be working
        if (billable && (response.status === 502 || response.status === 504)) {
          errorMessage = errorMessage.replace(/\.$/, '') + billingNote;
        }

        const apiError = APIError.generate(
          response.status,
          errorBody,
          errorMessage,
          response.headers,
        );

        const retry = billable
          ? shouldRetryBillable(attempt, maxRetries, { statusCode: response.status })
          : shouldRetry(attempt, maxRetries, response.status);
        if (retry) {
          const retryAfterHeader = response.headers.get('retry-after');
          const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
          const delay = calculateRetryDelay(attempt, {}, retryAfter);
          lastError = apiError;
          await sleep(delay);
          continue;
        }

        throw apiError;
      } catch (error) {
        clearTimeout(timeoutId);
        if (onSignalAbort && options.signal) {
          options.signal.removeEventListener('abort', onSignalAbort);
        }

        if (error instanceof APIError) {
          throw error;
        }

        if (error instanceof Error && error.name === 'AbortError') {
          // User-initiated cancellation: throw immediately, don't retry
          if (!timedOut) {
            throw new APITimeoutError(
              `Request to ${method} ${path} was aborted${billingNote}`,
            );
          }

          // Internal timeout: may retry
          const timeoutError = new APITimeoutError(
            `Request to ${method} ${path} timed out after ${timeout}ms${billingNote}`,
          );
          if (!billable && shouldRetry(attempt, maxRetries, undefined, true)) {
            lastError = timeoutError;
            const delay = calculateRetryDelay(attempt);
            await sleep(delay);
            continue;
          }
          throw timeoutError;
        }

        // fetch has its own limits, which can be shorter than `timeout`
        const connectionError = isFetchTimeout(error)
          ? new APITimeoutError(
            `Request to ${method} ${path} timed out after ${Date.now() - startedAt}ms: fetch has its own limit, shorter than the configured timeout${billingNote}`,
            { cause: error },
          )
          : new APIConnectionError(
            `Connection error: ${error instanceof Error ? error.message : String(error)}${wasNeverSent(error) ? '' : billingNote}`,
            { cause: error },
          );

        const retry = billable
          ? shouldRetryBillable(attempt, maxRetries, { error })
          : shouldRetry(attempt, maxRetries, undefined, true);
        if (retry) {
          lastError = connectionError;
          const delay = calculateRetryDelay(attempt);
          await sleep(delay);
          continue;
        }

        throw connectionError;
      }
    }

    throw lastError ?? new APIConnectionError('Request failed after all retries');
  }

  /**
   * Sends a GET request.
   *
   * @param path - API path.
   * @param options - Per-request options.
   */
  async get<T>(path: string, options?: RequestOptions): Promise<T | RawResponse<T>> {
    return this.request<T>('GET', path, undefined, options);
  }

  /**
   * Sends a POST request.
   *
   * @param path - API path.
   * @param body - Request body.
   * @param options - Per-request options.
   */
  async post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T | RawResponse<T>> {
    return this.request<T>('POST', path, body, options);
  }

  /**
   * Sends a PUT request.
   *
   * @param path - API path.
   * @param body - Request body.
   * @param options - Per-request options.
   */
  async put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T | RawResponse<T>> {
    return this.request<T>('PUT', path, body, options);
  }

  /**
   * Sends a PATCH request.
   *
   * @param path - API path.
   * @param body - Request body.
   * @param options - Per-request options.
   */
  async patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T | RawResponse<T>> {
    return this.request<T>('PATCH', path, body, options);
  }

  /**
   * Sends a DELETE request.
   *
   * @param path - API path.
   * @param options - Per-request options.
   */
  async delete<T>(path: string, options?: RequestOptions): Promise<T | RawResponse<T>> {
    return this.request<T>('DELETE', path, undefined, options);
  }
}

/**
 * Whether `fetch` gave up waiting for the response. Node.js' built-in `fetch`
 * does so after 5 minutes without response headers or between body chunks.
 *
 * @internal
 */
function isFetchTimeout(error: unknown): boolean {
  const code = ((error as { cause?: unknown } | null)?.cause as { code?: unknown } | null | undefined)?.code;
  return code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT';
}

/**
 * Reads the error message from an API error body: `message`, or the `error`
 * string the DocuTray API uses.
 *
 * @internal
 */
function extractErrorMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record.message === 'string') return record.message;
  return typeof record.error === 'string' ? record.error : undefined;
}
