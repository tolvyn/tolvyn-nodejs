/**
 * H3 (design H), the bypass: a library that replaces fetch after ours without calling the one it found. Our hook
 * carries a mark; a TOLVYN Google call that finds the global fetch without it puts the hook back around whatever is
 * there, so the call is still checked: a refused proxy fails open once, a reset after the forward does not.
 */
import { at, closeAll, directHosts, installReplacingLibrary, model, of, refusedPort, reset, setup, via } from './helpers/sk-hook-chain';

beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('after the replacement, the next call puts the hook back: a refused proxy fails open, exactly once', async () => {
  const m = model(`http://127.0.0.1:${await refusedPort()}`); // built before the replacement: only the call can put it back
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
