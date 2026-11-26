/**
 * H1 (design H), the first calls at once: 20 TOLVYN Google calls started together, before the hook exists, share one
 * probe of the global fetch, so the hook is put in place exactly once.
 */
import { at, closeAll, model, of, reset, setup } from './helpers/sk-hook-chain';

beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('20 first calls at once: globalThis.fetch is assigned once', async () => {
  let cur = globalThis.fetch;
  let sets = 0;
  Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => cur, set: (v) => { sets++; cur = v; } });
  await Promise.all(Array.from({ length: 20 }, () => model(at('ok')).generateContent('hi')));
  expect(sets).toBe(1);
  expect(of('ok')).toHaveLength(20);
});
