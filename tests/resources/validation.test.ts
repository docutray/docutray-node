import { describe, it, expect } from 'vitest';
import { server, http, HttpResponse } from '../helpers/mock-server.js';
import { DocumentTypes } from '../../src/resources/document-types.js';
import { Convert } from '../../src/resources/convert.js';
import { Steps } from '../../src/resources/steps.js';
import { APIClient } from '../../src/core/api-client.js';
import { BadRequestError, DocuTrayError, DSLValidationError } from '../../src/core/error.js';
import { isValidationValid } from '../../src/types/document-type.js';
import type { DocumentType, ValidationResult } from '../../src/types/document-type.js';
import type { ConversionResult, ConversionStatus } from '../../src/types/convert.js';
import type { ConversionValidation } from '../../src/types/validation.js';
import { isValidationOutcome, isValidationSystemFailure } from '../../src/types/validation.js';
import type { ConversionWebhookPayload } from '../../src/types/webhook.js';
import { TEST_BASE_URL, mockConversionStatus, mockDocumentType, mockStepExecutionStatus } from '../helpers/fixtures.js';

const rules = 'field.total greaterThan(0)';

const dslErrorBody = {
  error: 'Reglas DSL inválidas: Se esperaba un operador registrado. Encontrado: greaterThen en línea 1, columna 13',
  errors: [{ line: 1, column: 13, message: 'Se esperaba un operador registrado. Encontrado: greaterThen' }],
};

const dryRunResult: ValidationResult = {
  valid: false,
  issues: [
    {
      field: 'total',
      value: 5,
      rule: 'greaterThan',
      message: "El campo 'total' debe ser mayor que '10', pero es '5'",
      code: 'VALIDATION_ERROR',
      severity: 'error',
      source: 'rule',
    },
  ],
  errors: { count: 1, messages: ["El campo 'total' debe ser mayor que '10', pero es '5'"] },
  warnings: { count: 0, messages: [] },
};

const outcome: ConversionValidation = {
  valid: false,
  errors: [
    { field: 'invoice_number', code: 'REQUIRED_FIELD', message: "El campo 'invoice_number' es obligatorio", severity: 'error', source: 'schema' },
  ],
  warnings: [],
};

function createClient(): APIClient {
  return new APIClient({ apiKey: 'test-key', baseURL: TEST_BASE_URL, maxRetries: 0 });
}

describe('dslRules on document types', () => {
  const docTypeWithRules: DocumentType = { ...mockDocumentType, dslRules: rules, boundingBoxesEnabled: false };

  it('get() returns dslRules', async () => {
    server.use(
      http.get(`${TEST_BASE_URL}/api/document-types/dt-789`, () => HttpResponse.json({ data: docTypeWithRules })),
    );

    const result = await new DocumentTypes(createClient()).get('dt-789');

    expect(result.dslRules).toBe(rules);
    expect(result.boundingBoxesEnabled).toBe(false);
  });

  it('create() sends dslRules', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.post(`${TEST_BASE_URL}/api/document-types`, async ({ request }) => {
        receivedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ data: docTypeWithRules }, { status: 201 });
      }),
    );

    const result = await new DocumentTypes(createClient()).create({
      name: 'Invoice',
      codeType: 'invoice',
      description: 'Invoice',
      jsonSchema: { type: 'object' },
      dslRules: rules,
    });

    expect(receivedBody.dslRules).toBe(rules);
    expect(result.dslRules).toBe(rules);
  });

  it.each([
    ['null', null],
    ['an empty string', ''],
  ])('update() sends %s to clear the rules', async (_label, dslRules) => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.put(`${TEST_BASE_URL}/api/document-types/dt-789`, async ({ request }) => {
        receivedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ data: { ...mockDocumentType, dslRules: null } });
      }),
    );

    const result = await new DocumentTypes(createClient()).update('dt-789', { dslRules });

    expect(receivedBody).toHaveProperty('dslRules', dslRules);
    expect(result.dslRules).toBeNull();
  });

  it('update() omits dslRules when not given, preserving the stored rules', async () => {
    let receivedBody: Record<string, unknown> = {};
    server.use(
      http.put(`${TEST_BASE_URL}/api/document-types/dt-789`, async ({ request }) => {
        receivedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ data: docTypeWithRules });
      }),
    );

    await new DocumentTypes(createClient()).update('dt-789', { name: 'Renamed', dslRules: undefined });

    expect(receivedBody).not.toHaveProperty('dslRules');
  });

  it('update() throws DSLValidationError with diagnostics when rules do not compile', async () => {
    server.use(
      http.put(`${TEST_BASE_URL}/api/document-types/dt-789`, () => HttpResponse.json(dslErrorBody, { status: 400 })),
    );

    const error = await new DocumentTypes(createClient())
      .update('dt-789', { dslRules: 'field.total greaterThen 0' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DSLValidationError);
    expect(error).toBeInstanceOf(BadRequestError);
    const dslError = error as DSLValidationError;
    expect(dslError.statusCode).toBe(400);
    expect(dslError.message).toBe(dslErrorBody.error);
    expect(dslError.diagnostics).toEqual(dslErrorBody.errors);
  });
});

