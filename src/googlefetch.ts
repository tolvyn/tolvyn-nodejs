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
 * arguments: nothing is copied or added. globalThis.fetch is assigned once, never around a call. It is assigned again
 * only when a TOLVYN Google call finds the global fetch back at one the hook wrapped (a test framework or a mocking
 * library restored it), or finds an unknown fetch that a one-time probe shows does not call ours (a library replaced
 * it). A fetch that does call ours is left alone, so hooks never stack.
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
  /** The hook saw this call at all (false when a library replaced fetch without calling the one it found). */
  seen: boolean;
  /** A probe of an unknown global fetch: the hook answers it itself. */
  readonly probe?: boolean;
}

const SCOPE = Symbol.for('tolvyn.googleCallScope');
const WRAPPED = Symbol.for('tolvyn.googleFetchWrapped');
const INSTALLED = Symbol.for('tolvyn.googleFetchHookInstalled');
const CHECKED = Symbol.for('tolvyn.googleFetchChecked');
type Global = typeof globalThis & {
  [SCOPE]?: AsyncLocalStorage<GoogleCallScope>;
  [WRAPPED]?: WeakSet<object>;
  [INSTALLED]?: boolean;
  [CHECKED]?: WeakMap<object, Promise<void>>;
};
const g = globalThis as Global;
// One store and one hook for every copy of this package in the process (its CommonJS and ES builds both loaded, say).
const store: AsyncLocalStorage<GoogleCallScope> = (g[SCOPE] ??= new AsyncLocalStorage<GoogleCallScope>());
// Every fetch the hook was put around: the first global fetch, and any it finds again after a restore.
const wrapped: WeakSet<object> = (g[WRAPPED] ??= new WeakSet<object>());
// Every global fetch already known to reach the hook (our hooks, and fetches whose probe did), or being probed.
const checked: WeakMap<object, Promise<void>> = (g[CHECKED] ??= new WeakMap<object, Promise<void>>());
const PROBE_URL = 'data:text/plain,tolvyn-fetch-probe';

function hrefOf(input: unknown): string | undefined {
  try {
    if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
    return new URL(input instanceof URL ? input.href : String(input)).href;
  } catch {
    return undefined;
  }
}

/** Puts the hook around a fetch, and makes it the global fetch. */
function wrap(inner: typeof fetch): void {
  const hook = function tolvynGoogleFetchHook(this: unknown, ...args: unknown[]): Promise<Response> {
    const scope = store.getStore();
    if (scope?.probe) {
      scope.seen = true; // a probe (ensureHookReached) is answered here: nothing is sent
      return Promise.resolve(new Response(''));
    }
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
        else scope.sent = true;
        throw e;
      }
      scope.sent = true;
      return refuseRedirect(res, href);
    })();
  };
  wrapped.add(inner);
  checked.set(hook, Promise.resolve());
  g[INSTALLED] = true;
  g.fetch = hook as typeof fetch;
}

/** Puts the hook around the global fetch: the first time, and again only around a fetch it wrapped before. */
export function installGoogleFetchHook(): void {
  const inner = g.fetch;
  if (typeof inner !== 'function') return;
  // Once installed, only a fetch the hook wrapped before gets it again; our own hook, or an unknown fetch on top of
  // it (which may call it), is left to ensureHookReached.
  if (g[INSTALLED] && !wrapped.has(inner)) return;
  wrap(inner);
}

/**
 * An unknown global fetch (another library's, put there after ours) is probed once, by a request the hook answers
 * itself: nothing leaves the process. If the probe reaches the hook, that fetch calls ours and is left alone. If it
 * does not, that fetch replaced ours without calling it, so the hook goes over it: ours is not in its chain, so
 * nothing stacks. Calls running at the same time wait for the same probe.
 */
function ensureHookReached(): Promise<void> {
  const f = g.fetch;
  if (typeof f !== 'function') return Promise.resolve();
  let probing = checked.get(f);
  if (!probing) {
    probing = (async () => {
      const probe: GoogleCallScope = { origin: 'tolvyn-probe', neverSent: false, sent: false, seen: false, probe: true };
      try {
        await store.run(probe, () => (f as any)(PROBE_URL));
      } catch {
        // a fetch that refuses the probe's data: URL does not reach ours either
      }
      if (!probe.seen && g.fetch === f) wrap(f);
    })();
    checked.set(f, probing);
  }
  return probing;
}

/** Runs one TOLVYN Google call in its own scope; the scope is read after the call settles. */
export function inGoogleCall<T>(proxyUrl: string, fn: () => Promise<T>): { scope: GoogleCallScope; result: Promise<T> } {
  installGoogleFetchHook();
  const scope: GoogleCallScope = { origin: new URL(proxyUrl).origin, neverSent: false, sent: false, seen: false };
  return { scope, result: ensureHookReached().then(() => store.run(scope, fn)) };
}
