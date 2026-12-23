import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { DocuTray } from '../../src/client.js';
import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  DocuTrayError,
  InternalServerError,
  QuotaExceededError,
  RateLimitError,
} from '../../src/core/error.js';
import type { ClientOptions, RequestOptions } from '../../src/core/types.js';
import { server } from '../helpers/mock-server.js';

type Options = Omit<RequestOptions, 'raw'>;
type Call = (client: DocuTray, options?: Options) => Promise<unknown>;

const url = 'https://example.com/doc.pdf';
const base64 = 'JVBERi0=';
const file = Buffer.from('%PDF-1.7');
const documentTypeCode = 'invoice';
const documentTypeCodeOptions = ['invoice'];

const syncMethods: Array<[string, Call]> = [
  ['convert.run', (c, o) => c.convert.run({ url, documentTypeCode }, o)],
  ['convert.withRawResponse.run', (c, o) => c.convert.withRawResponse.run({ file, documentTypeCode }, o)],
  ['identify.run', (c, o) => c.identify.run({ url, documentTypeCodeOptions }, o)],
  ['identify.withRawResponse.run', (c, o) => c.identify.withRawResponse.run({ file, documentTypeCodeOptions }, o)],
];
const asyncMethods: Array<[string, Call]> = [
  ['convert.runAsync', (c, o) => c.convert.runAsync({ file, documentTypeCode }, o)],
  ['convert.withRawResponse.runAsync', (c, o) => c.convert.withRawResponse.runAsync({ base64, documentTypeCode }, o)],
  ['identify.runAsync', (c, o) => c.identify.runAsync({ file, documentTypeCodeOptions }, o)],
  ['identify.withRawResponse.runAsync', (c, o) => c.identify.withRawResponse.runAsync({ base64, documentTypeCodeOptions }, o)],
  ['split.create', (c, o) => c.split.create({ file, documentTypeCodeOptions }, o)],
  ['split.withRawResponse.create', (c, o) => c.split.withRawResponse.create({ url, documentTypeCodeOptions }, o)],
  ['steps.runAsync', (c, o) => c.steps.runAsync({ file, stepId: 's' }, o)],
  ['steps.runAsync (url)', (c, o) => c.steps.runAsync({ url, stepId: 's' }, o)],
  ['steps.withRawResponse.runAsync', (c, o) => c.steps.withRawResponse.runAsync({ base64, stepId: 's' }, o)],
];
const billableMethods = [...syncMethods, ...asyncMethods];

/** What Node.js' `fetch` throws: a TypeError with the network error in `cause`. */
function fetchError(cause: object): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error('network'), cause) });
}

const neverSent: Array<[string, unknown]> = [
  ['DNS failure', fetchError({ code: 'ENOTFOUND', syscall: 'getaddrinfo' })],
  ['connection refused', fetchError({ code: 'ECONNREFUSED', syscall: 'connect' })],
  ['temporary DNS failure', fetchError({ code: 'EAI_AGAIN', syscall: 'getaddrinfo' })],
  ['connect timeout', fetchError({ code: 'UND_ERR_CONNECT_TIMEOUT' })],
  ['unreachable network', fetchError({ code: 'ENETUNREACH', syscall: 'connect' })],
  ['unreachable host', fetchError({ code: 'EHOSTUNREACH', syscall: 'connect' })],
  ['connect timeout of the system', fetchError({ code: 'ETIMEDOUT', syscall: 'connect' })],
  ['dual stack, no address reachable', new TypeError('fetch failed', {
    cause: Object.assign(new AggregateError([
      Object.assign(new Error('v4'), { code: 'ETIMEDOUT', syscall: 'connect' }),
      Object.assign(new Error('v6'), { code: 'ENETUNREACH', syscall: 'connect' }),
    ]), { code: 'ETIMEDOUT' }),
  })],
  ['every address refused', new TypeError('fetch failed', {
    cause: new AggregateError([
      Object.assign(new Error('v6'), { code: 'ECONNREFUSED', syscall: 'connect' }),
      Object.assign(new Error('v4'), { code: 'ECONNREFUSED', syscall: 'connect' }),
    ]),
  })],
];
const maybeSent: Array<[string, unknown]> = [
  ['connection closed after sending', fetchError({ code: 'UND_ERR_SOCKET' })],
  ['connection reset', fetchError({ code: 'ECONNRESET', syscall: 'read' })],
  ['write error', fetchError({ code: 'EPIPE', syscall: 'write' })],
  ['socket timeout', fetchError({ code: 'ETIMEDOUT', syscall: 'read' })],
  ['timeout of an unknown call', fetchError({ code: 'ETIMEDOUT' })],
  ['host unreachable while reading', fetchError({ code: 'EHOSTUNREACH', syscall: 'read' })],
  ['one address refused, another one unclear', new TypeError('fetch failed', {
    cause: Object.assign(new AggregateError([
      Object.assign(new Error('v6'), { code: 'ECONNREFUSED' }),
      Object.assign(new Error('v4'), { code: 'ETIMEDOUT' }),
    ]), { code: 'ECONNREFUSED' }),
  })],
  ['unknown error', new Error('boom')],
  ['error without cause', new TypeError('fetch failed')],
];

