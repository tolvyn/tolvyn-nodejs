/**
 * The SK round's review fixes (26 Nov), Google:
 * - the per-call options argument (SingleRequestOptions): a baseUrl there is held to the proxy URL rule and its
 *   redirects are refused; an empty one keeps the proxy; the direct retry drops it and the credential headers
 *   (BE-612, BE-611, BE-613, BE-655);
 * - `{ baseUrl: undefined }` given to getGenerativeModel keeps the proxy (never Google's default host);
 * - a model from cached content goes through the proxy, in a scope (redirects refused), with no fail-open;
 * - "never sent" is not enough when an earlier attempt of the same call was sent: a retrying fetch wrapper outside
 *   ours does not turn a forwarded call into a direct one (BE-654);
 * - the hook is put back if something (a test framework, a mocking library) restores fetch.
 */
import * as http from 'node:http';
import { Google } from '../src/google';
import { closeAll, directHosts, forward, installProviderRedirect, listen, of, port, readBody, refusedPort, reset, seen, startProvider, via } from './helpers/sk-net';

const KEY = 'tlv_dummy_key';
const PK = 'provider-dummy-key';
const at = (name: string) => `http://127.0.0.1:${port[name]}`;
const client = (base: string) => new Google({ tolvynApiKey: KEY, googleApiKey: PK, proxyUrl: `${base}/v1/proxy/google` });
const model = (base: string, o?: Record<string, unknown>) => client(base).getGenerativeModel({ model: 'gemini-x' }, o as any) as any;
let fetchBeforeOurHook: typeof fetch;

beforeAll(async () => {
  await startProvider();
  installProviderRedirect();
  fetchBeforeOurHook = globalThis.fetch;
  await listen('other', http.createServer(async (req, res) => {
    seen.push({ server: 'other', method: req.method!, path: req.url!, headers: req.headers, body: await readBody(req) });
    res.end('{}');
  }), '127.0.0.1');
  await listen('ok', http.createServer(async (req, res) => {
    const b = await readBody(req);
    seen.push({ server: 'ok', method: req.method!, path: req.url!, headers: req.headers, body: b });
    const up = await forward(req, b);
    res.writeHead(up.status, { 'content-type': 'application/json' });
    res.end(await up.text());
  }));
  await listen('redir', http.createServer(async (req, res) => {
    seen.push({ server: 'redir', method: req.method!, path: req.url!, headers: req.headers, body: await readBody(req) });
    res.writeHead(307, { location: `http://localhost:${port.other}${req.url}` });
    res.end();
  }));
});
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('the per-call options argument', () => {
  test('a per-call baseUrl that breaks the proxy URL rule is refused, nothing sent', async () => {
    await expect(model(at('ok')).generateContent('hi', { baseUrl: 'http://example.com/v1/proxy/google' })).rejects.toThrow(/https/);
    expect(seen).toEqual([]);
    expect(directHosts).toEqual([]);
  });
  test('a per-call baseUrl: its redirect is refused, the other host gets nothing', async () => {
    await expect(model(at('ok')).generateContent('hi', { baseUrl: `${at('redir')}/v1/proxy/google` })).rejects.toThrow();
    expect(of('redir')).toHaveLength(1);
    expect(of('other')).toEqual([]);
  });
  test('a per-call baseUrl: undefined keeps the proxy, never Google', async () => {
    await model(at('ok')).generateContent('hi', { baseUrl: undefined });
    expect(of('ok')).toHaveLength(1);
    expect(directHosts).toEqual([]);
  });
  test('the direct retry drops a per-call baseUrl (BE-613) and the per-call credential headers (BE-655)', async () => {
    const m = model(`http://127.0.0.1:${await refusedPort()}`);
    const creds = { Authorization: `Bearer ${KEY}`, 'x-api-key': KEY, 'X-Tolvyn-Team': 't', 'X-Extra': 'kept' };
    await m.generateContent('hi', { baseUrl: `http://127.0.0.1:${await refusedPort()}/v1/proxy/google`, customHeaders: creds });
    expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
    const h = of('provider')[0].headers;
    expect([h['authorization'], h['x-api-key'], h['x-tolvyn-team'], h['x-goog-api-key'], h['x-extra']]).toEqual([undefined, undefined, undefined, PK, 'kept']);
  });
});

describe('a chat session\'s per-call options', () => {
  test('baseUrl: undefined keeps the proxy, never Google', async () => {
    await model(at('ok')).startChat().sendMessage('hi', { baseUrl: undefined });
    expect(of('ok')).toHaveLength(1);
    expect(directHosts).toEqual([]);
  });
  test('a baseUrl that breaks the proxy URL rule is refused, nothing sent', async () => {
    await expect(model(at('ok')).startChat().sendMessage('hi', { baseUrl: 'http://example.com/v1/proxy/google' })).rejects.toThrow(/https/);
    expect(seen).toEqual([]);
  });
});

test('getGenerativeModel with { baseUrl: undefined } keeps the proxy, never Google', async () => {
  await model(at('ok'), { baseUrl: undefined }).generateContent('hi');
  expect(of('ok')).toHaveLength(1);
  expect(directHosts).toEqual([]);
});

