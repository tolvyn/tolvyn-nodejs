/**
 * Loopback stand-ins for the SK round's tests. Two host names stand for two hosts: 127.0.0.1 is "the proxy",
 * localhost is "another host". A provider host (api.openai.com, generativelanguage.googleapis.com, ...) is rewritten
 * to a stand-in by ONE wrapper installed once per test file, never by a per-test spy: the hook tests count every
 * assignment to globalThis.fetch.
 */
import * as http from 'node:http';
import * as net from 'node:net';
import { AddressInfo } from 'node:net';

export type Rec = { server: string; method: string; path: string; headers: http.IncomingHttpHeaders; body: string };
export const seen: Rec[] = [];
export const directHosts: string[] = [];
const servers: net.Server[] = [];
export const port: Record<string, number> = {};

export function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((r) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => r(b));
  });
}

export function listen(name: string, s: net.Server, host = '127.0.0.1'): Promise<number> {
  servers.push(s);
  return new Promise((r) => s.listen(0, host, () => r((port[name] = (s.address() as AddressInfo).port))));
}

export async function closeAll(): Promise<void> {
  for (const s of servers.splice(0)) {
    (s as http.Server).closeAllConnections?.();
    await new Promise((r) => s.close(() => r(null)));
  }
}

/** A port nothing listens on: bound, noted, closed. */
export async function refusedPort(): Promise<number> {
  const s = net.createServer();
  const p = await new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
  await new Promise((r) => s.close(() => r(null)));
  return p;
}

/** A body each SDK accepts as a success, by path. */
export function answer(req: http.IncomingMessage, res: http.ServerResponse): void {
  const p = req.url ?? '';
  if (p.includes('streamGenerateContent')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"candidates":[{"content":{"parts":[{"text":"ok"}],"role":"model"}}]}\n\n');
    return;
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({
    id: 'x', object: 'chat.completion', created: 0, model: 'm', choices: [], type: 'message', role: 'assistant',
    content: [], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 },
    candidates: [{ content: { parts: [{ text: 'ok' }], role: 'model' } }], totalTokens: 1,
    embedding: { values: [0] }, embeddings: [{ values: [0] }],
  }));
}

export function recorder(name: string, then: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void): http.Server {
  return http.createServer(async (req, res) => {
    const b = await readBody(req);
    seen.push({ server: name, method: req.method!, path: req.url!, headers: req.headers, body: b });
    then(req, res, b);
  });
}

export const of = (name: string) => seen.filter((r) => r.server === name);
export const via = (r: Rec) => String(r.headers['x-via'] ?? 'direct');
export const hasSecret = (r: Rec, s: string) => JSON.stringify(r.headers).includes(s) || r.body.includes(s) || r.path.includes(s);

/** The provider stand-in: records every request, answers success. */
export async function startProvider(): Promise<void> {
  await listen('provider', recorder('provider', (req, res) => answer(req, res)));
}

/** Forward to the provider stand-in as the proxy would (marked x-via: proxy), then return its response. */
export async function forward(req: http.IncomingMessage, body: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port.provider}${req.url}`, {
    method: req.method, headers: { 'content-type': 'application/json', 'x-via': 'proxy' }, body: body || undefined,
  });
}

/**
 * Once per file, before any SDK call: provider hosts go to the provider stand-in. It passes every other call through
 * with the same `this` and the same arguments, so it adds nothing a byte comparison could see.
 */
export function installProviderRedirect(): void {
  const inner = globalThis.fetch;
  const w = function (this: unknown, ...args: unknown[]) {
    const input = args[0] as RequestInfo | URL;
    const u = new URL(input instanceof Request ? input.url : String(input));
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
      directHosts.push(u.hostname);
      u.protocol = 'http:'; u.hostname = '127.0.0.1'; u.port = String(port.provider);
      return (inner as any).call(this, u.toString(), args[1]);
    }
    return (inner as any).apply(this, args);
  };
  globalThis.fetch = w as typeof fetch;
}

export function reset(): void {
  seen.length = 0;
  directHosts.length = 0;
}
