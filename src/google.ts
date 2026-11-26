/**
 * TOLVYN Google wrapper — thin drop-in over @google/generative-ai.
 */
import {
  CachedContent,
  GoogleGenerativeAI,
  ModelParams,
  RequestOptions,
} from '@google/generative-ai';
import { inGoogleCall } from './googlefetch.js';
import { resolveProxyUrl } from './proxyurl.js';

/** Custom headers for the direct request: no TOLVYN key in any header, no attribution (BE-655). */
function withoutCredentials(headers: RequestOptions['customHeaders']): Headers {
  const out = new Headers();
  new Headers(headers ?? {}).forEach((v, k) => {
    const l = k.toLowerCase();
    if (!l.startsWith('x-tolvyn-') && l !== 'authorization' && l !== 'x-api-key' && l !== 'x-goog-api-key') out.set(k, v);
  });
  return out;
}

/** The caller's options for the direct client: never a baseUrl (it goes to Google, BE-613), no credential headers. */
function directOptions(o: RequestOptions | undefined): RequestOptions | undefined {
  if (!o) return undefined;
  const { baseUrl: _baseUrl, customHeaders, ...rest } = o;
  return customHeaders ? { ...rest, customHeaders: withoutCredentials(customHeaders) } : rest;
}

const isOptions = (o: unknown): o is RequestOptions => !!o && typeof o === 'object';

/**
 * A call's own options (every network method's second argument overrides the model's): a baseUrl there is held to
 * the proxy URL rule and is the origin the hook watches for this call (BE-612, BE-611); an empty one is dropped, so
 * the model's proxy URL stays and the TOLVYN key never goes to Google's default host.
 */
function proxiedCall(args: unknown[], proxyUrl: string): { args: unknown[]; proxyUrl: string } {
  const o = args[1];
  if (!isOptions(o) || !('baseUrl' in o)) return { args, proxyUrl };
  const { baseUrl, ...rest } = o;
  if (!baseUrl) return { args: [args[0], rest, ...args.slice(2)], proxyUrl };
  const url = resolveProxyUrl(baseUrl, proxyUrl).replace(/\/+$/, '');
  return { args: [args[0], { ...rest, baseUrl: url }, ...args.slice(2)], proxyUrl: url };
}

/** A call's arguments for the direct retry: its own options lose their baseUrl and credential headers (BE-613, BE-655). */
const directArgs = (args: unknown[]): unknown[] => (isOptions(args[1]) ? [args[0], directOptions(args[1]), ...args.slice(2)] : args);

let warnedBypass = false;
/** A call that succeeded without passing through the hook proves another library replaced fetch without calling ours. */
function warnIfBypassed(seen: boolean): void {
  if (seen || warnedBypass) return;
  warnedBypass = true;
  console.warn(
    "TOLVYN: a Google request did not pass through TOLVYN's fetch hook (another library replaced fetch without " +
      'calling the one it found). For these requests Google fail-open is off and redirects from the proxy are not ' +
      'refused.',
  );
}

const FAIL_OPEN_METHODS = ['generateContent', 'generateContentStream', 'countTokens', 'embedContent', 'batchEmbedContents'] as const;

// The proxy base URL is prepended to Google API paths (/v1beta/models/...).
// The TOLVYN proxy strips /v1/proxy/google and forwards the remainder to Google.
// NO trailing slash. @google/generative-ai builds `${baseUrl}/${apiVersion}/...`
// WITHOUT collapsing a double slash (unlike the OpenAI/Anthropic SDKs), so a
// trailing slash here produces `.../proxy/google//v1beta/...`. This intentionally
// reverses the other wrappers' trailing-slash "consistency" for the Google provider only.
const GOOGLE_DEFAULT_PROXY_URL = 'https://proxy.tolvyn.io/v1/proxy/google';

export interface TolvynGoogleOptions {
  tolvynApiKey?: string;
  proxyUrl?: string;
  team?: string;
  service?: string;
  feature?: string;
  agent?: string;
  user?: string;
  endCustomer?: string;
  failOpen?: boolean;
  googleApiKey?: string;
}

// Renamed from TolvynGoogle → Google so stack traces and constructor.name
// match the public API. Old name remains re-exportable via index.ts alias.
export class Google extends GoogleGenerativeAI {
  public readonly _tolvynFailOpen: boolean;
  public readonly _tolvynFallbackKey: string | undefined;
  private readonly _tolvynProxyUrl: string;
  private readonly _tolvynHeaders: Record<string, string>;

