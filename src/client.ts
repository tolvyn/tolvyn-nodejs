/**
 * TOLVYN OpenAI wrapper — thin drop-in over the official openai package.
 */
import OpenAIBase, { ClientOptions } from 'openai';
import { makeFailOpenFetch, makeGuardedFetch } from './failopen.js';
import { resolveProxyUrl } from './proxyurl.js';

const OPENAI_DEFAULT_PROXY_URL = 'https://proxy.tolvyn.io/v1/proxy/openai/';
const OPENAI_DIRECT_URL = 'https://api.openai.com/v1';

export interface TolvynOpenAIOptions
  extends Omit<ClientOptions, 'apiKey' | 'baseURL'> {
  tolvynApiKey?: string;
  proxyUrl?: string;
  team?: string;
  service?: string;
  feature?: string;
  agent?: string;
  user?: string;
  endCustomer?: string;
  failOpen?: boolean;
  openAIApiKey?: string;
}

export class OpenAI extends OpenAIBase {
  public readonly _tolvynFailOpen: boolean;
  public readonly _tolvynFallbackKey: string | undefined;
  public readonly _tolvynProxyUrl: string;

  constructor(options: TolvynOpenAIOptions = {}) {
    const tolvynApiKey = options.tolvynApiKey ?? process.env['TOLVYN_API_KEY'];
    if (!tolvynApiKey) {
      throw new Error(
        'tolvynApiKey required. Set TOLVYN_API_KEY env var or pass tolvynApiKey.'
      );
    }

    const proxyUrl = resolveProxyUrl(options.proxyUrl, OPENAI_DEFAULT_PROXY_URL);

    const defaultHeaders: Record<string, string> = {};
    if (options.team)        defaultHeaders['X-Tolvyn-Team']         = options.team;
    if (options.service)     defaultHeaders['X-Tolvyn-Service']      = options.service;
    if (options.feature)     defaultHeaders['X-Tolvyn-Feature']      = options.feature;
    if (options.agent)       defaultHeaders['X-Tolvyn-Agent']        = options.agent;
    if (options.user)        defaultHeaders['X-Tolvyn-User']         = options.user;
    if (options.endCustomer) defaultHeaders['X-Tolvyn-End-Customer'] = options.endCustomer;

    const fallbackKey = options.openAIApiKey ?? process.env['OPENAI_API_KEY'];
    const failOpen = options.failOpen ?? true;

    const {
      tolvynApiKey: _tk, proxyUrl: _pu, team: _t, service: _sv,
      feature: _f, agent: _a, user: _u, endCustomer: _ec,
      failOpen: _fo, openAIApiKey: _oak,
      ...rest
    } = options;

    const superOptions: ClientOptions = {
      ...rest,
      apiKey: tolvynApiKey,
      baseURL: proxyUrl,
      defaultHeaders,
    };

    // Redirects are refused with fail-open on or off (BE-611); a caller's own fetch is wrapped, not replaced.
    superOptions.fetch = failOpen && fallbackKey && !superOptions.fetch
      ? makeFailOpenFetch(fallbackKey, OPENAI_DIRECT_URL, 'OpenAI')
      : makeGuardedFetch(superOptions.fetch);

    super(superOptions);

    this._tolvynFailOpen = failOpen;
    this._tolvynFallbackKey = fallbackKey;
    this._tolvynProxyUrl = proxyUrl;
  }
}