describe('a model from cached content', () => {
  const cached = { name: 'cachedContents/c1', model: 'models/gemini-x' };
  test('goes through the proxy, never Google', async () => {
    await (client(at('ok')).getGenerativeModelFromCachedContent(cached as any) as any).generateContent('hi');
    expect(of('ok')).toHaveLength(1);
    expect(directHosts).toEqual([]);
  });
  test('a redirect from the proxy is refused', async () => {
    await expect((client(at('redir')).getGenerativeModelFromCachedContent(cached as any) as any).generateContent('hi')).rejects.toThrow();
    expect(of('other')).toEqual([]);
  });
  test('no fail-open: a refused proxy is an error, nothing goes direct', async () => {
    const m = client(`http://127.0.0.1:${await refusedPort()}`).getGenerativeModelFromCachedContent(cached as any) as any;
    await expect(m.generateContent('hi')).rejects.toThrow();
    expect(directHosts).toEqual([]);
  });
});

test('BE-654: a retrying fetch wrapper outside ours: attempt 1 was forwarded, attempt 2 refused: never direct', async () => {
  await model(at('ok')).generateContent('hi'); // our hook installed first
  const inner = globalThis.fetch;
  globalThis.fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    try { return await (inner as any).call(this, input, init); } catch { return (inner as any).call(this, input, init); }
  } as typeof fetch;
  try {
    const s: http.Server = http.createServer(async (req) => {
      const b = await readBody(req);
      seen.push({ server: 'once', method: req.method!, path: req.url!, headers: req.headers, body: b });
      await forward(req, b);
      req.socket.destroy();
      s.close();
    });
    await listen('once', s);
    reset();
    await expect(model(at('once')).generateContent('hi')).rejects.toThrow();
    expect(of('provider').map(via)).toEqual(['proxy']);
    expect(directHosts).toEqual([]);
  } finally {
    globalThis.fetch = inner;
  }
});

test('BE-654: a fetch wrapper that retries a 5xx: attempt 1 answered 500, attempt 2 refused: never direct', async () => {
  await model(at('ok')).generateContent('hi');
  const inner = globalThis.fetch;
  globalThis.fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const r = await (inner as any).call(this, input, init);
    return r.status >= 500 ? (inner as any).call(this, input, init) : r;
  } as typeof fetch;
  try {
    const s: http.Server = http.createServer(async (req, res) => {
      const b = await readBody(req);
      seen.push({ server: 'once500', method: req.method!, path: req.url!, headers: req.headers, body: b });
      await forward(req, b);
      res.writeHead(500, { 'content-type': 'application/json', connection: 'close' });
      res.end('{"error":{"code":500}}');
      s.close();
    });
    await listen('once500', s);
    reset();
    await expect(model(at('once500')).generateContent('hi')).rejects.toThrow();
    expect(of('provider').map(via)).toEqual(['proxy']);
    expect(directHosts).toEqual([]);
  } finally {
    globalThis.fetch = inner;
  }
});

test('D1: a retry by the OpenAI SDK after a sent attempt never goes direct (x-stainless-retry-count)', async () => {
  const s: http.Server = http.createServer(async (req) => {
    const b = await readBody(req);
    seen.push({ server: 'gone', method: req.method!, path: req.url!, headers: req.headers, body: b });
    await forward(req, b);
    s.close();
    req.socket.resetAndDestroy();
  });
  await listen('gone', s);
  reset();
  const { OpenAI } = await import('../src/client');
  const c = new OpenAI({ tolvynApiKey: KEY, openAIApiKey: PK, proxyUrl: `${at('gone')}/v1/proxy/openai/`, maxRetries: 1 });
  await expect(c.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow();
  expect(of('gone')).toHaveLength(1);
  expect(of('provider').map(via)).toEqual(['proxy']);
  expect(directHosts).toEqual([]);
});

test('D1: a retry by the third provider\'s SDK after a sent attempt never goes direct (its attempts numbered by the wrapper)', async () => {
  const s: http.Server = http.createServer(async (req) => {
    const b = await readBody(req);
    seen.push({ server: 'gone2', method: req.method!, path: req.url!, headers: req.headers, body: b });
    await forward(req, b);
    s.close();
    req.socket.resetAndDestroy();
  });
  await listen('gone2', s);
  reset();
  const { Anthropic: Messages } = await import('../src/anthropic');
  const c = new Messages({ tolvynApiKey: KEY, anthropicApiKey: PK, proxyUrl: `${at('gone2')}/v1/proxy/anthropic/`, maxRetries: 1 });
  await expect(c.messages.create({ model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow();
  expect(of('gone2')).toHaveLength(1);
  expect(of('provider').map(via)).toEqual(['proxy']);
  expect(directHosts).toEqual([]);
});

test('the hook is put back after something restores fetch: a redirect is still refused', async () => {
  await model(at('ok')).generateContent('hi'); // our hook installed
  globalThis.fetch = fetchBeforeOurHook;       // what jest.restoreAllMocks, msw or nock do on teardown
  reset();
  await expect(model(at('redir')).generateContent('hi')).rejects.toThrow();
  expect(of('other')).toEqual([]);
});
