/** H3 (design H): another library's fetch wrapper installed AFTER ours: it wraps our hook, and the scope still reaches it. */
import { appRequests, at, closeAll, directHosts, installTraceWrapper, model, of, refusedPort, reset, setup, via } from './helpers/sk-hook-chain';

let plain: string[] = [];
beforeAll(async () => { await setup(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('our hook is installed by a first call; then the other wrapper wraps it', async () => {
  plain = await appRequests();
  await model(at('ok')).generateContent('hi');
  installTraceWrapper();
  reset();
  await model(at('ok')).generateContent('hi');
  expect(of('ok')[0].headers['traceparent']).toBeDefined();
});

test('a refused proxy still fails open, exactly once', async () => {
  await model(`http://127.0.0.1:${await refusedPort()}`).generateContent('hi');
  expect(directHosts).toEqual(['generativelanguage.googleapis.com']);
  expect(of('provider').map(via)).toEqual(['direct']);
});

test('a reset after the forward still does not', async () => {
  await expect(model(at('reset')).generateContent('hi')).rejects.toThrow();
  expect(directHosts).toEqual([]);
  expect(of('provider').map(via)).toEqual(['proxy']);
});

test('the app requests carry only the other wrapper\'s change', async () => {
  const now = await appRequests();
  const strip = (r: string) => { const o = JSON.parse(r); const h: string[] = o.h; const i = h.findIndex((x) => x.toLowerCase() === 'traceparent');
    if (i >= 0) h.splice(i, 2); return JSON.stringify(o); };
  expect(now.every((r) => r.includes('traceparent'))).toBe(true);
  expect(now.map(strip)).toEqual(plain.map(strip));
});