type Fetch = NonNullable<ClientOptions['fetch']>;
const respond = (status: number, body: unknown = { error: 'x' }) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
/** Never answers; rejects when aborted, as `fetch` does. */
const hang = (_url: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

function setup(impl: (url: unknown, init?: RequestInit) => Promise<Response>, options: Partial<ClientOptions> = {}) {
  const fetch = vi.fn(impl);
  return { fetch, client: new DocuTray({ apiKey: 'k', maxRetries: 5, ...options, fetch: fetch as unknown as Fetch }) };
}

/** Runs every pending timer and returns the rejection of `promise`. */
async function failure(promise: Promise<unknown>): Promise<Error> {
  const settled = promise.then(() => { throw new Error('expected a rejection'); }, (error: Error) => error);
  await vi.runAllTimersAsync();
  return settled;
}

describe('billable requests', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  describe.each(billableMethods)('%s', (_name, call) => {
    it.each([429, 503])('retries a %i, up to maxRetries', async (status) => {
      const { fetch, client } = setup(respond(status), { maxRetries: 2 });
      const error = await failure(call(client));
      expect(error).toBeInstanceOf(APIError);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it.each([402, 408, 500, 502, 504])('does not retry a %i', async (status) => {
      const { fetch, client } = setup(respond(status));
      const error = await failure(call(client));
      expect(error).toBeInstanceOf(APIError);
      expect((error as APIError).body).toEqual({ error: 'x' });
      expect(fetch).toHaveBeenCalledTimes(1);
      // A 502 or 504 does not say whether the work goes on; the others do
      expect(error.message.includes('can be billed again')).toBe(status === 502 || status === 504);
    });

    it.each(neverSent)('retries when the request was never sent: %s', async (_case, cause) => {
      const { fetch, client } = setup(() => Promise.reject(cause), { maxRetries: 2 });
      const error = await failure(call(client));
      expect(error).toBeInstanceOf(APIConnectionError);
      expect(error.message).not.toContain('billed again');
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it.each(maybeSent)('does not retry when the request may have been sent: %s', async (_case, cause) => {
      const { fetch, client } = setup(() => Promise.reject(cause));
      const error = await failure(call(client, { maxRetries: 5 }));
      expect(error).toBeInstanceOf(APIConnectionError);
      expect(error.message).toContain('billed again');
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('does not retry a timeout and says that it can be billed again', async () => {
      const { fetch, client } = setup(hang);
      const error = await failure(call(client, { timeout: 1_000, maxRetries: 5 }));
      expect(error).toBeInstanceOf(APITimeoutError);
      expect(error.message).toMatch(/timed out after 1000ms.*may still be processing.*billed again/);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it.each(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])("reports fetch's own limit as a timeout: %s", async (code) => {
      const { fetch, client } = setup(() => Promise.reject(fetchError({ code })));
      const error = await failure(call(client));
      expect(error).toBeInstanceOf(APITimeoutError);
      expect(error.message).toContain('billed again');
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('retries a 503 but not the timeout that follows', async () => {
      let attempt = 0;
      const { fetch, client } = setup((u, init) => (attempt++ === 0 ? respond(503)() : hang(u, init)));
      expect(await failure(call(client))).toBeInstanceOf(APITimeoutError);
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });

  it('does not retry when the response body is cut', async () => {
    const { fetch, client } = setup(() => Promise.resolve(new Response(
      new ReadableStream({ start: (c) => c.error(fetchError({ code: 'UND_ERR_SOCKET' })) }),
      { headers: { 'content-type': 'application/json' } },
    )));
    expect(await failure(client.convert.run({ url, documentTypeCode }))).toBeInstanceOf(APIConnectionError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  describe('default timeout', () => {
    const elapsed = async (call: Call, clientOptions?: Partial<ClientOptions>, options?: Options) => {
      const { client } = setup(hang, clientOptions);
      const start = Date.now();
      let end = 0;
      const done = call(client, options).catch(() => { end = Date.now(); });
      await vi.runAllTimersAsync();
      await done;
      return end - start;
    };

    it.each(syncMethods)('%s waits 600 s unless a timeout is set', async (_name, call) => {
      expect(await elapsed(call)).toBe(600_000);
      expect(await elapsed(call, { timeout: undefined }, { timeout: undefined })).toBe(600_000);
      expect(await elapsed(call, { timeout: 60_000 })).toBe(60_000);
      expect(await elapsed(call, {}, { timeout: 60_000 })).toBe(60_000);
      expect(await elapsed(call, { timeout: 60_000 }, { timeout: 90_000 })).toBe(90_000);
    });

    it.each(asyncMethods)('%s keeps 60 s', async (_name, call) => {
      expect(await elapsed(call)).toBe(60_000);
    });
  });

  it('keeps retrying requests that are not billable', async () => {
    const { fetch, client } = setup(hang, { maxRetries: 2 });
    const error = await failure(client.convert.getStatus('id'));
    expect(error).toBeInstanceOf(APITimeoutError);
    expect(error.message).not.toContain('billed');
    expect(fetch).toHaveBeenCalledTimes(3);

    const other = setup(respond(500), { maxRetries: 2 });
    expect(await failure(other.client.documentTypes.list())).toBeInstanceOf(InternalServerError);
    expect(other.fetch).toHaveBeenCalledTimes(3);
  });

  it('polls with the default rules after runAsync()', async () => {
    let polls = 0;
    const { fetch, client } = setup((u, init) => {
      if (init!.method === 'POST') return respond(200, { conversion_id: 'c', status: 'ENQUEUED' })();
      // GETs are retried after a 500 and after the 60 s timeout, not 600 s
      polls++;
      if (polls === 1) return respond(500)();
      if (polls === 2) return hang(u, init);
      return respond(200, { conversion_id: 'c', status: 'SUCCESS' })();
    });
    const start = Date.now();
    const done = client.convert.runAsync({ file, documentTypeCode }, { maxRetries: 2 }).then((s) => s.wait());
    await vi.runAllTimersAsync();
    expect(await done).toMatchObject({ status: 'SUCCESS' });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(Date.now() - start).toBeLessThan(70_000);
  });

  it('exposes the quota of a 402', async () => {
    const body = { error: 'Monthly page quota exceeded', quota: 100, used: 101, resetDate: '2027-01-01T00:00:00.000Z' };
    const { client } = setup(respond(402, body));
    const error = await failure(client.convert.run({ url, documentTypeCode }));
    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error).toBeInstanceOf(APIError);
    expect(error).not.toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({ ...body, statusCode: 402, message: body.error, name: 'QuotaExceededError' });
  });
});

describe('billable requests over a real connection', () => {
  // MSW replaces fetch: these tests need the real one and its error shapes.
  beforeAll(() => { server.close(); });
  afterAll(() => { server.listen({ onUnhandledRequest: 'error' }); });

  /** Runs `call` against a local server and counts the requests that reach it. */
  async function count(onRequest: (socket: Socket) => void, call: Call, options: Options = {}) {
    let requests = 0;
    const sockets = new Set<Socket>();
    const local = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.once('data', () => {
        requests++;
        onRequest(socket);
      });
    });
    await new Promise<void>((resolve) => { local.listen(0, '127.0.0.1', resolve); });
    const baseURL = `http://127.0.0.1:${(local.address() as AddressInfo).port}`;
    try {
      const client = new DocuTray({ apiKey: 'k', baseURL, maxRetries: 3 });
      const error = await call(client, options).then(() => undefined, (e: unknown) => e);
      return { requests, error, baseURL };
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => { local.close(resolve); });
    }
  }

  const run: Call = (c, o) => c.convert.run({ file, documentTypeCode }, o);
  const upload: Call = (c, o) => c.convert.run({ file: Buffer.alloc(20_000_000), documentTypeCode }, o);
  const cutBody = (status: string) => (socket: Socket) => {
    socket.write(`HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"da`);
    setTimeout(() => socket.destroy(), 20);
  };

  it.each<[string, (socket: Socket) => void, Call, Options?]>([
    ['does not answer in time', () => {}, run, { timeout: 200 }],
    ['closes the connection', (socket) => { socket.end(); }, run],
    ['resets the connection', (socket) => { socket.resetAndDestroy(); }, run],
    ['drops the connection during the upload', (socket) => { socket.destroy(); }, upload],
    ['sends something that is not HTTP', (socket) => { socket.end('garbage\r\n\r\n'); }, run],
    ['cuts the body of a 200', cutBody('200 OK'), run],
    ['cuts the body of a 500', cutBody('500 Internal Server Error'), run],
  ])('sends one request when the server %s', async (_name, onRequest, call, options) => {
    const { requests, error } = await count(onRequest, call, options);
    expect(error).toBeInstanceOf(DocuTrayError);
    expect(requests).toBe(1);
  });

  it('retries a 503 whose body is cut', async () => {
    const { requests } = await count(cutBody('503 Service Unavailable'), run, { maxRetries: 1 });
    expect(requests).toBe(2);
  });

  it('retries a refused connection', async () => {
    const { baseURL } = await count((socket) => { socket.end(); }, run);
    const spy = vi.fn(globalThis.fetch);
    const client = new DocuTray({ apiKey: 'k', baseURL, maxRetries: 1, fetch: spy as unknown as Fetch });
    await expect(run(client)).rejects.toBeInstanceOf(APIConnectionError);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
