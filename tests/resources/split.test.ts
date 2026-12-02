import { describe, it, expect, vi } from 'vitest';
import { server, http, HttpResponse } from '../helpers/mock-server.js';
import { Split, SPLIT_POLL_TIMEOUT } from '../../src/resources/split.js';
import { APIClient } from '../../src/core/api-client.js';
import { RawResponse } from '../../src/core/raw-response.js';
import { DocuTrayError, PermissionDeniedError } from '../../src/core/error.js';
import { isSplitComplete, isSplitFailed, isSplitSuccess } from '../../src/types/split.js';
import type { SplitEnqueued, SplitStatus } from '../../src/types/split.js';
import { TEST_BASE_URL, createDocuTrayClient } from '../helpers/fixtures.js';

const codes = ['factura', 'boleta'];

const enqueued: SplitEnqueued = {
  split_id: 'split-1',
  status_url: `${TEST_BASE_URL}/api/split-async/status/split-1`,
  status: 'ENQUEUED',
};

const processing: SplitStatus = {
  split_id: 'split-1',
  status: 'PROCESSING',
  page_count: 4,
  document_type_code_options: codes,
  document_metadata: { batch: '2026-12-01' },
  request_timestamp: '2026-12-01T12:00:00.000Z',
};

const success: SplitStatus = {
  ...processing,
  status: 'SUCCESS',
  response_timestamp: '2026-12-01T12:00:21.000Z',
  segments: [
    {
      index: 0,
      document_type: { code: 'factura', name: 'Factura', confidence_level: 'high', evidence: 'Folio 1' },
      pages: { start: 1, end: 2 },
      regions: [
        { page: 1, box: { x0: 0, y0: 0, x1: 1, y1: 1 } },
        { page: 2, box: { x0: 0, y0: 0, x1: 1, y1: 0.5 } },
      ],
      flags: { multiple_documents_on_page: true },
    },
    {
      index: 1,
      document_type: { code: 'boleta', name: 'Boleta', confidence_level: 'medium', evidence: null },
      pages: { start: 2, end: 4 },
      regions: null,
      flags: { multiple_documents_on_page: true },
    },
  ],
};

function createSplit(): Split {
  return new Split(new APIClient({ apiKey: 'test-key', baseURL: TEST_BASE_URL }));
}

