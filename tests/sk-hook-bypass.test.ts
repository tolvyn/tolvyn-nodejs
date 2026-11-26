/**
 * H3 (design H), the bypass: a library that replaces fetch after ours without calling the one it found. The next
 * TOLVYN Google call finds an unknown global fetch and probes it once (a request the hook answers itself, nothing
 * sent). The probe does not reach the hook, so the hook goes over that fetch: the call is checked again (a redirect is
 * refused, fail-open sees the connection), and nothing stacks, since ours is not in that fetch's chain.
 */
import { at, closeAll, directHosts, installReplacingLibrary, model, of, refusedPort, reset, setup, via } from './helpers/sk-hook-chain';

beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('after the replacement, the next call is checked again: a refused proxy fails open, exactly once', async () => {
  const m = model(`http://127.0.0.1:${await refusedPort()}`); // built before the replacement: only the call can fix it
  await model(at('ok')).generateContent('hi');        // our hook installed (this call reaches the provider, via the proxy)
  installReplacingLibrary();
  reset();
  await m.generateContent('hi');
  expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
  expect(of('provider').map(via)).toEqual(['direct']);
});

test('and a reset after the forward still does not', async () => {
  await expect(model(at('reset')).generateContent('hi')).rejects.toThrow();
  expect(directHosts).toEqual([]);
  expect(of('provider').map(via)).toEqual(['proxy']);
});

test('the replacement is probed once, not on every call', async () => {
  const before = globalThis.fetch;
  for (let i = 0; i < 5; i++) await model(at('ok')).generateContent('hi');
  expect(globalThis.fetch).toBe(before);
});