  constructor(options: TolvynGoogleOptions = {}) {
    const tolvynApiKey = options.tolvynApiKey ?? process.env['TOLVYN_API_KEY'];
    if (!tolvynApiKey) {
      throw new Error(
        'tolvynApiKey required. Set TOLVYN_API_KEY env var or pass tolvynApiKey.'
      );
    }

    // The TOLVYN API key is passed as the GoogleGenerativeAI api key.
    // Google's SDK sends this as `x-goog-api-key`; the TOLVYN proxy reads
    // `x-goog-api-key` as a Bearer-auth fallback for Google requests.
    // This is intentional — keep this comment if you refactor.
    super(tolvynApiKey);

    this._tolvynProxyUrl = resolveProxyUrl(options.proxyUrl, GOOGLE_DEFAULT_PROXY_URL);

    this._tolvynHeaders = {};
    if (options.team)        this._tolvynHeaders['X-Tolvyn-Team']         = options.team;
    if (options.service)     this._tolvynHeaders['X-Tolvyn-Service']      = options.service;
    if (options.feature)     this._tolvynHeaders['X-Tolvyn-Feature']      = options.feature;
    if (options.agent)       this._tolvynHeaders['X-Tolvyn-Agent']        = options.agent;
    if (options.user)        this._tolvynHeaders['X-Tolvyn-User']         = options.user;
    if (options.endCustomer) this._tolvynHeaders['X-Tolvyn-End-Customer'] = options.endCustomer;

    this._tolvynFailOpen = options.failOpen ?? true;
    this._tolvynFallbackKey =
      options.googleApiKey ?? process.env['GOOGLE_API_KEY'];
  }

  /** The model's options: a baseUrl given here is its proxy, under the same rule (BE-612); an empty one keeps the
   * client's. It is set after the caller's options, so `baseUrl: undefined` cannot send the TOLVYN key to Google. */
  private _tolvynModelOptions(requestOptions?: RequestOptions): RequestOptions & { baseUrl: string } {
    // No trailing slash: the Google SDK builds `${baseUrl}/${apiVersion}/...` without collapsing a double slash.
    const baseUrl = (requestOptions?.baseUrl ? resolveProxyUrl(requestOptions.baseUrl, this._tolvynProxyUrl) : this._tolvynProxyUrl)
      .replace(/\/+$/, '');
    return { customHeaders: this._tolvynHeaders, ...requestOptions, baseUrl };
  }

  override getGenerativeModel(modelParams: ModelParams, requestOptions?: RequestOptions) {
    const options = this._tolvynModelOptions(requestOptions);
    const fallbackOptions = directOptions(requestOptions);
    return this._tolvynWrap(super.getGenerativeModel(modelParams, options), options.baseUrl,
      (key) => new GoogleGenerativeAI(key).getGenerativeModel(modelParams, fallbackOptions));
  }

  /** A model from cached content goes through the proxy too, in a scope (redirects refused), with no fail-open. */
  override getGenerativeModelFromCachedContent(cachedContent: CachedContent, modelParams?: Partial<ModelParams>, requestOptions?: RequestOptions) {
    const options = this._tolvynModelOptions(requestOptions);
    return this._tolvynWrap(super.getGenerativeModelFromCachedContent(cachedContent, modelParams, options), options.baseUrl);
  }

  /**
   * Every network method runs in a scope the fetch hook reads (googlefetch.ts): a redirect from the proxy is refused,
   * and the call goes direct to Google only when the hook saw an attempt fail while connecting and saw none sent (D1).
   * Google's SDK exposes no fetch hook of its own, so the direct model is rebuilt with the caller's options minus every
   * baseUrl and credential header (BE-613, BE-655), and the same method is called again.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _tolvynWrap<M extends object>(model: M, proxyUrl: string, direct?: (key: string) => any): M {
    const fallbackKey = this._tolvynFallbackKey;
    const failOpen = this._tolvynFailOpen && !!fallbackKey && !!direct;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = model as any;
    for (const method of FAIL_OPEN_METHODS) {
      if (typeof m[method] !== 'function') continue;
      const original = m[method].bind(model);
      m[method] = async (...args: unknown[]) => {
        const call = proxiedCall(args, proxyUrl);
        const { scope, result } = inGoogleCall(call.proxyUrl, () => original(...call.args));
        try {
          const r = await result;
          warnIfBypassed(scope.seen);
          return r;
        } catch (e) {
          // Anything but "refused while connecting, no attempt sent" (a reset, a timeout, a status, a redirect, a fetch
          // that did not pass through the hook) may have reached the proxy: never direct.
          if (!failOpen || !scope.neverSent || scope.sent) throw e;
          console.error('TOLVYN proxy unreachable — routing direct to Google (fail-open)');
          return direct!(fallbackKey!)[method](...directArgs(args));
        }
      };
    }

    // A chat session calls the same endpoint through its own plumbing: its requests run in a scope too, so a redirect
    // from the proxy is refused. Chat has no fail-open (its history lives in the session).
    const startChat = m.startChat?.bind(model);
    if (typeof startChat === 'function') {
      m.startChat = (...a: unknown[]) => {
        const session = startChat(...a);
        for (const sm of ['sendMessage', 'sendMessageStream'] as const) {
          const o = session[sm]?.bind(session);
          if (typeof o !== 'function') continue;
          session[sm] = async (...args: unknown[]) => {
            const call = proxiedCall(args, proxyUrl);
            const { scope, result } = inGoogleCall(call.proxyUrl, () => o(...call.args));
            const r = await result;
            warnIfBypassed(scope.seen);
            return r;
          };
        }
        return session;
      };
    }
    return model;
  }
}
