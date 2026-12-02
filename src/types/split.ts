import type { FileInput } from '../core/types.js';
import type { ImageContentType } from './shared.js';

/**
 * Possible statuses of a split. A split ends in `SUCCESS` or `FAILED`
 * (not `ERROR`, unlike conversions).
 */
export type SplitStatusType = 'ENQUEUED' | 'PROCESSING' | 'SUCCESS' | 'FAILED';

/** Confidence of a segment: the lowest among its parts. */
export type SplitConfidenceLevel = 'high' | 'medium' | 'low';

/**
 * A box on a page as displayed (PDF rotation and crop box applied, EXIF
 * orientation applied to images), with coordinates from 0 to 1 and the origin
 * at the top-left corner. It has no margin: add one before cropping
 * (`expandBox()` in `docutray/split`).
 */
export interface SplitBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** **Beta.** One part of a segment on one page. */
export interface SplitRegion {
  /** 1-based page number. */
  page: number;
  /** Where the part is on the page. A whole page is `{ x0: 0, y0: 0, x1: 1, y1: 1 }`. */
  box: SplitBox;
}

/** The document type of a segment. */
export interface SplitSegmentDocumentType {
  /** One of the candidates sent with the split, or `'otro'` for pages that match none. */
  code: string;
  /** Name of the document type. */
  name: string;
  /** The lowest confidence among the parts of the segment. */
  confidence_level: SplitConfidenceLevel;
  /** Why a new document starts where the segment starts. May be `null`. */
  evidence: string | null;
}

/**
 * One document found in the file. Segments follow the file in order and cover
 * every page; two consecutive segments can share their border page.
 */
export interface SplitSegment {
  /** Position of the segment, starting at 0. */
  index: number;
  document_type: SplitSegmentDocumentType;
  /** First and last page, 1-based and inclusive. */
  pages: { start: number; end: number };
  /**
   * **Beta.** Where the segment is on each of its pages, in reading order, or
   * `null` when no location is known. A page of `pages` without a region is
   * never shared with another segment: send it whole.
   */
  regions: SplitRegion[] | null;
  flags: {
    /**
     * `true` when a page of the segment has more than one part (more than one
     * region): parts of other documents, or several parts of this same
     * document, such as the front and back of an ID card on one page.
     */
    multiple_documents_on_page: boolean;
  };
}

/** Response of `split.create()`: the split was queued. */
export interface SplitEnqueued {
  /** Identifier of the split; pass it to `split.getStatus()`. */
  split_id: string;
  /** Absolute URL of the status endpoint. */
  status_url: string;
  /** Always `ENQUEUED`. */
  status: 'ENQUEUED';
}

/** Status of a split (`split.getStatus()`). */
export interface SplitStatus {
  split_id: string;
  status: SplitStatusType;
  /** Pages of the file (`null` if it was never counted). */
  page_count: number | null;
  /** The candidates sent with the split (without the implicit `otro`). */
  document_type_code_options: string[];
  /** The `documentMetadata` sent with the split, as-is. */
  document_metadata: Record<string, unknown> | null;
  request_timestamp: string;
  /** Present when the status is `SUCCESS` or `FAILED` (`null` if not recorded). */
  response_timestamp?: string | null;
  /** Present when the status is `SUCCESS`. */
  segments?: SplitSegment[];
  /** Present when the status is `FAILED` (`null` if no message was recorded). */
  error?: string | null;
}

/**
 * Parameters for starting a split.
 *
 * Provide exactly one of `file`, `url`, or `base64` as the source. PDFs up to
 * 100 pages and single-page images (JPEG, PNG, GIF, BMP, WebP, TIFF).
 */
export interface SplitParams {
  /** A file to upload via multipart form. */
  file?: FileInput;
  /** A public URL of the file. */
  url?: string;
  /** A base64-encoded file (a data URI is accepted). */
  base64?: string;
  /** MIME type hint for the file. */
  contentType?: ImageContentType;
  /** Filename hint for content type detection. */
  filename?: string;
  /**
   * 1 to 20 distinct candidate document type codes your organization can use
   * (repeats are removed before sending). Do not include `'otro'`: it is
   * always a candidate.
   */
  documentTypeCodeOptions: string[];
  /**
   * A JSON object returned as-is in the status and in the `SPLIT_*` webhooks,
   * up to 64 KB serialized. The key `_split` is reserved. With `file`
   * (multipart) its values must be strings, numbers, booleans or `null`;
   * nested values need `url` or `base64`.
   */
  documentMetadata?: Record<string, unknown>;
}

/** Returns `true` if the split reached a final status (`SUCCESS` or `FAILED`). */
export function isSplitComplete(
  status: SplitStatus,
): status is SplitStatus & { status: 'SUCCESS' | 'FAILED' } {
  return status.status === 'SUCCESS' || status.status === 'FAILED';
}

/** Returns `true` if the split succeeded (its `segments` are present). */
export function isSplitSuccess(
  status: SplitStatus,
): status is SplitStatus & { status: 'SUCCESS'; segments: SplitSegment[] } {
  return status.status === 'SUCCESS';
}

/** Returns `true` if the split failed. Its `error` is usually set, but can be `null`. */
export function isSplitFailed(status: SplitStatus): status is SplitStatus & { status: 'FAILED' } {
  return status.status === 'FAILED';
}
