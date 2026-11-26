/**
 * H1 (design H), no stacking: a wrapper installed after ours that re-wraps whenever its own mark is missing (as
 * Next.js's patchFetch does per request) must not grow the chain. Our hook goes back only around a fetch it wrapped
 * before (a restore), never around an unknown wrapper on top of it.
 */
import { at, closeAll, directHosts, model, of, refusedPort, reset, setup, via } from './helpers/sk-hook-chain';

beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

function patchLikeNext(): void {
  const cur = globalThis.fetch as typeof fetch & { __patched?: boolean };
  if (cur.__patched) return;
  const w = function (this: unknown, ...a: unknown[]) { return (cur as any).apply(this, a); } as typeof fetch & { __patched?: boolean };
  w.__patched = true;
  globalThis.fetch = w;
}

test('20 calls, the other wrapper re-patching before each: the chain does not grow', async () => {
  await model(at('ok')).generateContent('hi'); // our hook installed
  let cur = globalThis.fetch;
  let sets = 0;
  Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => cur, set: (v) => { sets++; cur = v; } });
  for (let i = 0; i < 20; i++) {
    patchLikeNext();
    await model(at('ok')).generateContent('hi');
  }
  expect(sets).toBe(1); // the other wrapper's one wrap; ours is never put over it
  reset();
  await model(`http://127.0.0.1:${await refusedPort()}`).generateContent('hi'); // our hook is still reached
  expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
  expect(of('provider').map(via)).toEqual(['direct']);
});
