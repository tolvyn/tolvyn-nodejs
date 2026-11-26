/**
 * H3 (design H), the bypass: a library that replaces fetch after ours without calling the one it found. Our hook never
 * sees the call, so nothing records "never sent" and the call never goes direct. The hook is not put over an unknown
 * fetch (that would stack hooks, H1); a call that succeeded without passing through it warns once.
 */
import { at, closeAll, directHosts, installReplacingLibrary, model, of, refusedPort, reset, setup } from './helpers/sk-hook-chain';

let warn: jest.SpyInstance;
beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('after the replacement, a refused proxy does not fail open; a call that bypassed the hook warns once', async () => {
  const m = model(`http://127.0.0.1:${await refusedPort()}`);
  await model(at('ok')).generateContent('hi');        // our hook installed (this call reaches the provider, via the proxy)
  installReplacingLibrary();
  reset();
  await expect(m.generateContent('hi')).rejects.toThrow();
  await expect(m.generateContent('hi')).rejects.toThrow();
  expect(directHosts).toEqual([]);
  expect(of('provider')).toEqual([]);
  expect(warn.mock.calls.filter((c) => /fetch hook/.test(String(c[0])))).toHaveLength(0); // failures do not prove a bypass
  await model(at('ok')).generateContent('hi');
  await model(at('ok')).generateContent('hi');
  expect(warn.mock.calls.filter((c) => /fetch hook/.test(String(c[0])))).toHaveLength(1);
});
