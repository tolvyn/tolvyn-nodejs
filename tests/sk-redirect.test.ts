/**
 * BE-611: a proxy URL answering 302 or 307 to another host gives that host nothing: no request at all, so no TOLVYN key
 * and no X-Tolvyn-* header, for every wrapper, fail-open on and off; the call rejects with a clear error.
 */
import { OpenAI } from '../src/client';
import { Anthropic } from '../src/anthropic';
import { DeepSeek } from '../src/deepseek';
import { Google } from '../src/google';
import { closeAll, installProviderRedirect, listen, of, port, recorder, reset, startProvider, answer } from './helpers/sk-net';

const KEY = 'tlv_dummy_key';
const PK = 'provider-dummy-key';

beforeAll(async () => {
  await startProvider();
  installProviderRedirect();
  await listen('elsewhere', recorder('elsewhere', (req, res) => answer(req, res)), 'localhost');
  for (const code of [302, 307]) {
    await listen(`r${code}`, recorder(`r${code}`, (req, res) => {
      res.writeHead(code, { location: `http://localhost:${port.elsewhere}${req.url}` });
      res.end();
    }));
  }
});
afterAll(closeAll);
beforeEach(() => { reset(); jest.spyOn(console, 'warn').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

const msgs = [{ role: 'user' as const, content: 'hi' }];
const calls: Record<string, (base: string, failOpen: boolean) => Promise<unknown>> = {
  OpenAI: (b, fo) => new OpenAI({ tolvynApiKey: KEY, openAIApiKey: fo ? PK : undefined, failOpen: fo, proxyUrl: `${b}/v1/proxy/openai/`, maxRetries: 0, team: 't' }).chat.completions.create({ model: 'm', messages: msgs }),
  DeepSeek: (b, fo) => new DeepSeek({ tolvynApiKey: KEY, deepSeekApiKey: fo ? PK : undefined, failOpen: fo, proxyUrl: `${b}/v1/proxy/deepseek/`, maxRetries: 0, team: 't' }).chat.completions.create({ model: 'm', messages: msgs }),
  Anthropic: (b, fo) => new Anthropic({ tolvynApiKey: KEY, anthropicApiKey: fo ? PK : undefined, failOpen: fo, proxyUrl: `${b}/v1/proxy/anthropic/`, maxRetries: 0, team: 't' }).messages.create({ model: 'm', max_tokens: 1, messages: msgs }),
  Google: (b, fo) => new Google({ tolvynApiKey: KEY, googleApiKey: fo ? PK : undefined, failOpen: fo, proxyUrl: `${b}/v1/proxy/google`, team: 't' }).getGenerativeModel({ model: 'gemini-x' }).generateContent('hi'),
  'Google chat': (b, fo) => new Google({ tolvynApiKey: KEY, googleApiKey: fo ? PK : undefined, failOpen: fo, proxyUrl: `${b}/v1/proxy/google`, team: 't' }).getGenerativeModel({ model: 'gemini-x' }).startChat().sendMessage('hi'),
};

describe.each(Object.keys(calls))('%s', (name) => {
  test.each([[302, true], [302, false], [307, true], [307, false]])('a %i from the proxy, fail-open %s: the other host gets nothing', async (code, fo) => {
    const err = await calls[name](`http://127.0.0.1:${port[`r${code}`]}`, fo as boolean).then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    expect(String((err as Error)?.message ?? err) + String((err as any)?.cause?.message ?? '')).toMatch(/redirect/i);
    expect(of(`r${code}`)).toHaveLength(1);
    expect(of('elsewhere')).toHaveLength(0);
    expect(of('provider')).toHaveLength(0);       // and it did not go direct either: the proxy answered
  });
});
