import { APIResource } from '../resource.js';
import type { APIClient } from '../core/api-client.js';
import { DocuTrayError } from '../core/error.js';
import { waitForCompletion } from '../core/polling.js';
import { prepareFileUploadAsync, prepareUrlUpload, prepareBase64Upload } from '../lib/files.js';
import { isSplitComplete } from '../types/split.js';
import type { SplitEnqueued, SplitParams, SplitStatus } from '../types/split.js';
import type { RequestOptions } from '../core/types.js';
import type { RawResponse } from '../core/raw-response.js';
import type { WaitOptions } from '../core/polling.js';

/** Most candidates a split accepts. */
export const SPLIT_MAX_CANDIDATES = 20;

/**
 * Default `timeout` of split `wait()`, in milliseconds (30 minutes). Much
 * longer than conversions (`POLL_TIMEOUT`): a split of 100 pages runs its
 * 20-page calls one after another, each with a 300 s deadline on the server,
 * plus the queue. A timeout does not cancel the split: resume with
 * `split.wait(splitId)`, never with a second `create()` (billed again).
 */
export const SPLIT_POLL_TIMEOUT = 1_800_000;

/** @internal */
type SplitEnqueuedWithWait = SplitEnqueued & {
  wait: (pollOptions?: WaitOptions<SplitStatus>) => Promise<SplitStatus>;
};

/**
 * Resource for splitting a file that holds several documents into typed
 * segments (page ranges and, in beta, regions).
 *
 * Split is asynchronous only. It does not extract data: crop each segment with
 * `cropSegment()` from `docutray/split` and convert it.
 *
 * Access via {@link DocuTray.split}.
 *
 * @example
 * ```ts
 * const split = await client.split.create({
 *   file: fs.readFileSync('bundle.pdf'),
 *   filename: 'bundle.pdf',
 *   documentTypeCodeOptions: ['factura', 'boleta'],
 * });
 * const result = await split.wait();
 * if (result.status === 'SUCCESS') {
 *   for (const segment of result.segments ?? []) console.log(segment.pages, segment.document_type.code);
 * }
 * ```
 */
export class Split extends APIResource {
  /**
   * Starts a split and returns the queued split with a `wait()` method.
   *
   * @param params - The file and its candidate document types.
   * @param options - Per-request options.
   * @returns The queued split. `wait()` polls until `SUCCESS` or `FAILED` and
   *   resolves with that final status; it does not throw on `FAILED` (check
   *   `status` and `error`). It rejects only on timeout (`APITimeoutError`,
   *   after {@link SPLIT_POLL_TIMEOUT} = 30 minutes by default; the split keeps
   *   running, resume with `wait(splitId)`) or when a
   *   status request fails.
   * @throws {@link DocuTrayError} if no source is given or the candidates are invalid.
   */
  async create(params: SplitParams, options?: Omit<RequestOptions, 'raw'>): Promise<SplitEnqueuedWithWait> {
    const enqueued = (await this._create<SplitEnqueued>(params, options)) as SplitEnqueued;
    return Object.assign(enqueued, {
      wait: (pollOptions?: WaitOptions<SplitStatus>) => this.wait(enqueued.split_id, pollOptions, options),
    });
  }

  /**
   * Retrieves the current status of a split and, on `SUCCESS`, its segments.
   *
   * @param splitId - The `split_id` returned by {@link create}.
   * @param options - Per-request options.
   */
  async getStatus(splitId: string, options?: Omit<RequestOptions, 'raw'>): Promise<SplitStatus> {
    return this._client.get<SplitStatus>(
      `/api/split-async/status/${encodeURIComponent(splitId)}`,
      options,
    ) as Promise<SplitStatus>;
  }

  /**
   * Polls a split until it reaches `SUCCESS` or `FAILED` and resolves with that
   * final status. Useful when the split was started elsewhere (for example from
   * a webhook handler that only has the `split_id`).
   *
   * @param splitId - The `split_id` of the split.
   * @param pollOptions - Polling interval, timeout (default
   *   {@link SPLIT_POLL_TIMEOUT}, 30 minutes) and status callback.
   * @param options - Per-request options for each status request.
   */
  async wait(
    splitId: string,
    pollOptions?: WaitOptions<SplitStatus>,
    options?: Omit<RequestOptions, 'raw'>,
  ): Promise<SplitStatus> {
    return waitForCompletion<SplitStatus>({
      ...pollOptions,
      // After the spread: an explicit `timeout: undefined` keeps the default.
      timeout: pollOptions?.timeout ?? SPLIT_POLL_TIMEOUT,
      getStatus: () => this.getStatus(splitId, options),
      isComplete: isSplitComplete,
    });
  }

