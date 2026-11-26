/**
 * H3 (D8), the bypass: a library that replaces fetch without calling the one it found. Our hook never sees the call, so
 * nothing records "never sent", so the call never goes direct; the wrapper notices it was not called and warns once.
 */
import { at, closeAll, directHosts, installReplacingLibrary, model, of, refusedPort, reset, setup } from './helpers/sk-hook-chain';

let warn: jest.SpyInstance;
beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('after the replacement, a refused proxy does not fail open, and the wrapper warns once', async () => {
  await model(at('ok')).generateContent('hi');        // our hook installed (this call reaches the provider, via the proxy)
  installReplacingLibrary();
  reset();
  const p = await refusedPort();
  await expect(model(`http://127.0.0.1:${p}`).generateContent('hi')).rejects.toThrow();
  await expect(model(`http://127.0.0.1:${p}`).generateContent('hi')).rejects.toThrow();
  expect(directHosts).toEqual([]);
  expect(of('provider')).toEqual([]);
  const mine = warn.mock.calls.filter((c) => /fetch hook/.test(String(c[0])));
  expect(mine).toHaveLength(1);
});
