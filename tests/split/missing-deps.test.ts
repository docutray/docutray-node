import { describe, it, expect, vi } from 'vitest';

// pdf-lib not installed: importing it fails.
vi.mock('pdf-lib', () => {
  throw new Error("Cannot find package 'pdf-lib'");
});

import { cropSegment } from '../../src/split/index.js';
import { DocuTrayError } from '../../src/core/error.js';
import type { SplitSegment } from '../../src/types/split.js';

const segment: SplitSegment = {
  index: 0,
  document_type: { code: 'factura', name: 'Factura', confidence_level: 'high', evidence: null },
  pages: { start: 1, end: 1 },
  regions: null,
  flags: { multiple_documents_on_page: false },
};

describe('docutray/split without its optional dependencies', () => {
  it('imports, and a crop that needs them says what to install', async () => {
    const error = await cropSegment(Buffer.from('%PDF-1.4\n'), segment).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DocuTrayError);
    expect((error as Error).message).toContain('npm install pdf-lib pdfjs-dist@^5.4');
  });

  it('a whole image needs no dependency', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(cropSegment(png, segment)).resolves.toMatchObject({ contentType: 'image/png', method: 'pages' });
  });
});