  /**
   * Returns a wrapper that provides raw HTTP responses for all methods.
   */
  get withRawResponse(): SplitWithRawResponse {
    return new SplitWithRawResponse(this._create.bind(this), this._client);
  }

  /** @internal */
  protected async _create<T>(params: SplitParams, options?: RequestOptions): Promise<T | RawResponse<T>> {
    const { file, url, base64, contentType, filename, documentMetadata } = params;
    const documentTypeCodeOptions = checkCandidates(params.documentTypeCodeOptions);
    const path = '/api/split-async';

    if (file) {
      if (documentMetadata) assertFlatMetadata(documentMetadata);
      const { formData } = await prepareFileUploadAsync(file, { filename, contentType });
      formData.append('document_type_code_options', JSON.stringify(documentTypeCodeOptions));
      if (documentMetadata) formData.append('document_metadata', JSON.stringify(documentMetadata));
      return this._client.postBillable<T>(path, formData, options, { sync: false });
    }

    const source = url ? prepareUrlUpload(url, contentType) : base64 ? prepareBase64Upload(base64, contentType) : null;
    if (!source) throw new DocuTrayError('Must provide file, url, or base64');
    const body: Record<string, unknown> = { ...source, document_type_code_options: documentTypeCodeOptions };
    if (documentMetadata) body.document_metadata = documentMetadata;
    return this._client.postBillable<T>(path, body, options, { sync: false });
  }
}

/**
 * Checks the candidates before sending: the API would answer 400 anyway, but
 * without spending a request (or uploading the file). Repeats are removed
 * first, as the API counts distinct codes, and the deduplicated list is sent.
 *
 * @internal
 */
function checkCandidates(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new DocuTrayError('Must provide documentTypeCodeOptions with at least one document type code');
  }
  const codes = [...new Set(input as string[])];
  if (codes.length === 0) {
    throw new DocuTrayError('Must provide documentTypeCodeOptions with at least one document type code');
  }
  if (codes.length > SPLIT_MAX_CANDIDATES) {
    throw new DocuTrayError(`documentTypeCodeOptions accepts at most ${SPLIT_MAX_CANDIDATES} codes, got ${codes.length}`);
  }
  if (codes.includes('otro')) {
    throw new DocuTrayError("'otro' is implicit: do not include it in documentTypeCodeOptions");
  }
  return codes;
}

/**
 * With a file upload (multipart) the API accepts only primitive metadata
 * values; nested ones need `url` or `base64`.
 *
 * @internal
 */
function assertFlatMetadata(metadata: Record<string, unknown>): void {
  const nested = Object.entries(metadata)
    .filter(([, value]) => value !== null && typeof value === 'object')
    .map(([key]) => key);
  if (nested.length > 0) {
    throw new DocuTrayError(
      `With a file upload, documentMetadata values must be strings, numbers, booleans or null (nested: ${nested.join(', ')}). Send nested metadata with url or base64.`,
    );
  }
}

/** @internal */
type SplitCreateFn = <T>(params: SplitParams, options?: RequestOptions) => Promise<T | RawResponse<T>>;

/** @internal */
class SplitWithRawResponse {
  private _create: SplitCreateFn;
  private _client: APIClient;

  constructor(create: SplitCreateFn, client: APIClient) {
    this._create = create;
    this._client = client;
  }

  async create(params: SplitParams, options?: Omit<RequestOptions, 'raw'>): Promise<RawResponse<SplitEnqueued>> {
    return this._create<SplitEnqueued>(params, { ...options, raw: true }) as Promise<RawResponse<SplitEnqueued>>;
  }

  async getStatus(splitId: string, options?: Omit<RequestOptions, 'raw'>): Promise<RawResponse<SplitStatus>> {
    return this._client.get<SplitStatus>(
      `/api/split-async/status/${encodeURIComponent(splitId)}`,
      { ...options, raw: true },
    ) as Promise<RawResponse<SplitStatus>>;
  }
}
