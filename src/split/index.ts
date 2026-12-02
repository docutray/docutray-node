/**
 * `docutray/split`: crop each segment of a split into its own file, ready for
 * `client.convert`.
 *
 * Node.js only. Cropping needs the optional peer dependencies `pdf-lib` and
 * `pdfjs-dist` (5.x, which brings its own `@napi-rs/canvas`):
 *
 * ```bash
 * npm install pdf-lib pdfjs-dist@^5.4
 * ```
 *
 * `expandBox()` and `segmentPieces()` need none of them, and neither does a
 * segment of an image that covers the whole image. The dependencies are loaded
 * the first time a crop needs them; when they are missing, `cropSegment()`
 * rejects with a {@link DocuTrayError} that says what to install.
 *
 * @example
 * ```ts
 * import DocuTray from 'docutray';
 * import { cropSegment } from 'docutray/split';
 *
 * const file = fs.readFileSync('bundle.pdf');
 * const split = await (await client.split.create({ file, filename: 'bundle.pdf', documentTypeCodeOptions: ['factura'] })).wait();
 * for (const segment of split.segments ?? []) {
 *   if (segment.document_type.code === 'otro') continue;
 *   const crop = await cropSegment(file, segment, { contentType: 'application/pdf' });
 *   await client.convert.runAsync({ file: crop.content, filename: crop.filename, documentTypeCode: segment.document_type.code });
 * }
 * ```
 *
 * @module
 */
import { createRequire } from 'node:module';
import { DocuTrayError } from '../core/error.js';
import type { SplitBox, SplitSegment } from '../types/split.js';

/** Margin added on each side of a region before cropping: 2 % of the page width and height. */
export const SPLIT_CROP_MARGIN = 0.02;
/** Resolution at which PDF pages are rendered to crop them by region. */
export const SPLIT_RENDER_DPI = 200;

/** What to install for cropping. */
const INSTALL_HINT = 'npm install pdf-lib pdfjs-dist@^5.4';

/**
 * The region plus a margin on each side, kept inside the page (each coordinate
 * clamped to [0, 1]). The boxes of a split are tight; the margin keeps the
 * edges of the paper.
 */
export function expandBox(box: SplitBox, margin: number = SPLIT_CROP_MARGIN): SplitBox {
  return {
    x0: Math.max(0, box.x0 - margin),
    y0: Math.max(0, box.y0 - margin),
    x1: Math.min(1, box.x1 + margin),
    y1: Math.min(1, box.y1 + margin),
  };
}

/** `true` for `{ x0: 0, y0: 0, x1: 1, y1: 1 }`. */
export function isFullPageBox(box: SplitBox): boolean {
  return box.x0 === 0 && box.y0 === 0 && box.x1 === 1 && box.y1 === 1;
}

/** One piece of a segment: a page, and the box to crop from it or `null` for the whole page. */
export interface SegmentPiece {
  page: number;
  box: SplitBox | null;
}

/**
 * What to send for a segment, in order: one piece per region, and the whole
 * page for a page of the segment without a region (Docutray never puts a page
 * without a region in two segments). With `regions: null` every page is whole.
 */
export function segmentPieces(segment: Pick<SplitSegment, 'pages' | 'regions'>): SegmentPiece[] {
  const regions = segment.regions ?? [];
  const pieces: SegmentPiece[] = [];
  for (let page = segment.pages.start; page <= segment.pages.end; page++) {
    const boxes = regions.filter((region) => region.page === page).map((region) => region.box);
    if (boxes.length === 0) pieces.push({ page, box: null });
    for (const box of boxes) pieces.push({ page, box: isFullPageBox(box) ? null : box });
  }
  return pieces;
}

/** Options of {@link cropSegment}. */
export interface CropSegmentOptions {
  /** MIME type of the file. Detected from `filename` or from the bytes when omitted. */
  contentType?: string;
  /** Name of the file, used to detect its type when `contentType` is omitted. */
  filename?: string;
  /** Margin on each side of a region. Defaults to {@link SPLIT_CROP_MARGIN}. */
  margin?: number;
  /** Resolution for rendering PDF pages. Defaults to {@link SPLIT_RENDER_DPI}. */
  dpi?: number;
}

