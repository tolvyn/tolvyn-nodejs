/**
 * The proxy URL every wrapper uses: the option, then TOLVYN_PROXY_URL, then the default.
 *
 * It must be https. Plain http is accepted only for this machine (localhost, 127.0.0.1, [::1]): anywhere else the
 * TOLVYN key and the prompts would cross the network readable, and whoever is on the path could forge TOLVYN's
 * outage answer and send calls around TOLVYN. A host other than TOLVYN's own is used, with one warning per host.
 */
const DEFAULT_HOST = 'proxy.tolvyn.io';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const warned = new Set<string>();

/** The URL as it can be shown: no user info, no query, no fragment. */
function shown(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return '(not a URL)';
  }
}

export function resolveProxyUrl(option: string | undefined, fallback: string): string {
  const raw = option ?? process.env['TOLVYN_PROXY_URL'] ?? fallback;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`TOLVYN: the proxy URL is not a valid URL: ${shown(raw)}`);
  }
  const loopback = LOOPBACK.has(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
    throw new Error(
      `TOLVYN: the proxy URL must start with https:// (http:// is accepted only for localhost): ${shown(raw)}`,
    );
  }
  if (u.hostname !== DEFAULT_HOST && !warned.has(u.hostname)) {
    warned.add(u.hostname);
    console.warn(
      `TOLVYN: the proxy URL points at ${u.hostname}, not ${DEFAULT_HOST}. Your TOLVYN key and your prompts are ` +
        `sent to ${u.hostname}.`,
    );
  }
  return raw;
}
