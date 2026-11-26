/**
 * How the Google wrapper knows whether its request was sent (design H, the founder's D8 of 26 Nov).
 *
 * @google/generative-ai calls the global fetch and drops the network error's cause, so after a failure the wrapper
 * cannot tell "the proxy refused the connection" (nothing sent: going direct is safe) from "the proxy forwarded the
 * request and then went away" (going direct calls Google a second time, unmetered). So one hook is put around the
 * global fetch, ONCE per process, and every TOLVYN Google call runs inside an AsyncLocalStorage scope naming the
 * proxy's origin. Inside a scope, a request to that origin is sent with `redirect: 'manual'` (a redirect is refused,
 * BE-611), and if it throws, the hook records whether the error came while connecting, before any byte of the request
 * was written. The connection attempt is the reachability check: no probe, no extra request.
 *
 * Outside a scope, or to any other origin, the hook calls the fetch it wrapped with the same `this` and the same
 * arguments: nothing is copied or added. globalThis.fetch is assigned once, never around a call.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { isProxyError, refuseRedirect } from './failopen.js';

export interface GoogleCallScope {
  /** The proxy's origin for this call: only requests to it are touched. */
  readonly origin: string;
  /** The hook saw this call's request fail while connecting: nothing was sent. */
  neverSent: boolean;
  /** The hook saw this call's request at all (false if another library replaced fetch without calling ours). */
  seen: boolean;
}

const SCOPE = Symbol.for('tolvyn.googleCallScope');
const INSTALLED = Symbol.for('tolvyn.googleFetchHookInstalled');
type Global = typeof globalThis & { [SCOPE]?: AsyncLocalStorage<GoogleCallScope>; [INSTALLED]?: boolean };
const g = globalThis as Global;
// One store and one hook for every copy of this package in the process (its CommonJS and ES builds both loaded, say).
const store: AsyncLocalStorage<GoogleCallScope> = (g[SCOPE] ??= new AsyncLocalStorage<GoogleCallScope>());

function hrefOf(input: unknown): string | undefined {
  try {
    if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
    return new URL(input instanceof URL ? input.href : String(input)).href;
  } catch {
    return undefined;
  }
}

/** Puts the hook around the global fetch, once per process. */
export function installGoogleFetchHook(): void {
  if (g[INSTALLED] || typeof g.fetch !== 'function') return;
  const inner = g.fetch;
  const hook = function tolvynGoogleFetchHook(this: unknown, ...args: unknown[]): Promise<Response> {
    const scope = store.getStore();
    const href = scope ? hrefOf(args[0]) : undefined;
    if (!scope || !href || new URL(href).origin !== scope.origin) return (inner as any).apply(this, args);
    scope.seen = true;
    const init = args[1] as RequestInit | undefined;
    return (async () => {
      let res: Response;
      try {
        res = await (inner as any).call(this, args[0], { ...(init ?? {}), redirect: 'manual' });
      } catch (e) {
        if (isProxyError(e)) scope.neverSent = true;
        throw e;
      }
      return refuseRedirect(res, href);
    })();
  };
  g.fetch = hook as typeof fetch;
  g[INSTALLED] = true;
}

/** Runs one TOLVYN Google call in its own scope; the scope is read after the call settles. */
export function inGoogleCall<T>(proxyUrl: string, fn: () => Promise<T>): { scope: GoogleCallScope; result: Promise<T> } {
  const scope: GoogleCallScope = { origin: new URL(proxyUrl).origin, neverSent: false, seen: false };
  return { scope, result: store.run(scope, fn) };
}