/** The file to convert for a segment. */
export interface CroppedSegment {
  /** The bytes; pass them as `file` to `client.convert`. */
  content: Buffer;
  /** MIME type of `content`. */
  contentType: string;
  /** Extension of `content`, with the dot (`.pdf`, `.png`, ...). */
  extension: string;
  /** `segment-<index>-<code><extension>`. */
  filename: string;
  /**
   * How the segment was produced: `pages` copies the PDF pages (or the image
   * as-is) without rendering; `rendered` renders and crops; `whole-file` sends
   * the file unchanged because it could not be cropped (see `warning`).
   */
  method: 'pages' | 'rendered' | 'whole-file';
  /** Set when the file could not be cropped as asked. */
  warning?: string;
}

/** Bytes of a file. */
export type CropInput = Uint8Array | ArrayBuffer | Blob;

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/webp': '.webp',
  'image/tiff': '.tiff',
};
const BY_EXTENSION: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

/**
 * Crops a segment of a split out of the original file.
 *
 * - **`regions` is `null`, or every region is a whole page:** a PDF gives a new
 *   PDF with the segment's pages, copied without rendering; an image is
 *   returned as-is.
 * - **Otherwise it crops by region**, with the margin: a PDF page is rendered
 *   at `dpi` first; an image is decoded with its EXIF orientation applied. One
 *   region gives a PNG; several pieces give a PDF with one page per piece. A
 *   page without a region goes whole.
 * - **An encrypted PDF** (an owner password only, which Docutray accepts) cannot
 *   be copied by pdf-lib: its pages are rendered instead.
 * - **A TIFF with partial regions** is returned whole with a `warning`:
 *   `@napi-rs/canvas` does not decode TIFF.
 *
 * @param file - The same file that was split.
 * @param segment - A segment from `split.getStatus()` or `wait()`.
 * @param options - Content type, margin and rendering resolution.
 * @throws {@link DocuTrayError} when the file type is unsupported, a page is out
 *   of range, or the optional dependencies are missing.
 */
export async function cropSegment(
  file: CropInput,
  segment: SplitSegment,
  options: CropSegmentOptions = {},
): Promise<CroppedSegment> {
  const bytes = await toBytes(file);
  const contentType = resolveContentType(bytes, options);
  const margin = options.margin ?? SPLIT_CROP_MARGIN;
  const dpi = options.dpi ?? SPLIT_RENDER_DPI;
  const pieces = segmentPieces(segment);
  const isPdf = contentType === 'application/pdf';
  const result = (content: Uint8Array, type: string, method: CroppedSegment['method'], warning?: string): CroppedSegment => {
    const extension = EXTENSIONS[type] ?? '';
    return {
      content: Buffer.from(content.buffer, content.byteOffset, content.byteLength),
      contentType: type,
      extension,
      filename: `segment-${segment.index}-${segment.document_type.code}${extension}`,
      method,
      ...(warning && { warning }),
    };
  };

  if (!isPdf && pieces.some((piece) => piece.page !== 1)) {
    throw new DocuTrayError(`An image has a single page; segment ${segment.index} asks for pages ${segment.pages.start}-${segment.pages.end}`);
  }

  if (pieces.every((piece) => piece.box === null)) {
    if (!isPdf) return result(bytes, contentType, 'pages'); // an image is a single page
    const copied = await copyPdfPages(bytes, pieces.map((piece) => piece.page));
    if (copied) return result(copied, 'application/pdf', 'pages');
    // An encrypted PDF: rendered below.
  }

  if (contentType === 'image/tiff') {
    return result(
      bytes,
      contentType,
      'whole-file',
      `Segment ${segment.index}: TIFF regions are not cropped (@napi-rs/canvas does not decode TIFF); the whole file is returned`,
    );
  }

  // One piece at a time: render (or decode) its page, crop it, encode it and,
  // for a PDF result, embed it before the next one, so a 20-page segment never
  // holds every rendered page in memory.
  const { createCanvas } = loadCanvas();
  const single = pieces.length === 1;
  const pdfLib = single ? null : await loadPdfLib();
  const output = pdfLib ? await pdfLib.PDFDocument.create() : null;
  const source: PageSource = isPdf ? await openPdfForRendering(bytes, dpi) : await imageSource(bytes);
  try {
    if (isPdf) assertPages([...new Set(pieces.map((piece) => piece.page))], source.pageCount);
    let current = null as { page: number; canvas: Canvas } | null;
    for (const { page, box } of pieces) {
      if (current?.page !== page) current = { page, canvas: await source.render(page) };
      const rendered = current.canvas;
      let image = rendered;
      if (box !== null) {
        const { x0, y0, x1, y1 } = expandBox(box, margin);
        const left = Math.round(x0 * rendered.width);
        const top = Math.round(y0 * rendered.height);
        const width = Math.max(1, Math.round(x1 * rendered.width) - left);
        const height = Math.max(1, Math.round(y1 * rendered.height) - top);
        image = createCanvas(width, height);
        image.getContext('2d').drawImage(rendered, left, top, width, height, 0, 0, width, height);
      }
      const png = await image.encode('png');
      if (!output) return result(png, 'image/png', 'rendered');
      const embedded = await output.embedPng(png);
      const width = (image.width * 72) / dpi;
      const height = (image.height * 72) / dpi;
      output.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
    }
  } finally {
    await source.close();
  }
  return result(await output!.save(), 'application/pdf', 'rendered');
}

