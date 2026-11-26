/** H3 (design H): another library's fetch wrapper installed BEFORE ours. In order: the first test runs before any Google call. */
import { appRequests, at, closeAll, directHosts, installTraceWrapper, model, of, refusedPort, reset, setup, via } from './helpers/sk-hook-chain';

let withTraceOnly: string[] = [];
beforeAll(async () => { await setup(); installTraceWrapper(); });
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('the app requests with only the other wrapper installed (our hook not yet)', async () => {
  withTraceOnly = await appRequests();
  expect(withTraceOnly.every((r) => r.includes('traceparent'))).toBe(true);
});

test('a TOLVYN Google call still carries the other wrapper\'s header to the proxy', async () => {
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

test('the app requests are what the other wrapper alone sent', async () => {
  expect(await appRequests()).toEqual(withTraceOnly);
});
