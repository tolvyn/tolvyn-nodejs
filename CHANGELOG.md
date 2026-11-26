# Changelog

## 1.0.15 — unreleased

### Security

- **A proxy URL must start with `https://`** (`http://` only for `localhost`, `127.0.0.1` and `[::1]`), and a proxy host
  other than `proxy.tolvyn.io` prints a one-time warning naming it.
- **Redirects from the proxy are no longer followed**, with fail-open on or off: a redirect is an error, so no key is
  sent to another address.
- **Google fail-open goes direct only when the request was never sent to TOLVYN**, known from the connection attempt
  itself, without an extra request. A call that failed after it was sent is no longer sent to Google a second time,
  also when another library's fetch wrapper retried it.
- **A retry made by the client itself (`maxRetries`) no longer goes direct**: an earlier attempt may have been sent.
  Only a request's first attempt fails open.
- **Google's direct request carries no credentials from custom headers** (`Authorization`, `x-api-key`,
  `x-goog-api-key`, `X-Tolvyn-*`), set on the model or per call, and never goes to a `baseUrl` you set.
- **Google's per-call options follow the same rules**: a `baseUrl` given per call must pass the proxy URL rule and its
  redirects are refused; an empty `baseUrl` keeps the proxy instead of sending your TOLVYN key to Google.
- **A Google model from cached content goes through TOLVYN.** Before, it went to Google with your TOLVYN key. It has no
  fail-open.
- **Google's checks survive another library's `fetch`.** When a call finds a global `fetch` it has not seen, it checks
  once, without a network request, whether that `fetch` calls TOLVYN's. If it does not (a test framework restored the
  original, or a library replaced it), TOLVYN's check goes back on top, so redirects stay refused.

### Dependencies

- **openai 4.63.0 or later** (was 4.0.0): 4.63.0 is the first 4.x that numbers its retries in `x-stainless-retry-count`
  (openai-node's changelog, 4.63.0 of 2024-09-20: "send retry count header", #1087). Fail-open needs that number to
  tell a first attempt from a retry.

### Documentation

- README: providers and wording updated (13 Nov). That change was numbered 1.0.15 but never published; it ships here.

## 1.0.14 — 2026-11-04

### Documentation

- **The OpenAI example in the README now uses `gpt-6-luna`.** OpenAI shuts down the
  `gpt-4o` snapshots on 14 January 2027 and recommends `gpt-6-luna` as the replacement.
- **The Google example now uses `gemini-3.8-flash`.** The README named
  `gemini-1.5-flash`, which Google no longer serves.
- **The DeepSeek example now uses `deepseek-flash`**, DeepSeek's current model name.
  `deepseek-chat` and `deepseek-reasoner` still work.

## 1.0.13 — 2026-10-26

### Fail-open: changed behaviour

- **Fail-open now fires only when TOLVYN is unreachable**: the connection was
  refused, DNS failed, the TLS handshake failed, or connecting timed out — or TOLVYN
  answered 503 with `X-Tolvyn-Unavailable: 1`.
- **It no longer fires on a provider's 503.** A plain 503 through the proxy is the
  provider's own and is returned to you; retrying it direct only moved the call out
  of TOLVYN's metering.
- **It no longer fires on timeouts or resets after the request was sent**
  (`ECONNRESET`, response timeouts, a bare `fetch failed`). TOLVYN may already have
  forwarded the request, and the direct retry was a second, unmetered provider call.
- **It no longer fires on unrelated `ERR_*` errors** such as `ERR_INVALID_ARG_TYPE`
  or `ERR_INVALID_URL`.
- Enforcement responses (kill switch 451, budget/quota 429) never fail open.
- Google: the Google SDK hides the cause and the response headers, so Google fails
  open only when a fresh TCP connection to the proxy also fails; the 503 marker does
  not apply to Google.

### Fail-open: fixes

- The direct request no longer carries any `X-Tolvyn-*` header, set on the client
  or per request — including Google's per-request `customHeaders`
  (`X-Tolvyn-User` and `X-Tolvyn-End-Customer` can be personal data). Reported by
  Maram Sai Harsha Vardhan Reddy.
- A `Request` object passed to the fail-open fetch keeps its headers, body and
  signal on the direct retry; a streamed body that cannot be replayed never fails
  open.
- The discarded 503 response body is cancelled before the retry.