async function toBytes(file: CropInput): Promise<Uint8Array> {
  if (file instanceof Uint8Array) return file;
  if (file instanceof ArrayBuffer) return new Uint8Array(file);
  if (typeof Blob !== 'undefined' && file instanceof Blob) return new Uint8Array(await file.arrayBuffer());
  throw new DocuTrayError('cropSegment expects the file as a Buffer, Uint8Array, ArrayBuffer or Blob');
}

function resolveContentType(bytes: Uint8Array, options: CropSegmentOptions): string {
  const fromName = options.filename ? BY_EXTENSION[options.filename.slice(options.filename.lastIndexOf('.')).toLowerCase()] : undefined;
  const type = (options.contentType ?? fromName ?? sniffContentType(bytes))?.toLowerCase().split(';')[0]!.trim();
  const normalized = type === 'image/jpg' ? 'image/jpeg' : type;
  if (!normalized || !EXTENSIONS[normalized]) {
    throw new DocuTrayError(
      `Unsupported file type ${normalized ?? '(unknown)'}: cropSegment handles PDF, JPEG, PNG, GIF, BMP, WebP and TIFF`,
    );
  }
  return normalized;
}

/** MIME type from the first bytes of the file, or `undefined`. */
function sniffContentType(bytes: Uint8Array): string | undefined {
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

function missingDependencies(cause: unknown): DocuTrayError {
  const error = new DocuTrayError(
    `docutray/split needs the optional dependencies pdf-lib and pdfjs-dist (5.x) to crop segments: ${INSTALL_HINT}`,
  );
  (error as Error & { cause?: unknown }).cause = cause;
  return error;
}

function withCause(message: string, cause: unknown): DocuTrayError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  const error = new DocuTrayError(`${message}: ${detail}`);
  (error as Error & { cause?: unknown }).cause = cause;
  return error;
}

type PdfLib = typeof import('pdf-lib');
type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type NapiCanvas = typeof import('@napi-rs/canvas');
type Canvas = import('@napi-rs/canvas').Canvas;

/** Pages to crop from: a PDF rendered with pdf.js, or a decoded image (page 1). */
interface PageSource {
  pageCount: number;
  render(page: number): Promise<Canvas>;
  close(): Promise<void>;
}

async function loadPdfLib(): Promise<PdfLib> {
  try {
    return await import('pdf-lib');
  } catch (error) {
    throw missingDependencies(error);
  }
}

/**
 * pdfjs-dist is an optional peer with range `*` (so Yarn PnP and the pnpm
 * virtual store let docutray/split resolve it, and a project that pins
 * pdfjs-dist 4, for example through react-pdf 9, can still install the SDK):
 * its version is checked here instead. Before the canvas, which pdfjs-dist 4
 * does not bring.
 */
function assertPdfjsVersion(): void {
  let version: string;
  try {
    version = (pdfjsRequire()('pdfjs-dist/package.json') as { version: string }).version;
  } catch (error) {
    if (error instanceof DocuTrayError) throw error;
    throw missingDependencies(error);
  }
  if (Number.parseInt(version, 10) < 5) {
    throw new DocuTrayError(
      `docutray/split needs pdfjs-dist 5.x and found ${version} (pdfjs-dist 4 renders with another canvas): ${INSTALL_HINT}`,
    );
  }
}


