import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { cropSegment, expandBox, segmentPieces, SPLIT_RENDER_DPI } from '../../src/split/index.js';
import { DocuTrayError } from '../../src/core/error.js';
import type { SplitRegion, SplitSegment } from '../../src/types/split.js';

// The same @napi-rs/canvas that pdf.js loads (and that the helper uses).
const pdfjsRequire = createRequire(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const { createCanvas, loadImage } = pdfjsRequire('@napi-rs/canvas') as typeof import('@napi-rs/canvas');

const FIXTURES = new URL('../fixtures/split/', import.meta.url);
const A4 = { width: 595.28, height: 841.89 };
const px = (points: number) => (points * SPLIT_RENDER_DPI) / 72;

function segment(pages: [number, number], regions: SplitRegion[] | null, code = 'factura', index = 0): SplitSegment {
  return {
    index,
    document_type: { code, name: code, confidence_level: 'high', evidence: null },
    pages: { start: pages[0], end: pages[1] },
    regions,
    flags: { multiple_documents_on_page: false },
  };
}

/** A PDF with one A4 page per text, each page carrying its text. */
async function textPdf(texts: string[], rotate?: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of texts) {
    const page = pdf.addPage([A4.width, A4.height]);
    page.drawText(text, { x: 72, y: 700, size: 24, font });
    if (rotate) page.setRotation(degrees(rotate));
  }
  return pdf.save();
}

async function pdfTexts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const texts: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    texts.push(content.items.map((item) => ('str' in item ? item.str : '')).join('').trim());
  }
  await pdf.destroy();
  return texts;
}

async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

/** A 400×200 PNG: left half red, right half blue. */
function twoColorPng(): Buffer {
  const canvas = createCanvas(400, 200);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(0, 0, 200, 200);
  ctx.fillStyle = '#0000ff';
  ctx.fillRect(200, 0, 200, 200);
  return canvas.toBuffer('image/png');
}

const full = (page: number): SplitRegion => ({ page, box: { x0: 0, y0: 0, x1: 1, y1: 1 } });

describe('expandBox()', () => {
  it('adds 2 % on each side and clamps to [0, 1]', () => {
    expect(expandBox({ x0: 0.01, y0: 0.5, x1: 0.5, y1: 0.99 })).toEqual({ x0: 0, y0: 0.48, x1: 0.52, y1: 1 });
    expect(expandBox({ x0: 0.2, y0: 0.2, x1: 0.4, y1: 0.4 }, 0.1)).toEqual({ x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 });
  });
});

describe('segmentPieces()', () => {
  it('sends pages without a region whole and full-page boxes as whole pages', () => {
    const box = { x0: 0, y0: 0.5, x1: 1, y1: 1 };
    expect(segmentPieces(segment([2, 4], [full(2), { page: 4, box }]))).toEqual([
      { page: 2, box: null },
      { page: 3, box: null },
      { page: 4, box },
    ]);
  });

  it('keeps several regions of one page in order, and regions null means every page whole', () => {
    const left = { x0: 0, y0: 0, x1: 0.5, y1: 1 };
    const right = { x0: 0.5, y0: 0, x1: 1, y1: 1 };
    expect(segmentPieces(segment([1, 1], [{ page: 1, box: left }, { page: 1, box: right }]))).toEqual([
      { page: 1, box: left },
      { page: 1, box: right },
    ]);
    expect(segmentPieces(segment([1, 2], null))).toEqual([
      { page: 1, box: null },
      { page: 2, box: null },
    ]);
  });
});

