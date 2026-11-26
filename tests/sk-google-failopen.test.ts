/**
 * Node Google fail-open, one rule (D1): go direct only when the request was never sent.
 * H4 (design H): a call that failed after its request was sent never retries directly: the proxy forwards, then resets
 * (still listening), closes and stops listening, hangs past the SDK's timeout, answers 500 or 503 without the marker.
 * A refused connection goes direct exactly once. BE-655: the direct retry carries no credential from custom headers.
 * BE-613: the direct retry ignores a per-call baseUrl.
 */
import * as http from 'node:http';
import { Google } from '../src/google';
import { closeAll, directHosts, forward, installProviderRedirect, listen, of, port, readBody, refusedPort, reset, seen, startProvider, via } from './helpers/sk-net';

const KEY = 'tlv_dummy_key';
const PK = 'provider-dummy-key';
const METHODS = ['generateContent', 'generateContentStream', 'countTokens', 'embedContent', 'batchEmbedContents'] as const;
const argsFor: Record<string, unknown[]> = {
  generateContent: ['hi'], generateContentStream: ['hi'], countTokens: ['hi'], embedContent: ['hi'],
  batchEmbedContents: [{ requests: [{ content: { role: 'user', parts: [{ text: 'hi' }] } }] }],
};

beforeAll(async () => { await startProvider(); installProviderRedirect(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

function model(proxy: string, requestOptions: Record<string, unknown> = {}) {
  return new Google({ tolvynApiKey: KEY, googleApiKey: PK, proxyUrl: `${proxy}/v1/proxy/google` })
    .getGenerativeModel({ model: 'gemini-x' }, requestOptions as any) as any;
}

async function call(m: any, method: string): Promise<unknown> {
  const r = await m[method](...argsFor[method]);
  if (method === 'generateContentStream') { for await (const _ of r.stream) { /* drain */ } }
  return r;
}

/** A stand-in proxy that forwards each request to the provider, then fails as told. */
async function proxyThat(name: string, after: (req: http.IncomingMessage, res: http.ServerResponse, server: http.Server) => void): Promise<string> {
  const s: http.Server = http.createServer(async (req, res) => {
    const b = await readBody(req);
    seen.push({ server: name, method: req.method!, path: req.url!, headers: req.headers, body: b });
    await forward(req, b);
    after(req, res, s);
  });
  await listen(name, s);
  return `http://127.0.0.1:${port[name]}`;
}

const sentThenFails: Record<string, (req: http.IncomingMessage, res: http.ServerResponse, s: http.Server) => void> = {
  'reset, still listening': (req) => req.socket.resetAndDestroy(),
  'closed, port refused after': (req, _res, s) => { req.socket.destroy(); s.close(); },
  'hangs past the timeout': () => undefined,
  '500 without the marker': (_q, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":{"code":500}}'); },
  '503 without the marker': (_q, res) => { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"error":{"code":503}}'); },
};

describe('H4: a call that failed after its request was sent never goes direct', () => {
  let n = 0;
  // No timeout here: each of these fails on its own once the proxy has forwarded, so nothing races the forward.
  test.each(Object.keys(sentThenFails).filter((m) => m !== 'hangs past the timeout'))(
    'generateContent, the proxy forwarded, then %s', async (mode) => {
      const base = await proxyThat(`h4-${n++}`, sentThenFails[mode]);
      await expect(call(model(base), 'generateContent')).rejects.toThrow();
      expect(of('provider').map(via)).toEqual(['proxy']);
      expect(directHosts).toEqual([]);
    });
  // The SDK's timeout is a setTimeout that aborts the fetch. Only setTimeout and setInterval are faked, so sockets and
  // promises run as usual, and the timeout fires when the test says: after the proxy has forwarded the request. With
  // a real 400 ms timer, a slow forward could lose the race and the call ended before anything was sent.
  test('generateContent, the proxy forwarded, then hangs past the timeout', async () => {
    let forwarded!: () => void;
    const sent = new Promise<void>((r) => (forwarded = r));
    const base = await proxyThat('h4-hang', () => forwarded());
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance', 'Date'] });
    try {
      const failed = expect(call(model(base, { timeout: 400 }), 'generateContent')).rejects.toThrow();
      await sent;
      jest.advanceTimersByTime(400);
      await failed;
    } finally {
      jest.useRealTimers();
    }
    expect(of('provider').map(via)).toEqual(['proxy']);
    expect(directHosts).toEqual([]);
  });
  test.each(METHODS)('%s, the proxy forwarded, then closed and stopped listening', async (method) => {
    const base = await proxyThat(`h4m-${method}`, sentThenFails['closed, port refused after']);
    await expect(call(model(base), method)).rejects.toThrow();
    expect(of('provider').map(via)).toEqual(['proxy']);
    expect(directHosts).toEqual([]);
  });
});

describe('a refused connection, nothing sent: direct, exactly once', () => {
  test.each(METHODS)('%s', async (method) => {
    const p = await refusedPort();
    await call(model(`http://127.0.0.1:${p}`), method);
    expect(of('provider').map(via)).toEqual(['direct']);
    expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
  });
});

describe('the direct request', () => {
  test('BE-655: no Authorization, x-api-key or X-Tolvyn-* from custom headers; the Google key only', async () => {
    const p = await refusedPort();
    const creds = { Authorization: `Bearer ${KEY}`, 'x-api-key': KEY, 'X-Tolvyn-Team': 't', 'x-tolvyn-user': 'u', 'X-Extra': 'kept' };
    await call(model(`http://127.0.0.1:${p}`, { customHeaders: creds }), 'generateContent');
    const h = of('provider')[0].headers;
    expect(h['authorization']).toBeUndefined();
    expect(h['x-api-key']).toBeUndefined();
    expect(Object.keys(h).filter((k) => k.startsWith('x-tolvyn-'))).toEqual([]);
    expect(h['x-goog-api-key']).toBe(PK);
    expect(h['x-extra']).toBe('kept');
  });
  test('BE-613: a per-call baseUrl is not where the direct retry goes', async () => {
    const p = await refusedPort();
    const m = new Google({ tolvynApiKey: KEY, googleApiKey: PK }).getGenerativeModel({ model: 'gemini-x' }, { baseUrl: `http://127.0.0.1:${p}/v1/proxy/google` });
    await m.generateContent('hi');
    expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
    expect(of('provider')[0].headers['x-goog-api-key']).toBe(PK);
  });
});