async function loadPdfjs(): Promise<Pdfjs> {
  assertPdfjsVersion();
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (error) {
    throw withCause('docutray/split could not load pdfjs-dist', error);
  }
}

/**
 * `require` resolved from pdfjs-dist. Built from the file path, not from a
 * `file:` URL, so a path with `#` or `%` still resolves.
 */
function pdfjsRequire(): NodeRequire {
  const own = createRequire(typeof __filename === 'string' ? __filename : import.meta.url);
  try {
    return createRequire(own.resolve('pdfjs-dist/package.json'));
  } catch (error) {
    throw missingDependencies(error);
  }
}

/**
 * The `@napi-rs/canvas` that pdfjs-dist itself loads: resolved from its folder,
 * so the canvases pdf.js renders and the ones cropped here come from the same
 * copy (mixing two versions breaks rendering).
 */
function loadCanvas(): NapiCanvas {
  assertPdfjsVersion();
  const require = pdfjsRequire();
  try {
    return require('@napi-rs/canvas') as NapiCanvas;
  } catch (error) {
    throw withCause(
      'docutray/split could not load @napi-rs/canvas, which pdfjs-dist 5.x installs as an optional dependency ' +
        '(reinstall pdfjs-dist on this platform, without --omit=optional)',
      error,
    );
  }
}

/** A folder of pdfjs-dist, as a path with a trailing slash. */
function pdfjsFolder(name: string): string {
  const packageJson = pdfjsRequire().resolve('pdfjs-dist/package.json');
  return `${packageJson.slice(0, -'package.json'.length)}${name}/`;
}

/**
 * A new PDF with these pages, or `null` when pdf-lib cannot copy them: the PDF
 * is encrypted, or pdf-lib fails to parse or copy it (pdf.js, more tolerant,
 * renders it instead).
 */
async function copyPdfPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array | null> {
  const { PDFDocument } = await loadPdfLib();
  let source: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    return null;
  }
  if (source.isEncrypted) return null; // its pages would be copied still encrypted, unreadable
  assertPages(pages, source.getPageCount());
  try {
    const output = await PDFDocument.create();
    for (const page of await output.copyPages(source, pages.map((page) => page - 1))) output.addPage(page);
    return await output.save();
  } catch {
    return null;
  }
}

/** A PDF opened with pdf.js; each page is rendered as displayed at `dpi`. */
async function openPdfForRendering(bytes: Uint8Array, dpi: number): Promise<PageSource> {
  const { AnnotationMode, getDocument } = await loadPdfjs();
  const { createCanvas } = loadCanvas();
  // pdf.js takes ownership of the buffer it gets: hand it a copy. The asset
  // folders let it render PDFs without embedded fonts, CJK text (CMaps), JPEG
  // 2000 images (wasm) and ICC colors.
  const task = getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: pdfjsFolder('standard_fonts'),
    cMapUrl: pdfjsFolder('cmaps'),
    cMapPacked: true,
    wasmUrl: pdfjsFolder('wasm'),
    iccUrl: pdfjsFolder('iccs'),
    verbosity: 0,
  });
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (error) {
    await task.destroy().catch(() => undefined);
    throw withCause('pdf.js could not open the PDF to render it', error);
  }
  return {
    pageCount: pdf.numPages,
    async render(page) {
      const pdfPage = await pdf.getPage(page);
      const viewport = pdfPage.getViewport({ scale: dpi / 72 });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      await pdfPage.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
        viewport,
        // Draw filled form fields (and other stored annotation values) into the page.
        annotationMode: AnnotationMode.ENABLE_STORAGE,
      }).promise;
      pdfPage.cleanup();
      return canvas;
    },
    close: () => pdf.destroy(),
  };
}

/** An image as displayed (EXIF orientation applied), as page 1. */
async function imageSource(bytes: Uint8Array): Promise<PageSource> {
  const { createCanvas, loadImage } = loadCanvas();
  const image = await loadImage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return {
    pageCount: 1,
    async render() {
      const canvas = createCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas;
    },
    close: async () => undefined,
  };
}

function assertPages(pages: number[], pageCount: number): void {
  const outside = pages.filter((page) => page < 1 || page > pageCount);
  if (outside.length > 0) {
    throw new DocuTrayError(`The file has ${pageCount} pages; the segment asks for page ${outside[0]}. Crop the same file that was split.`);
  }
}
