/**
 * The proxy URL: https only, http only for loopback, by option and by TOLVYN_PROXY_URL, in every wrapper (BE-612); a
 * one-time warning naming the host when it is not proxy.tolvyn.io (BE-653).
 */
import { OpenAI } from '../src/client';
import { Anthropic } from '../src/anthropic';
import { DeepSeek } from '../src/deepseek';
import { Google } from '../src/google';

const KEY = 'tlv_dummy_key';
const make: Record<string, (proxyUrl?: string) => unknown> = {
  OpenAI: (proxyUrl) => new OpenAI({ tolvynApiKey: KEY, proxyUrl }),
  Anthropic: (proxyUrl) => new Anthropic({ tolvynApiKey: KEY, proxyUrl }),
  DeepSeek: (proxyUrl) => new DeepSeek({ tolvynApiKey: KEY, proxyUrl }),
  Google: (proxyUrl) => new Google({ tolvynApiKey: KEY, proxyUrl }),
};

let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { warn.mockRestore(); delete process.env.TOLVYN_PROXY_URL; });

describe.each(Object.keys(make))('%s', (name) => {
  test.each(['http://example.com/v1/proxy/x/', 'http://proxy.tolvyn.io/v1/proxy/x/', 'ftp://127.0.0.1/x', 'not a url'])(
    'refuses %s by option', (u) => {
      expect(() => make[name](u)).toThrow(/https:\/\/|valid URL/);
    });
  test('refuses http to another host by TOLVYN_PROXY_URL', () => {
    process.env.TOLVYN_PROXY_URL = 'http://203.0.113.9/v1/proxy/x/';
    expect(() => make[name]()).toThrow(/https:\/\//);
  });
  test.each(['http://localhost:1234/v1/proxy/x/', 'http://127.0.0.1:1234/v1/proxy/x/', 'http://[::1]:1234/v1/proxy/x/',
             'https://gateway.example.com/v1/proxy/x/'])('accepts %s', (u) => {
    expect(() => make[name](u)).not.toThrow();
  });
  test('the refusal names the URL without its user info or query', () => {
    expect(() => make[name]('http://user:secret@example.com/p?key=secret')).toThrow(/^(?!.*secret).*example\.com/s);
  });
});

describe('Google: a per-call baseUrl is held to the same rule', () => {
  test('http to another host is refused; https is accepted', () => {
    const g = new Google({ tolvynApiKey: KEY });
    expect(() => g.getGenerativeModel({ model: 'm' }, { baseUrl: 'http://example.com/v1/proxy/google' })).toThrow(/https:\/\//);
    expect(() => g.getGenerativeModel({ model: 'm' }, { baseUrl: 'https://gw-call.example.com/v1/proxy/google' })).not.toThrow();
  });
});

describe('the one-time warning', () => {
  test('a host other than proxy.tolvyn.io warns once, naming it, however many clients use it', () => {
    make.OpenAI('https://gw-once.example.com/v1/proxy/openai/');
    make.Anthropic('https://gw-once.example.com/v1/proxy/anthropic/');
    make.Google('https://gw-once.example.com/v1/proxy/google');
    const mine = warn.mock.calls.filter((c) => String(c[0]).includes('gw-once.example.com'));
    expect(mine).toHaveLength(1);
    expect(String(mine[0][0])).toMatch(/TOLVYN key and your prompts are sent to gw-once\.example\.com/);
  });
  test('a second host warns once more, for itself', () => {
    make.OpenAI('https://gw-two.example.com/v1/proxy/openai/');
    make.OpenAI('https://gw-two.example.com/v1/proxy/openai/');
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('gw-two.example.com'))).toHaveLength(1);
  });
  test('the default host does not warn', () => {
    for (const n of Object.keys(make)) make[n]();
    expect(warn).not.toHaveBeenCalled();
  });
});
