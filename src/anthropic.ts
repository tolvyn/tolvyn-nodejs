/**
 * TOLVYN Anthropic wrapper — thin drop-in over @anthropic-ai/sdk.
 */
import AnthropicBase, { ClientOptions } from '@anthropic-ai/sdk';
import { makeFailOpenFetch, makeGuardedFetch } from './failopen.js';
import { resolveProxyUrl } from './proxyurl.js';

const ANTHROPIC_DEFAULT_PROXY_URL = 'https://proxy.tolvyn.io/v1/proxy/anthropic/';
const ANTHROPIC_DIRECT_URL = 'https://api.anthropic.com';

export interface TolvynAnthropicOptions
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
  anthropicApiKey?: string;
}

export class Anthropic extends AnthropicBase {
  public readonly _tolvynFailOpen: boolean;
  public readonly _tolvynFallbackKey: string | undefined;

  constructor(options: TolvynAnthropicOptions = {}) {
    const tolvynApiKey = options.tolvynApiKey ?? process.env['TOLVYN_API_KEY'];
    if (!tolvynApiKey) {
      throw new Error(
        'tolvynApiKey required. Set TOLVYN_API_KEY env var or pass tolvynApiKey.'
      );
    }

    const proxyUrl = resolveProxyUrl(options.proxyUrl, ANTHROPIC_DEFAULT_PROXY_URL);

    const defaultHeaders: Record<string, string> = {};
    if (options.team)        defaultHeaders['X-Tolvyn-Team']         = options.team;
    if (options.service)     defaultHeaders['X-Tolvyn-Service']      = options.service;
    if (options.feature)     defaultHeaders['X-Tolvyn-Feature']      = options.feature;
    if (options.agent)       defaultHeaders['X-Tolvyn-Agent']        = options.agent;
    if (options.user)        defaultHeaders['X-Tolvyn-User']         = options.user;
    if (options.endCustomer) defaultHeaders['X-Tolvyn-End-Customer'] = options.endCustomer;

    const fallbackKey = options.anthropicApiKey ?? process.env['ANTHROPIC_API_KEY'];
    const failOpen = options.failOpen ?? true;

    const {
      tolvynApiKey: _tk, proxyUrl: _pu, team: _t, service: _sv,
      feature: _f, agent: _a, user: _u, endCustomer: _ec,
      failOpen: _fo, anthropicApiKey: _aak,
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
      ? makeFailOpenFetch(fallbackKey, ANTHROPIC_DIRECT_URL, 'Anthropic')
      : makeGuardedFetch(superOptions.fetch);

    super(superOptions);

    this._tolvynFailOpen = failOpen;
    this._tolvynFallbackKey = fallbackKey;
  }

  // This SDK (0.20) does not number its retries, and the fail-open fetch goes direct only on a first attempt (D1:
  // a retry may follow an attempt that was sent). Each retry passes the same options object back through
  // prepareRequest, so the attempts are counted here and sent as the header the other SDKs send.
  private readonly _tolvynAttempts = new WeakMap<object, number>();

  protected override async prepareRequest(request: RequestInit, ctx: { url: string; options: object }): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await super.prepareRequest(request, ctx as any);
    const n = this._tolvynAttempts.get(ctx.options) ?? 0;
    this._tolvynAttempts.set(ctx.options, n + 1);
    const h = request.headers;
    if (h instanceof Headers) h.set('x-stainless-retry-count', String(n));
    else if (h && !Array.isArray(h)) (h as Record<string, string>)['x-stainless-retry-count'] = String(n);
  }
}
