/**
 * H3's scenarios, shared by the before/after/bypass files (each its own jest environment, so its own globalThis).
 * The other library is an OpenTelemetry-style wrapper: it adds a traceparent header and calls the fetch it found.
 */
import * as http from 'node:http';
import { Google } from '../../src/google';
import { closeAll, directHosts, forward, installProviderRedirect, listen, of, port, readBody, refusedPort, reset, seen, startProvider, via } from './sk-net';

export { closeAll, directHosts, of, reset, via };
export const appSeen: string[] = [];

export function installTraceWrapper(): void {
  const inner = globalThis.fetch;
  globalThis.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('traceparent', '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01');
    return (inner as any).call(this, input, { ...(init ?? {}), headers });
  } as typeof fetch;
}

/** A library that replaces fetch outright, never calling the one it found. */
export function installReplacingLibrary(): void {
  const original = (globalThis as any).__skProviderRedirect as typeof fetch;
  globalThis.fetch = function (this: unknown, ...args: unknown[]) { return (original as any).apply(this, args); } as typeof fetch;
}

export async function setup(): Promise<void> {
  await startProvider();
  installProviderRedirect();
  (globalThis as any).__skProviderRedirect = globalThis.fetch;
  await listen('app', http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    appSeen.push(JSON.stringify({ m: req.method, u: req.url, h: req.rawHeaders, b: Buffer.concat(chunks).toString('base64') }));
    res.end('ok');
  }));
  await listen('ok', http.createServer(async (req, res) => {
    const b = await readBody(req);
    seen.push({ server: 'ok', method: req.method!, path: req.url!, headers: req.headers, body: b });
    const up = await forward(req, b);
    res.writeHead(up.status, { 'content-type': 'application/json' });
    res.end(await up.text());
  }));
  await listen('reset', http.createServer(async (req) => {
    const b = await readBody(req);
    seen.push({ server: 'reset', method: req.method!, path: req.url!, headers: req.headers, body: b });
    await forward(req, b);
    req.socket.resetAndDestroy();
  }));
}

export const model = (base: string) => new Google({ tolvynApiKey: 'tlv_dummy_key', googleApiKey: 'provider-dummy-key', proxyUrl: `${base}/v1/proxy/google` })
  .getGenerativeModel({ model: 'gemini-x' });

export const at = (name: string) => `http://127.0.0.1:${port[name]}`;
export { refusedPort };

export async function appRequests(): Promise<string[]> {
  const base = at('app');
  await (await fetch(`${base}/a`)).text();
  await (await fetch(`${base}/c`, { method: 'POST', body: 'abc', headers: { 'x-app': '1' } })).text();
  return appSeen.splice(0);
}
