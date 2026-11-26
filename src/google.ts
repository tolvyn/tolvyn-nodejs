/**
 * TOLVYN Google wrapper — thin drop-in over @google/generative-ai.
 */
import {
  GoogleGenerativeAI,
  ModelParams,
  RequestOptions,
} from '@google/generative-ai';
import { isProxyError } from './failopen.js';
import { inGoogleCall, installGoogleFetchHook } from './googlefetch.js';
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

let warnedBypass = false;
function warnBypassOnce(): void {
  if (warnedBypass) return;
  warnedBypass = true;
  console.warn(
    "TOLVYN: a Google request did not pass through TOLVYN's fetch hook (another library replaced fetch without " +
      'calling the one it found). For these requests Google fail-open is off and redirects from the proxy are not ' +
      'checked.',
  );
}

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

  override getGenerativeModel(
    modelParams: ModelParams,
    requestOptions?: RequestOptions
  ) {
    const mergedOptions: RequestOptions = {
      // Strip any trailing slash so an env/option override can't
      // reintroduce the double-slash the Google SDK won't collapse.
      baseUrl: this._tolvynProxyUrl.replace(/\/+$/, ''),
      customHeaders: this._tolvynHeaders,
      ...requestOptions,
    };
    // A per-call baseUrl is the proxy for this model: the same rule as the client's (BE-612).
    const proxyUrl = resolveProxyUrl(mergedOptions.baseUrl, this._tolvynProxyUrl);
    const model = super.getGenerativeModel(modelParams, mergedOptions);
    installGoogleFetchHook();

    // Every network method runs in a scope the fetch hook reads (googlefetch.ts): a redirect from the proxy is refused,
    // and the call goes direct to Google only when the hook saw that nothing was sent (D1). Google's SDK exposes no
    // fetch hook of its own, so the direct client is rebuilt with the caller's options minus every baseUrl and
    // credential header (BE-613, BE-655), and the same method is called again.
    const failOpen = this._tolvynFailOpen && !!this._tolvynFallbackKey;
    const fallbackKey = this._tolvynFallbackKey;
    const fallbackOptions = directOptions(requestOptions);
    const failOpenMethods = [
      'generateContent',
      'generateContentStream',
      'countTokens',
      'embedContent',
      'batchEmbedContents',
    ] as const;

    for (const method of failOpenMethods) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const original = (model as any)[method];
      if (typeof original !== 'function') continue;
      const boundOriginal = original.bind(model);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (model as any)[method] = async (...args: unknown[]) => {
        const { scope, result } = inGoogleCall(proxyUrl, () => boundOriginal(...args));
        try {
          return await result;
        } catch (e) {
          // Nothing was sent: the hook saw the connection fail, or the error itself carries a connect-phase code.
          // Anything else (a reset, a timeout, a status, a redirect) may have reached the proxy: never direct.
          const neverSent = scope.neverSent || isProxyError(e);
          if (!failOpen || !neverSent || !fallbackKey) throw e;
          console.error(
            'TOLVYN proxy unreachable — routing direct to Google (fail-open)',
          );
          const fallbackModel = new GoogleGenerativeAI(fallbackKey).getGenerativeModel(
            modelParams,
            fallbackOptions,
          );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (fallbackModel as any)[method](...args);
        } finally {
          if (!scope.seen) warnBypassOnce();
        }
      };
    }

    // A chat session calls the same endpoint through its own plumbing: its requests run in a scope too, so a redirect
    // from the proxy is refused. Chat has no fail-open (its history lives in the session).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const startChat = (model as any).startChat?.bind(model);
    if (typeof startChat === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (model as any).startChat = (...a: unknown[]) => {
        const session = startChat(...a);
        for (const m of ['sendMessage', 'sendMessageStream'] as const) {
          const o = session[m]?.bind(session);
          if (typeof o !== 'function') continue;
          session[m] = (...args: unknown[]) => {
            const { scope, result } = inGoogleCall(proxyUrl, () => o(...args));
            return result.finally(() => { if (!scope.seen) warnBypassOnce(); });
          };
        }
        return session;
      };
    }
    return model;
  }
}
