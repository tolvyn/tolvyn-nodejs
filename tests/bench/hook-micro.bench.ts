/**
 * Gate 2: the hook's own cost, isolated (not a test; not published). The hook is installed over a stub fetch that
 * answers at once, so only the hook is timed: outside a scope (every other request in the app), and inside a TOLVYN
 * Google call's scope (one scope per call, as the wrapper makes it). Rounds alternate to cancel warm-up order.
 */
import { inGoogleCall, installGoogleFetchHook } from '../../src/googlefetch';

const N = 100_000;
const ROUNDS = 5;
const res = new Response(null, { status: 200 });
const stub = (async () => res) as unknown as typeof fetch;

test('hook cost per call', async () => {
  globalThis.fetch = stub;
  await installGoogleFetchHook();
  const hooked = globalThis.fetch;
  const url = 'http://127.0.0.1:9/v1/proxy/google/v1beta/models/m:generateContent';
  const loop = async (f: () => Promise<unknown>) => { const t = process.hrtime.bigint(); for (let i = 0; i < N; i++) await f(); return Number(process.hrtime.bigint() - t) / N; };
  const r = { stub: [] as number[], pass: [] as number[], scoped: [] as number[], scopeOnly: [] as number[] };
  for (let k = 0; k < ROUNDS; k++) {
    r.stub.push(await loop(() => stub(url)));
    r.pass.push(await loop(() => hooked(url)));
    r.scoped.push(await loop(() => inGoogleCall(url, () => hooked(url, { method: 'POST' })).result));
    r.scopeOnly.push(await loop(() => inGoogleCall(url, () => stub(url)).result));
  }
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  console.log([
    `N = ${N} per round, ${ROUNDS} rounds, median of rounds, Node ${process.version}`,
    `stub fetch alone:                          ${med(r.stub).toFixed(0)} ns per call`,
    `through the hook, outside any scope:       ${med(r.pass).toFixed(0)} ns (+${(med(r.pass) - med(r.stub)).toFixed(0)} ns)`,
    `a scope with a stub fetch (no hook):       ${med(r.scopeOnly).toFixed(0)} ns (+${(med(r.scopeOnly) - med(r.stub)).toFixed(0)} ns)`,
    `a TOLVYN call's scope through the hook:    ${med(r.scoped).toFixed(0)} ns (+${(med(r.scoped) - med(r.stub)).toFixed(0)} ns)`,
  ].join('\n'));
}, 300_000);
