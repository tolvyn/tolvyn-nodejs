# Changelog

## 1.0.15 — 2026-11-13

### Documentation

- README: providers and wording updated; no code change.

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