describe('documentTypes.validate()', () => {
  function captureValidate(response: ValidationResult = dryRunResult): { body: () => unknown; url: () => URL } {
    let receivedBody: unknown;
    let receivedURL: URL | undefined;
    server.use(
      http.post(`${TEST_BASE_URL}/api/document-types/dt-789/validate`, async ({ request }) => {
        receivedURL = new URL(request.url);
        receivedBody = await request.json();
        return HttpResponse.json(response);
      }),
    );
    return { body: () => receivedBody, url: () => receivedURL! };
  }

  it('sends the data as the whole body without dslRules (stored rules)', async () => {
    const capture = captureValidate();

    await new DocumentTypes(createClient()).validate('dt-789', { total: 0 });

    expect(capture.body()).toEqual({ total: 0 });
    expect(capture.url().search).toBe('?dryRun=false');
  });

  it('sends the { data, dslRules } envelope for a dry-run', async () => {
    const capture = captureValidate();

    const result = await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, {
      dslRules: 'field.total greaterThan(10)',
    });

    expect(capture.body()).toEqual({ data: { total: 5 }, dslRules: 'field.total greaterThan(10)' });
    expect(capture.url().search).toBe('?dryRun=true');
    expect(result.valid).toBe(false);
    expect(result.issues?.[0]).toMatchObject({ field: 'total', source: 'rule', severity: 'error' });
    expect(result.errors.count).toBe(1);
  });

  it.each([
    ['null', null],
    ['an empty string', ''],
  ])('sends dslRules %s to test without DSL rules', async (_label, dslRules) => {
    const capture = captureValidate();

    await new DocumentTypes(createClient()).validate('dt-789', { total: 0 }, { dslRules });

    expect(capture.body()).toEqual({ data: { total: 0 }, dslRules });
    expect(capture.url().searchParams.getAll('dryRun')).toEqual(['true']);
  });

  describe('dryRun', () => {
    const envelopeShaped = { data: { total: 5 }, dslRules: 'field.total greaterThan(10)' };

    it('sends a document with exactly data and dslRules at its root as the body, with dryRun=false', async () => {
      const capture = captureValidate();
      const dt = new DocumentTypes(createClient());

      await dt.validate('dt-789', envelopeShaped);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['false']);
      expect(capture.body()).toEqual(envelopeShaped);

      await dt.withRawResponse.validate('dt-789', envelopeShaped);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['false']);
      expect(capture.body()).toEqual(envelopeShaped);
    });

    it('wraps a document shaped like the envelope when dslRules is given', async () => {
      const capture = captureValidate();

      await new DocumentTypes(createClient()).validate('dt-789', envelopeShaped, { dslRules: rules });

      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['true']);
      expect(capture.body()).toEqual({ data: envelopeShaped, dslRules: rules });
    });

    it('sends dryRun=false with empty params', async () => {
      const capture = captureValidate();

      await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, {});

      expect(capture.url().search).toBe('?dryRun=false');
      expect(capture.body()).toEqual({ total: 5 });
    });

    it.each([
      ['without dslRules', undefined, 'false'],
      ['with dslRules', { dslRules: rules }, 'true'],
      ['with null dslRules', { dslRules: null }, 'true'],
    ])('the computed value wins over options.query.dryRun %s', async (_label, params, expected) => {
      const capture = captureValidate();
      const dt = new DocumentTypes(createClient());
      const options = { query: { dryRun: expected === 'true' ? 'false' : 'true', trace: 'abc' } };

      await dt.validate('dt-789', { total: 5 }, params, options);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual([expected]);
      expect(capture.url().searchParams.get('trace')).toBe('abc');

      await dt.withRawResponse.validate('dt-789', { total: 5 }, params, options);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual([expected]);
      expect(options.query.dryRun).toBe(expected === 'true' ? 'false' : 'true');
    });

    it.each([
      ['a string', rules],
      ['null', null],
      ['an empty string', ''],
    ])('withRawResponse.validate() sends dryRun=true with dslRules %s', async (_label, dslRules) => {
      const capture = captureValidate();

      const raw = await new DocumentTypes(createClient()).withRawResponse.validate('dt-789', { total: 5 }, { dslRules });

      expect(raw.statusCode).toBe(200);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['true']);
      expect(capture.body()).toEqual({ data: { total: 5 }, dslRules });
    });

    it('withRawResponse.validate() sends dryRun=false without dslRules', async () => {
      const capture = captureValidate();

      await new DocumentTypes(createClient()).withRawResponse.validate('dt-789', { total: 5 });

      expect(capture.url().search).toBe('?dryRun=false');
      expect(capture.body()).toEqual({ total: 5 });
    });
  });

  it('throws DSLValidationError when temporary rules do not compile', async () => {
    server.use(
      http.post(`${TEST_BASE_URL}/api/document-types/dt-789/validate`, () => HttpResponse.json(dslErrorBody, { status: 400 })),
    );

    const error = await new DocumentTypes(createClient())
      .validate('dt-789', { total: 1 }, { dslRules: 'field.total greaterThen 0' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DSLValidationError);
    expect((error as DSLValidationError).diagnostics[0]).toEqual({ line: 1, column: 13, message: dslErrorBody.errors[0].message });
  });

  it('withRawResponse.validate() sends the same body', async () => {
    const capture = captureValidate();

    const raw = await new DocumentTypes(createClient()).withRawResponse.validate('dt-789', { total: 5 }, { dslRules: rules });

    expect(raw.statusCode).toBe(200);
    expect(capture.body()).toEqual({ data: { total: 5 }, dslRules: rules });
  });

  it.each([
    ['without dslRules', undefined],
    ['with dslRules', { dslRules: rules }],
  ])('rejects undefined data %s before sending a request', async (_label, params) => {
    let requested = false;
    server.use(
      http.post(`${TEST_BASE_URL}/api/document-types/dt-789/validate`, () => {
        requested = true;
        return HttpResponse.json(dryRunResult);
      }),
    );
    const dt = new DocumentTypes(createClient());

    await expect(dt.validate('dt-789', undefined, params)).rejects.toThrow(DocuTrayError);
    await expect(dt.withRawResponse.validate('dt-789', undefined, params)).rejects.toThrow('Must provide data to validate');
    expect(requested).toBe(false);
  });

  it('sends a root-level array document as the body, or as data in a dry-run', async () => {
    const capture = captureValidate();
    const rows = [{ amount: 1 }, { amount: 2 }];
    const dt = new DocumentTypes(createClient());

    await dt.validate('dt-789', rows);
    expect(capture.body()).toEqual(rows);

    await dt.validate('dt-789', rows, { dslRules: 'field[*].amount greaterThan(0)' });
    expect(capture.body()).toEqual({ data: rows, dslRules: 'field[*].amount greaterThan(0)' });
  });

  it('accepts null data, sent as-is', async () => {
    const capture = captureValidate();

    await new DocumentTypes(createClient()).validate('dt-789', null, { dslRules: rules });

    expect(capture.body()).toEqual({ data: null, dslRules: rules });
  });

  describe('referenceDate', () => {
    const withDate: ValidationResult = { ...dryRunResult, referenceDate: '2024-09-30' };

    it('sends referenceDate as a query parameter, leaving the body as the data', async () => {
      const capture = captureValidate(withDate);

      const result = await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, {
        referenceDate: '2024-09-30',
      });

      expect(capture.url().searchParams.get('referenceDate')).toBe('2024-09-30');
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['false']);
      expect(capture.body()).toEqual({ total: 5 });
      expect(result.referenceDate).toBe('2024-09-30');
    });

    it('keeps the { data, dslRules } envelope unchanged in a dry-run', async () => {
      const capture = captureValidate(withDate);

      await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, {
        dslRules: rules,
        referenceDate: '2024-09-30',
      });

      expect(capture.url().search).toBe('?dryRun=true&referenceDate=2024-09-30');
      expect(capture.body()).toEqual({ data: { total: 5 }, dslRules: rules });
    });

    it('sends no referenceDate query parameter when omitted', async () => {
      const capture = captureValidate();

      await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, { dslRules: rules });

      expect(capture.url().search).toBe('?dryRun=true');
    });

    it('keeps options.query.referenceDate when params.referenceDate is omitted', async () => {
      const capture = captureValidate();

      await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, undefined, {
        query: { referenceDate: '2000-01-01' },
      });

      expect(capture.url().searchParams.getAll('referenceDate')).toEqual(['2000-01-01']);
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['false']);
    });

    it('is merged with options.query', async () => {
      const capture = captureValidate(withDate);

      await new DocumentTypes(createClient()).validate('dt-789', { total: 5 }, { referenceDate: '2024-09-30' }, {
        query: { trace: 'abc' },
      });

      expect(capture.url().searchParams.get('referenceDate')).toBe('2024-09-30');
      expect(capture.url().searchParams.get('trace')).toBe('abc');
    });

    it('params.referenceDate wins over options.query.referenceDate', async () => {
      const capture = captureValidate(withDate);
      const dt = new DocumentTypes(createClient());
      const options = { query: { referenceDate: '2000-01-01', trace: 'abc' } };

      await dt.validate('dt-789', { total: 5 }, { referenceDate: '2024-09-30' }, options);
      expect(capture.url().searchParams.getAll('referenceDate')).toEqual(['2024-09-30']);
      expect(capture.url().searchParams.get('trace')).toBe('abc');

      await dt.withRawResponse.validate('dt-789', { total: 5 }, { referenceDate: '2024-09-30' }, options);
      expect(capture.url().searchParams.getAll('referenceDate')).toEqual(['2024-09-30']);
      expect(options.query.referenceDate).toBe('2000-01-01');
    });

    it('withRawResponse.validate() sends it as a query parameter too', async () => {
      const capture = captureValidate(withDate);

      const raw = await new DocumentTypes(createClient()).withRawResponse.validate('dt-789', { total: 5 }, {
        dslRules: rules,
        referenceDate: '2024-09-30',
      });

      expect(capture.url().searchParams.get('referenceDate')).toBe('2024-09-30');
      expect(capture.url().searchParams.getAll('dryRun')).toEqual(['true']);
      expect(capture.body()).toEqual({ data: { total: 5 }, dslRules: rules });
      expect((await raw.parse()).referenceDate).toBe('2024-09-30');
    });

    it('surfaces an invalid date as a BadRequestError', async () => {
      server.use(
        http.post(`${TEST_BASE_URL}/api/document-types/dt-789/validate`, () =>
          HttpResponse.json({ error: 'referenceDate must be a valid YYYY-MM-DD date' }, { status: 400 }),
        ),
      );

      const error = await new DocumentTypes(createClient())
        .validate('dt-789', { total: 5 }, { referenceDate: '2024-02-30' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).not.toBeInstanceOf(DSLValidationError);
    });
  });

  it('isValidationValid() uses valid, falling back to errors.count', () => {
    expect(isValidationValid(dryRunResult)).toBe(false);
    expect(isValidationValid({ ...dryRunResult, valid: true })).toBe(true);
    expect(isValidationValid({ errors: { count: 0, messages: [] }, warnings: { count: 0, messages: [] } })).toBe(true);
    expect(isValidationValid({ errors: { count: 1, messages: ['x'] }, warnings: { count: 0, messages: [] } })).toBe(false);
  });
});

