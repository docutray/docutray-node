import type { FileInput, FileWithMetadata } from '../core/types.js';

/** @internal */
const EXTENSION_TO_CONTENT_TYPE: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
};

/** @internal */
const DEFAULT_CONTENT_TYPE = 'application/pdf';
/** @internal */
const DEFAULT_FILENAME = 'document';
/** @internal */
const UPLOAD_FIELD_NAME = 'image';

/**
 * Result of preparing a file for multipart upload.
 */
export interface FileUpload {
  /** The `FormData` ready to send as a request body. */
  formData: FormData;
  /** The detected or provided MIME type. */
  contentType: string;
}

/**
 * JSON body shape for URL-based document uploads.
 */
export interface UrlUploadBody {
  /** The URL pointing to the document. */
  image_url: string;
  /** Optional MIME type hint. */
  image_content_type?: string;
}

/**
 * JSON body shape for base64-encoded document uploads.
 */
export interface Base64UploadBody {
  /** The raw base64-encoded document content (without data-URI prefix). */
  image_base64: string;
  /** Optional MIME type hint. */
  image_content_type?: string;
}

/**
 * Detects the MIME content type from a filename extension.
 *
 * @param filename - The filename to inspect.
 * @returns The detected MIME type, or `application/octet-stream` if unknown.
 */
export function detectContentType(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1) {
    return 'application/octet-stream';
  }
  const ext = filename.slice(dotIndex).toLowerCase();
  return EXTENSION_TO_CONTENT_TYPE[ext] ?? 'application/octet-stream';
}

/**
 * Detects the MIME type of a supported document from its first bytes.
 *
 * @internal
 */
export function sniffContentType(bytes: Uint8Array): string | undefined {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === 'II*\0' || ascii(0, 4) === 'MM\0*') return 'image/tiff';
  return undefined;
}

/** Bytes that {@link sniffContentType} needs. */
const SNIFF_LENGTH = 12;

/** @internal */
const CONTENT_TYPE_TO_EXTENSION: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/webp': '.webp',
  'image/tiff': '.tiff',
};

/**
 * Filename and content type of raw bytes. Without either one, the type is
 * detected from the bytes and the default filename gets its extension.
 *
 * @internal
 */
function describeBytes(
  bytes: Uint8Array,
  options?: { filename?: string; contentType?: string },
): { filename: string; contentType: string } {
  const { filename, contentType } = options ?? {};
  if (!filename && !contentType) {
    const detected = sniffContentType(bytes);
    if (detected) {
      return { filename: `${DEFAULT_FILENAME}${CONTENT_TYPE_TO_EXTENSION[detected]}`, contentType: detected };
    }
  }
  return {
    filename: filename ?? DEFAULT_FILENAME,
    contentType: contentType ?? (filename ? detectContentType(filename) : DEFAULT_CONTENT_TYPE),
  };
}

/** @internal */
function isFileWithMetadata(file: FileInput): file is FileWithMetadata {
  return (
    typeof file === 'object' &&
    file !== null &&
    'content' in file &&
    'filename' in file
  );
}

/**
 * Prepares a {@link FileInput} for multipart form upload.
 *
 * @param file - The file to upload (Blob, Buffer, ArrayBuffer, or FileWithMetadata).
 * @param options - Optional filename and content type overrides.
 * @returns A {@link FileUpload} with the `FormData` and detected content type.
 */
export function prepareFileUpload(
  file: FileInput,
  options?: { filename?: string; contentType?: string },
): FileUpload {
  let blob: Blob;
  let filename: string;
  let contentType: string;

  if (isFileWithMetadata(file)) {
    filename = file.filename;
    contentType = file.contentType ?? detectContentType(file.filename);
    blob = Buffer.isBuffer(file.content)
      ? new Blob([new Uint8Array(file.content)], { type: contentType })
      : new Blob([file.content], { type: contentType });
  } else if (Buffer.isBuffer(file)) {
    ({ filename, contentType } = describeBytes(file, options));
    blob = new Blob([new Uint8Array(file)], { type: contentType });
  } else if (file instanceof ArrayBuffer) {
    ({ filename, contentType } = describeBytes(new Uint8Array(file), options));
    blob = new Blob([file], { type: contentType });
  } else {
    // Blob or File
    const fileObj = file as { name?: unknown; type?: unknown };
    const inferredName = typeof fileObj.name === 'string' && fileObj.name ? fileObj.name : undefined;
    const inferredType = typeof fileObj.type === 'string' && fileObj.type ? fileObj.type : undefined;

    filename = options?.filename ?? inferredName ?? DEFAULT_FILENAME;
    contentType = options?.contentType
      ?? (options?.filename
        ? detectContentType(options.filename)
        : inferredType ?? (inferredName ? detectContentType(inferredName) : DEFAULT_CONTENT_TYPE));
    blob = new Blob([file], { type: contentType });
  }

  const formData = new FormData();
  formData.append(UPLOAD_FIELD_NAME, blob, filename);

  return { formData, contentType };
}

/**
 * Like {@link prepareFileUpload}, but also detects the type of a `Blob` without
 * name or type, whose bytes can only be read asynchronously.
 *
 * @internal
 */
export async function prepareFileUploadAsync(
  file: FileInput,
  options?: { filename?: string; contentType?: string },
): Promise<FileUpload> {
  if (file instanceof Blob && !file.type && !(file as { name?: string }).name && !options?.filename && !options?.contentType) {
    const head = new Uint8Array(await file.slice(0, SNIFF_LENGTH).arrayBuffer());
    return prepareFileUpload(file, describeBytes(head));
  }
  return prepareFileUpload(file, options);
}

/**
 * Prepares a URL-based upload body.
 *
 * @param url - The document URL.
 * @param contentType - Optional MIME type hint.
 * @returns A {@link UrlUploadBody} ready for JSON serialization.
 */
export function prepareUrlUpload(
  url: string,
  contentType?: string,
): UrlUploadBody {
  const body: UrlUploadBody = { image_url: url };
  if (contentType) {
    body.image_content_type = contentType;
  }
  return body;
}

/** @internal */
const DATA_URI_REGEX = /^data:([^;]+);base64,/;

/**
 * Prepares a base64-encoded upload body, stripping data-URI prefixes if present.
 *
 * The API needs the MIME type of prefix-less base64, so a data URI's type is
 * sent as `image_content_type` once the prefix is stripped.
 *
 * @param base64 - The base64 string, optionally with a `data:...;base64,` prefix.
 * @param contentType - Optional MIME type hint (the data-URI type takes precedence).
 * @returns A {@link Base64UploadBody} ready for JSON serialization.
 */
export function prepareBase64Upload(
  base64: string,
  contentType?: string,
): Base64UploadBody {
  const dataUri = DATA_URI_REGEX.exec(base64);

  const body: Base64UploadBody = {
    image_base64: dataUri ? base64.slice(dataUri[0].length) : base64,
  };

  const type = dataUri ? dataUri[1] : contentType;
  if (type) {
    body.image_content_type = type;
  }

  return body;
}