// Real rendering at 200 dpi: slow under coverage instrumentation.
describe('cropSegment() — PDF', { timeout: 30_000 }, () => {
  it('copies the pages of a segment without regions, without rendering', async () => {
    const file = await textPdf(['Page one', 'Page two', 'Page three']);
    const crop = await cropSegment(file, segment([2, 3], null, 'boleta', 4));
    expect(crop).toMatchObject({ contentType: 'application/pdf', extension: '.pdf', filename: 'segment-4-boleta.pdf', method: 'pages' });
    expect(crop.warning).toBeUndefined();
    expect(await pdfTexts(crop.content)).toEqual(['Page two', 'Page three']);
  });

  it('treats full-page regions as whole pages (detects the PDF from its bytes)', async () => {
    const file = await textPdf(['A', 'B']);
    const crop = await cropSegment(Buffer.from(file), segment([1, 2], [full(1), full(2)]));
    expect(crop.method).toBe('pages');
    expect(await pdfTexts(crop.content)).toEqual(['A', 'B']);
  });

  it('crops one partial region into a PNG with the 2 % margin, at 200 dpi', async () => {
    const file = await textPdf(['Top', 'Bottom']);
    const crop = await cropSegment(file, segment([2, 2], [{ page: 2, box: { x0: 0.1, y0: 0.5, x1: 0.6, y1: 1 } }]), {
      filename: 'bundle.pdf',
    });
    expect(crop).toMatchObject({ contentType: 'image/png', extension: '.png', method: 'rendered' });
    const image = await loadImage(crop.content);
    const width = Math.round(px(A4.width));
    const height = Math.round(px(A4.height));
    expect(image.width).toBe(Math.round(0.62 * width) - Math.round(0.08 * width));
    expect(image.height).toBe(height - Math.round(0.48 * height));
  });

  it('gives a PDF with one page per piece when there are several', async () => {
    const file = await textPdf(['One', 'Two', 'Three']);
    const crop = await cropSegment(
      file,
      segment([1, 3], [full(1), { page: 3, box: { x0: 0, y0: 0, x1: 1, y1: 0.4 } }, { page: 3, box: { x0: 0, y0: 0.6, x1: 1, y1: 1 } }]),
    );
    expect(crop).toMatchObject({ contentType: 'application/pdf', method: 'rendered' });
    // Page 1 whole, page 2 whole (no region), two regions of page 3.
    expect(await pdfPageCount(crop.content)).toBe(4);
  });

  it('crops a rotated page as displayed', async () => {
    const file = await textPdf(['Rotated'], 90);
    const crop = await cropSegment(file, segment([1, 1], [{ page: 1, box: { x0: 0.02, y0: 0.02, x1: 0.48, y1: 0.98 } }]), {
      margin: 0.02,
    });
    const image = await loadImage(crop.content);
    // With /Rotate 90 the page is displayed landscape (841.89 × 595.28 pt): the box is its left half.
    expect(image.width).toBe(Math.round(0.5 * Math.round(px(A4.height))));
    expect(image.height).toBe(Math.round(px(A4.width)));
  });

  it('renders the pages of an owner-encrypted PDF (pdf-lib cannot copy them)', async () => {
    const file = readFileSync(new URL('aes128-owner.pdf', FIXTURES));
    const crop = await cropSegment(file, segment([1, 2], null), { contentType: 'application/pdf' });
    expect(crop).toMatchObject({ contentType: 'application/pdf', method: 'rendered' });
    expect(await pdfPageCount(crop.content)).toBe(2);

    const region = await cropSegment(file, segment([3, 3], [{ page: 3, box: { x0: 0, y0: 0, x1: 1, y1: 0.5 } }]), {
      contentType: 'application/pdf',
    });
    const image = await loadImage(region.content);
    expect(image.width).toBe(Math.round(px(A4.width)));
    expect(image.height).toBe(Math.round(0.52 * Math.round(px(A4.height))));
    // Rendered, not blank: the page's content survives the decryption by pdf.js.
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! < 128) dark++;
    expect(dark).toBeGreaterThan(100);
  });

  it('renders filled form fields', async () => {
    const file = readFileSync(new URL('filled-form.pdf', FIXTURES));
    const crop = await cropSegment(file, segment([1, 1], [{ page: 1, box: { x0: 0, y0: 0, x1: 0.99, y1: 0.99 } }]));
    const image = await loadImage(crop.content);
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! < 128) dark++;
    expect(dark).toBeGreaterThan(100);
  });

  it('rejects a page outside the file', async () => {
    const file = await textPdf(['Only']);
    await expect(cropSegment(file, segment([1, 2], null))).rejects.toThrow('The file has 1 pages; the segment asks for page 2');
    await expect(cropSegment(file, segment([2, 2], [{ page: 2, box: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 } }]))).rejects.toThrow(
      DocuTrayError,
    );
  });
});

// Real rendering at 200 dpi: slow under coverage instrumentation.
describe('cropSegment() — images', { timeout: 30_000 }, () => {
  it('returns a whole image as-is', async () => {
    const png = twoColorPng();
    const crop = await cropSegment(png, segment([1, 1], [full(1)], 'boleta'), { contentType: 'image/png' });
    expect(crop).toMatchObject({ contentType: 'image/png', filename: 'segment-0-boleta.png', method: 'pages' });
    expect(crop.content.equals(png)).toBe(true);
  });

  it('crops a region of an image with its margin', async () => {
    const crop = await cropSegment(twoColorPng(), segment([1, 1], [{ page: 1, box: { x0: 0.6, y0: 0.2, x1: 0.9, y1: 0.8 } }]));
    const image = await loadImage(crop.content);
    expect([image.width, image.height]).toEqual([Math.round(0.92 * 400) - Math.round(0.58 * 400), Math.round(0.82 * 200) - Math.round(0.18 * 200)]);
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const [r, g, b] = ctx.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data;
    expect([r, g, b]).toEqual([0, 0, 255]);
  });

  it('applies the EXIF orientation before cropping', async () => {
    // A 40×20 JPEG with orientation 6: displayed as 20×40.
    const jpeg = readFileSync(new URL('exif-orientation-6.jpg', FIXTURES));
    const crop = await cropSegment(jpeg, segment([1, 1], [{ page: 1, box: { x0: 0, y0: 0, x1: 1, y1: 0.5 } }]), { margin: 0 });
    const image = await loadImage(crop.content);
    expect([image.width, image.height]).toEqual([20, 20]);
  });

  it('returns a TIFF with partial regions whole, with a warning', async () => {
    const tiff = Buffer.from('II*\0rest-of-a-tiff');
    const crop = await cropSegment(tiff, segment([1, 1], [{ page: 1, box: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 } }]));
    expect(crop).toMatchObject({ contentType: 'image/tiff', extension: '.tiff', method: 'whole-file' });
    expect(crop.warning).toContain('TIFF');
    expect(crop.content.equals(tiff)).toBe(true);
  });

  it('rejects pages other than 1 for an image, and unknown file types', async () => {
    await expect(cropSegment(twoColorPng(), segment([1, 2], null))).rejects.toThrow('single page');
    await expect(cropSegment(Buffer.from('plain text'), segment([1, 1], null))).rejects.toThrow('Unsupported file type');
  });

  it('accepts an ArrayBuffer and a Blob', async () => {
    const png = twoColorPng();
    const buffer = new Uint8Array(png).buffer;
    await expect(cropSegment(buffer, segment([1, 1], null))).resolves.toMatchObject({ contentType: 'image/png' });
    await expect(cropSegment(new Blob([new Uint8Array(png)]), segment([1, 1], null))).resolves.toMatchObject({
      contentType: 'image/png',
    });
  });
});