describe('conversion validation', () => {
  it('convert.run() returns validation and field_locations', async () => {
    const body: ConversionResult = {
      data: { total: 10 },
      validation: outcome,
      field_locations: {
        coordinate_space: 'page-relative',
        pages: [{ page: 1, width: 612, height: 792, unit: 'pt' }],
        fields: [{ path: '$.total', page: 1, box: { x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.12 }, confidence: null }],
      },
    };
    server.use(http.post(`${TEST_BASE_URL}/api/convert`, () => HttpResponse.json(body)));

    const result = await new Convert(createClient()).run({ documentTypeCode: 'invoice', url: 'https://example.com/a.pdf' });

    expect(result.data).toEqual({ total: 10 });
    expect(isValidationOutcome(result.validation)).toBe(true);
    if (isValidationOutcome(result.validation)) {
      expect(result.validation.errors[0].source).toBe('schema');
    }
    expect(result.field_locations?.fields[0].path).toBe('$.total');
  });

  it.each<[string, ConversionValidation]>([
    ['an outcome', outcome],
    ['a system failure', { status: 'error' }],
    ['null (skipped)', null],
  ])('convert.getStatus() returns validation as %s', async (_label, validation) => {
    const status: ConversionStatus = { ...mockConversionStatus, validation };
    server.use(
      http.get(`${TEST_BASE_URL}/api/convert-async/status/conv-123`, () => HttpResponse.json(status)),
    );

    const result = await new Convert(createClient()).getStatus('conv-123');

    expect(result.validation).toEqual(validation);
  });

  it('narrows ConversionValidation with the type guards', () => {
    expect(isValidationOutcome(outcome)).toBe(true);
    expect(isValidationSystemFailure(outcome)).toBe(false);
    expect(isValidationSystemFailure({ status: 'error' })).toBe(true);
    expect(isValidationOutcome({ status: 'error' })).toBe(false);
    expect(isValidationOutcome(null)).toBe(false);
    expect(isValidationSystemFailure(null)).toBe(false);
    expect(isValidationOutcome(undefined)).toBe(false);
  });

  it('types the CONVERSION_COMPLETED webhook payload', () => {
    const payload: ConversionWebhookPayload = {
      conversion_id: 'conv-123',
      status: 'SUCCESS',
      request_timestamp: '2025-01-01T00:00:00Z',
      document_type_code: 'invoice',
      original_filename: 'a.pdf',
      document_metadata: null,
      response_timestamp: '2025-01-01T00:00:01Z',
      data: { total: 10 },
      validation: outcome,
    };

    expect(isValidationOutcome(payload.validation)).toBe(true);
  });
});

describe('step validation', () => {
  it('keeps the { errors, warnings } summary shape', async () => {
    const validation = { errors: { count: 1, messages: ['x'] }, warnings: { count: 0, messages: [] } };
    server.use(
      http.get(`${TEST_BASE_URL}/api/steps-async/status/exec-abc`, () =>
        HttpResponse.json({ ...mockStepExecutionStatus, validation }),
      ),
    );

    const result = await new Steps(createClient()).getStatus('exec-abc');

    expect(result.validation).toEqual(validation);
    expect(result.validation?.errors.count).toBe(1);
  });
});
