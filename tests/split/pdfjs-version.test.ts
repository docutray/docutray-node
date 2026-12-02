import { describe, it, expect, vi } from 'vitest';

// A project whose pdfjs-dist is 4.x (react-pdf 9 era): its package.json says so.
vi.mock('node:module', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:module')>();
  return {
    ...original,
    createRequire: (from: string | URL) => {
      const real = original.createRequire(from);
      const fake = ((id: string) => (id === 'pdfjs-dist/package.json' ? { version: '4.8.69' } : real(id))) as NodeRequire;
      return Object.assign(fake, { resolve: real.resolve, cache: real.cache, main: real.main, extensions: real.extensions });
    },
  };
});

import { cropSegment } from '../../src/split/index.js';
import { DocuTrayError } from '../../src/core/error.js';

describe('docutray/split with pdfjs-dist 4', () => {
  it('says it needs pdfjs-dist 5 before touching the canvas', async () => {
    const segment = {
      index: 0,
      document_type: { code: 'factura', name: 'Factura', confidence_level: 'high' as const, evidence: null },
      pages: { start: 1, end: 1 },
      regions: [{ page: 1, box: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 } }],
      flags: { multiple_documents_on_page: false },
    };
    const error = await cropSegment(Buffer.from('%PDF-1.4\n'), segment).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DocuTrayError);
    expect((error as Error).message).toContain('needs pdfjs-dist 5.x and found 4.8.69');
  });
});
