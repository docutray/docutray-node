import { describe, it, expect } from 'vitest';
import { cpSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';

// The built package (CI builds before testing): checks of the bundles
// themselves, which the source-level tests cannot see.
const ROOT = resolve(__dirname, '../..');
const DIST = join(ROOT, 'dist');
const require = createRequire(import.meta.url);

const segment = (regions: unknown) => ({
  index: 0,
  document_type: { code: 'factura', name: 'Factura', confidence_level: 'high', evidence: null },
  pages: { start: 1, end: 1 },
  regions,
  flags: { multiple_documents_on_page: false },
});

describe.skipIf(!existsSync(join(DIST, 'split.js')))('built docutray/split', () => {
  it('CJS: errors from docutray/split are instances of DocuTrayError from docutray', async () => {
    const { DocuTrayError } = require(join(DIST, 'index.js'));
    const { cropSegment } = require(join(DIST, 'split.js'));
    const error = await cropSegment(Buffer.from('not a file'), segment(null)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DocuTrayError);
  });

  it('CJS: renders from a folder whose path has "#" and "%"', { timeout: 30_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docutray #1 %20-'));
    try {
      cpSync(DIST, join(dir, 'dist'), { recursive: true });
      symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
      const { cropSegment } = require(join(dir, 'dist', 'split.js'));
      const pdf = await PDFDocument.create();
      pdf.addPage([200, 200]);
      const crop = await cropSegment(await pdf.save(), segment([{ page: 1, box: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 } }]));
      expect(crop.contentType).toBe('image/png');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