describe('Split', () => {
  describe('create()', () => {
    it('posts multipart with the file, the candidates and the metadata', async () => {
      let form: FormData | undefined;
      let contentType = '';
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, async ({ request }) => {
          contentType = request.headers.get('content-type') ?? '';
          form = await request.formData();
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );

      const result = await createSplit().create({
        file: Buffer.from('%PDF-1.4'),
        filename: 'bundle.pdf',
        documentTypeCodeOptions: codes,
        documentMetadata: { batch: '2026-12-01' },
      });

      expect(result).toMatchObject(enqueued);
      expect(typeof result.wait).toBe('function');
      expect(contentType).toContain('multipart/form-data');
      const image = form?.get('image') as File;
      expect(image.name).toBe('bundle.pdf');
      expect(image.type).toBe('application/pdf');
      expect(JSON.parse(String(form?.get('document_type_code_options')))).toEqual(codes);
      expect(JSON.parse(String(form?.get('document_metadata')))).toEqual({ batch: '2026-12-01' });
    });

    it('posts JSON with image_url', async () => {
      let body: unknown;
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );

      await createSplit().create({ url: 'https://example.com/bundle.pdf', documentTypeCodeOptions: codes });

      expect(body).toEqual({ image_url: 'https://example.com/bundle.pdf', document_type_code_options: codes });
    });

    it('posts JSON with image_base64, the content type and the metadata', async () => {
      let body: unknown;
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );

      await createSplit().create({
        base64: 'JVBERi0xLjQK',
        contentType: 'application/pdf',
        documentTypeCodeOptions: codes,
        documentMetadata: { ref: 1 },
      });

      expect(body).toEqual({
        image_base64: 'JVBERi0xLjQK',
        image_content_type: 'application/pdf',
        document_type_code_options: codes,
        document_metadata: { ref: 1 },
      });
    });

    it.each([
      [[], 'at least one'],
      [Array.from({ length: 21 }, (_, i) => `t${i}`), 'at most 20'],
      [['factura', 'otro'], "'otro' is implicit"],
    ])('rejects invalid candidates %j before any request', async (options, message) => {
      let called = false;
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, () => {
          called = true;
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );
      await expect(createSplit().create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: options })).rejects.toThrow(
        message,
      );
      expect(called).toBe(false);
    });

    it('accepts 20 candidates', async () => {
      server.use(http.post(`${TEST_BASE_URL}/api/split-async`, () => HttpResponse.json(enqueued, { status: 202 })));
      const options = Array.from({ length: 20 }, (_, i) => `t${i}`);
      await expect(createSplit().create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: options })).resolves.toMatchObject(
        enqueued,
      );
    });

    it('removes repeated candidates before the 20-code limit and sends them deduplicated', async () => {
      let body: { document_type_code_options?: string[] } = {};
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, async ({ request }) => {
          body = (await request.json()) as typeof body;
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );
      const options = [...Array.from({ length: 20 }, (_, i) => `t${i}`), 't0', 't1'];
      await createSplit().create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: options });
      expect(body.document_type_code_options).toEqual(Array.from({ length: 20 }, (_, i) => `t${i}`));
    });

    it('rejects nested metadata with a file upload, before any request', async () => {
      let called = false;
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, () => {
          called = true;
          return HttpResponse.json(enqueued, { status: 202 });
        }),
      );
      await expect(
        createSplit().create({
          file: Buffer.from('%PDF-1.4'),
          documentTypeCodeOptions: codes,
          documentMetadata: { batch: { id: 1 }, ok: true },
        }),
      ).rejects.toThrow('nested: batch');
      expect(called).toBe(false);
    });

    it('an explicit timeout: undefined keeps the 30-minute default', async () => {
      vi.useFakeTimers();
      try {
        let polls = 0;
        server.use(
          http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () =>
            HttpResponse.json(++polls > 200 ? success : processing),
          ),
        );
        const outcome = createSplit()
          .wait('split-1', { timeout: undefined })
          .then((s) => s.status, (error: Error) => error.message);
        // 200 polls of 2 s = 400 s: past the 5-minute POLL_TIMEOUT of conversions.
        await vi.advanceTimersByTimeAsync(402_000);
        expect(await outcome).toBe('SUCCESS');
      } finally {
        vi.useRealTimers();
      }
    });

    it('requires a source', async () => {
      await expect(createSplit().create({ documentTypeCodeOptions: codes })).rejects.toThrow(DocuTrayError);
      await expect(createSplit().create({ documentTypeCodeOptions: codes })).rejects.toThrow('Must provide file, url, or base64');
    });

    it('maps a 403 to PermissionDeniedError with the API message', async () => {
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, () =>
          HttpResponse.json({ message: 'Document types not accessible: factura_x' }, { status: 403 }),
        ),
      );
      const error = await createSplit()
        .create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: ['factura_x'] })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PermissionDeniedError);
      expect((error as Error).message).toContain('factura_x');
    });
  });

  describe('getStatus()', () => {
    it('gets the status by id, encoding it', async () => {
      let path = '';
      server.use(
        http.get(`${TEST_BASE_URL}/api/split-async/status/:id`, ({ request }) => {
          path = new URL(request.url).pathname;
          return HttpResponse.json(success);
        }),
      );
      const status = await createSplit().getStatus('split/1');
      expect(path).toBe('/api/split-async/status/split%2F1');
      expect(status.segments?.[1]?.regions).toBeNull();
      expect(status.segments?.[0]?.regions?.[1]?.box.y1).toBe(0.5);
    });
  });

  describe('wait()', () => {
    it('create().wait() polls until SUCCESS', async () => {
      const statuses = [processing, processing, success];
      let polls = 0;
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, () => HttpResponse.json(enqueued, { status: 202 })),
        http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(statuses[polls++])),
      );
      const seen: string[] = [];
      const split = await createSplit().create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: codes });
      const result = await split.wait({ pollInterval: 1, onStatus: (s) => seen.push(s.status) });
      expect(result).toEqual(success);
      expect(seen).toEqual(['PROCESSING', 'PROCESSING', 'SUCCESS']);
    });

    it('resolves (does not throw) on FAILED', async () => {
      const failed: SplitStatus = { ...processing, status: 'FAILED', error: 'The model did not return one valid entry per page' };
      server.use(http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(failed)));
      const result = await createSplit().wait('split-1', { pollInterval: 1 });
      expect(isSplitFailed(result)).toBe(true);
      expect(result.error).toContain('valid entry');
    });

    it('waits up to 30 minutes by default', async () => {
      vi.useFakeTimers();
      try {
        server.use(http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(processing)));
        const outcome = createSplit().wait('split-1').then(
          () => 'resolved',
          (error: Error) => error.message,
        );
        await vi.advanceTimersByTimeAsync(SPLIT_POLL_TIMEOUT - 10_000);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await outcome).toBe(`Polling timed out after ${SPLIT_POLL_TIMEOUT}ms`);
        expect(SPLIT_POLL_TIMEOUT).toBe(1_800_000);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a FAILED split may carry error null and page_count null', async () => {
      const failed: SplitStatus = { ...processing, page_count: null, status: 'FAILED', error: null, response_timestamp: null };
      server.use(http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(failed)));
      const result = await createSplit().wait('split-1', { pollInterval: 1 });
      expect(isSplitFailed(result)).toBe(true);
      expect(result.error).toBeNull();
    });

    it('times out with APITimeoutError', async () => {
      server.use(http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(processing)));
      await expect(createSplit().wait('split-1', { pollInterval: 5, timeout: 20 })).rejects.toThrow('timed out');
    });
  });

  describe('withRawResponse', () => {
    it('returns raw responses for create and getStatus', async () => {
      server.use(
        http.post(`${TEST_BASE_URL}/api/split-async`, () => HttpResponse.json(enqueued, { status: 202 })),
        http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(success)),
      );
      const split = createSplit();
      const created = await split.withRawResponse.create({ url: 'https://example.com/a.pdf', documentTypeCodeOptions: codes });
      expect(created).toBeInstanceOf(RawResponse);
      expect(created.statusCode).toBe(202);
      expect(await created.parse()).toEqual(enqueued);
      const status = await split.withRawResponse.getStatus('split-1');
      expect(await status.parse()).toEqual(success);
    });
  });

  it('is exposed as client.split', async () => {
    server.use(http.get(`${TEST_BASE_URL}/api/split-async/status/split-1`, () => HttpResponse.json(success)));
    await expect(createDocuTrayClient().split.getStatus('split-1')).resolves.toEqual(success);
  });

  it('type guards', () => {
    expect(isSplitComplete(processing)).toBe(false);
    expect(isSplitComplete(success)).toBe(true);
    expect(isSplitSuccess(success)).toBe(true);
    expect(isSplitFailed(success)).toBe(false);
  });
});
