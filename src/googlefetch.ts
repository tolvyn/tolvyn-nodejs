/**
 * How the Google wrapper knows whether its request was sent (design H).
 *
 * @google/generative-ai calls the global fetch and drops the network error's cause, so after a failure the wrapper
 * cannot tell "the proxy refused the connection" (nothing sent: going direct is safe) from "the proxy forwarded the
 * request and then went away" (going direct calls Google a second time, unmetered). So one hook is put around the
 * global fetch, ONCE per process, and every TOLVYN Google call runs inside an AsyncLocalStorage scope naming the
 * proxy's origin. Inside a scope, a request to that origin is sent with `redirect: 'manual'` (a redirect is refused,
 * BE-611), and if it throws, the hook records whether the error came while connecting, before any byte of the request
 * was written. The connection attempt is the reachability check: no probe, no extra request. Any attempt that got
 * further is recorded as sent, so a retrying wrapper outside ours cannot turn a forwarded call into a direct one.
 *
 * Outside a scope, or to any other origin, the hook calls the fetch it wrapped with the same `this` and the same
 * arguments: nothing is copied or added. globalThis.fetch is assigned once, never around a call; the hook carries a
 * mark, and a TOLVYN Google call that finds the global fetch without it (restored by a test framework, replaced by a
 * library) puts the hook back around whatever is there.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { isProxyError, refuseRedirect } from './failopen.js';

export interface GoogleCallScope {
  /** The proxy's origin for this call: only requests to it are touched. */
  readonly origin: string;
  /** The hook saw an attempt of this call fail while connecting. */
  neverSent: boolean;
  /** The hook saw an attempt of this call get further: a response, or an error after connecting. */
  sent: boolean;
}

const SCOPE = Symbol.for('tolvyn.googleCallScope');
const HOOK = Symbol.for('tolvyn.googleFetchHook');
type Global = typeof globalThis & { [SCOPE]?: AsyncLocalStorage<GoogleCallScope> };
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

/** Puts the hook around the global fetch, unless the global fetch is already our hook. */
export function installGoogleFetchHook(): void {
  if (typeof g.fetch !== 'function' || (g.fetch as any)[HOOK]) return;
  const inner = g.fetch;
  const hook = function tolvynGoogleFetchHook(this: unknown, ...args: unknown[]): Promise<Response> {
    const scope = store.getStore();
    const href = scope ? hrefOf(args[0]) : undefined;
    if (!scope || !href || new URL(href).origin !== scope.origin) return (inner as any).apply(this, args);
    const init = args[1] as RequestInit | undefined;
    return (async () => {
      let res: Response;
      try {
        res = await (inner as any).call(this, args[0], { ...(init ?? {}), redirect: 'manual' });
      } catch (e) {
        if (isProxyError(e)) scope.neverSent = true;
        else scope.sent = true;
        throw e;
      }
      scope.sent = true;
      return refuseRedirect(res, href);
    })();
  };
  (hook as any)[HOOK] = true;
  g.fetch = hook as typeof fetch;
}

/** Runs one TOLVYN Google call in its own scope; the scope is read after the call settles. */
export function inGoogleCall<T>(proxyUrl: string, fn: () => Promise<T>): { scope: GoogleCallScope; result: Promise<T> } {
  installGoogleFetchHook();
  const scope: GoogleCallScope = { origin: new URL(proxyUrl).origin, neverSent: false, sent: false };
  return { scope, result: store.run(scope, fn) };
}
