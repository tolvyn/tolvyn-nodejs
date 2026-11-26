/**
 * D8, design H, conditions H1 and H2. The tests in this file run in order: the first runs before any Google call.
 * H1: the hook is installed once and decides per call (AsyncLocalStorage); globalThis.fetch is never assigned around a
 *     call: one assignment in the whole file, the same function before, during and after 50 concurrent calls.
 * H2: every request outside a TOLVYN Google call reaches its server exactly as without the hook: method, path, raw
 *     headers in order, body bytes; also while TOLVYN Google calls are in flight, and for an app request to the proxy's
 *     own origin that asked to follow a redirect.
 */
import * as http from 'node:http';
import { Google } from '../src/google';
import { closeAll, forward, installProviderRedirect, listen, port, readBody, startProvider } from './helpers/sk-net';

const appSeen: string[] = [];
let proxyDelay = 0;
let sets = 0;
let cur: typeof fetch;

function recordRaw(list: string[]) {
  return async (req: http.IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    list.push(JSON.stringify({ m: req.method, u: req.url, h: req.rawHeaders, b: Buffer.concat(chunks).toString('base64') }));
  };
}

beforeAll(async () => {
  await startProvider();
  installProviderRedirect();
  // Count every assignment to globalThis.fetch from here on.
  cur = globalThis.fetch;
  Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => cur, set: (v) => { sets++; cur = v; } });
  const rec = recordRaw(appSeen);
  await listen('app', http.createServer(async (req, res) => {
    await rec(req);
    if (req.url === '/r') { res.writeHead(307, { location: '/t' }); res.end(); return; }
    res.end('ok');
  }));
  // The proxy stand-in: Google calls are forwarded (after a delay, so app calls overlap them); /r and /t are the app's.
  await listen('proxy', http.createServer(async (req, res) => {
    if (req.url === '/r') { await readBody(req); res.writeHead(307, { location: '/t' }); res.end(); return; }
    if (req.url === '/t') { await readBody(req); res.end('proxy-origin-ok'); return; }
    const b = await readBody(req);
    await new Promise((r) => setTimeout(r, proxyDelay));
    const up = await forward(req, b);
    res.writeHead(up.status, { 'content-type': 'application/json' });
    res.end(await up.text());
  }));
});
afterAll(closeAll);

async function appRequests(): Promise<string[]> {
  const base = `http://127.0.0.1:${port.app}`;
  const out: string[] = [];
  out.push(await (await fetch(`${base}/a`)).text());
  out.push(await (await fetch(new URL(`${base}/b?q=1`))).text());
  out.push(await (await fetch(new Request(`${base}/c`, { method: 'POST', body: 'abc', headers: { 'x-app': '1' } }))).text());
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('stream-body')); c.close(); } });
  out.push(await (await fetch(`${base}/d`, { method: 'POST', body: stream, duplex: 'half' } as RequestInit)).text());
  out.push(await (await fetch(`${base}/r`, { redirect: 'follow' })).text());
  return out;
}

const google = () => new Google({ tolvynApiKey: 'tlv_dummy_key', googleApiKey: 'provider-dummy-key', proxyUrl: `http://127.0.0.1:${port.proxy}/v1/proxy/google` })
  .getGenerativeModel({ model: 'gemini-x' });

let baseline: string[] = [];
let baselineText: string[] = [];

test('H2 baseline: the app requests before any TOLVYN Google call (the hook not installed yet)', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  baselineText = await appRequests();
  baseline = appSeen.splice(0);
  expect(baselineText).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  expect(baseline).toHaveLength(6); // /r and /t
  expect(sets).toBe(0);
});

test('H1: installed once; 50 concurrent calls never assign globalThis.fetch', async () => {
  await google().generateContent('hi');
  expect(sets).toBe(1);
  const installed = globalThis.fetch;
  await Promise.all(Array.from({ length: 50 }, () => google().generateContent('hi')));
  expect(sets).toBe(1);
  expect(globalThis.fetch).toBe(installed);
});

test('H2: after the hook is installed, the same app requests reach the server unchanged', async () => {
  const text = await appRequests();
  expect(text).toEqual(baselineText);
  expect(appSeen.splice(0)).toEqual(baseline);
});

test('H2: while TOLVYN Google calls are in flight, app requests are unchanged, and one to the proxy origin follows its redirect', async () => {
  proxyDelay = 300;
  const inFlight = Promise.all([google().generateContent('hi'), google().countTokens('hi')]);
  await new Promise((r) => setTimeout(r, 50));   // the TOLVYN calls are waiting on the proxy now
  const [text, proxyOrigin] = await Promise.all([
    appRequests(),
    fetch(`http://127.0.0.1:${port.proxy}/r`, { redirect: 'follow' }).then((r) => r.text()),
  ]);
  await inFlight;
  proxyDelay = 0;
  expect(text).toEqual(baselineText);
  expect(appSeen.splice(0)).toEqual(baseline);
  expect(proxyOrigin).toBe('proxy-origin-ok');
  expect(sets).toBe(1);
});
