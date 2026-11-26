/**
 * Gate 2's latency numbers for D8 (not a test; not published: `files` is dist and src). Loopback only.
 *   node node_modules/.bin/jest --rootDir . --testMatch '**' + '/bench/*.bench.ts'
 * Design H: per-call cost of the hook, as the time of a generateContent through a stand-in that answers at once:
 *   (1) the raw Google SDK before the hook exists, (2) TOLVYN calls through the hook, (3) the raw SDK again, now
 *   passing through the hook outside any scope (what every other request in the app pays).
 * Design P: one TCP connect to the proxy before sending, once per 30 s window: a loopback connect here; on the
 *   internet the founder's F8 measurement (curl time_connect to proxy.tolvyn.io).
 */
import * as http from 'node:http';
import * as net from 'node:net';
import { AddressInfo } from 'node:net';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { Google } from '../../src/google';

const N = 2000;
let server: http.Server;
let port = 0;
const BODY = JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }], role: 'model' } }] });

beforeAll(async () => {
  server = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(BODY); }); });
  port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r((server.address() as AddressInfo).port)));
});
afterAll(async () => { server.closeAllConnections(); await new Promise((r) => server.close(() => r(null))); });

function stats(ns: bigint[]): { median: number; p99: number } {
  const us = ns.map((x) => Number(x) / 1000).sort((a, b) => a - b);
  return { median: us[Math.floor(us.length / 2)], p99: us[Math.floor(us.length * 0.99)] };
}
async function time(f: () => Promise<unknown>): Promise<{ median: number; p99: number }> {
  for (let i = 0; i < 200; i++) await f();              // warm up
  const out: bigint[] = [];
  for (let i = 0; i < N; i++) { const t = process.hrtime.bigint(); await f(); out.push(process.hrtime.bigint() - t); }
  return stats(out);
}

test('latency', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const base = `http://127.0.0.1:${port}/v1/proxy/google`;
  const raw = new GoogleGenerativeAI('k').getGenerativeModel({ model: 'm' }, { baseUrl: base });
  const before = await time(() => raw.generateContent('hi'));
  const tolvyn = new Google({ tolvynApiKey: 'tlv_dummy_key', googleApiKey: 'g', proxyUrl: base }).getGenerativeModel({ model: 'm' });
  const viaHook = await time(() => tolvyn.generateContent('hi'));
  const after = await time(() => raw.generateContent('hi'));
  const connect = await time(() => new Promise<void>((r, j) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); r(); }); s.on('error', j); }));
  const line = (k: string, v: { median: number; p99: number }) => `${k.padEnd(58)} median ${v.median.toFixed(1)} µs   p99 ${v.p99.toFixed(1)} µs`;
  console.log([
    `N = ${N} each, loopback, Node ${process.version}`,
    line('raw SDK, no hook installed', before),
    line('TOLVYN Google call (wrapper + scope + hook)', viaHook),
    line('raw SDK, hook installed (an app request outside any scope)', after),
    line('design P: one TCP connect (paid once per 30 s window)', connect),
    `H, TOLVYN call minus raw SDK: median ${(viaHook.median - before.median).toFixed(1)} µs; ` +
      `pass-through minus raw: median ${(after.median - before.median).toFixed(1)} µs`,
  ].join('\n'));
}, 120_000);
