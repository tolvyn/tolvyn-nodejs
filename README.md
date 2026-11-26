# tolvyn

Drop-in replacement for `openai`, `@anthropic-ai/sdk`, Google's `@google/generative-ai` and DeepSeek. One line change. Every AI call metered, attributed, and governed.

[![npm](https://img.shields.io/npm/v/tolvyn.svg)](https://www.npmjs.com/package/tolvyn)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**10,000 free requests a month. No credit card.**

## Install

```bash
npm install tolvyn
```

Node 18 or later required. Ships dual ESM/CJS builds. TypeScript types included.

Google support requires the optional peer dependency:

```bash
npm install tolvyn @google/generative-ai
```

## Quick start

```typescript
// Before
import OpenAI from "openai";
const client = new OpenAI();

// After — one line change
import { OpenAI } from "tolvyn";
const client = new OpenAI({
  tolvynApiKey: "tlv_live_...",
  team: "backend",
  service: "summariser",
});

// Everything else stays the same
const response = await client.chat.completions.create({
  model: "gpt-6-luna",
  messages: [{ role: "user", content: "Hello" }],
});
```

CommonJS:

```javascript
const { OpenAI } = require("tolvyn");
const client = new OpenAI({ tolvynApiKey: process.env.TOLVYN_API_KEY, team: "backend" });
```

## All four providers

```typescript
import { OpenAI, Anthropic, Google, DeepSeek } from "tolvyn";

// OpenAI
const oai = new OpenAI({
  tolvynApiKey: "tlv_live_...",
  openAIApiKey: "sk-...",          // optional — enables fail-open fallback
});

// Anthropic
const anth = new Anthropic({
  tolvynApiKey: "tlv_live_...",
  anthropicApiKey: "sk-ant-...",   // optional — enables fail-open fallback
});

// Google (requires @google/generative-ai peer dep)
const goog = new Google({ tolvynApiKey: "tlv_live_..." });
const model = goog.getGenerativeModel({ model: "gemini-3.8-flash" });

// DeepSeek (OpenAI-compatible API)
const ds = new DeepSeek({
  tolvynApiKey: "tlv_live_...",
  deepSeekApiKey: "sk-...",        // optional — enables fail-open fallback
});
const dsResponse = await ds.chat.completions.create({
  model: "deepseek-flash",
  messages: [{ role: "user", content: "Hello" }],
});
```

## Attribution headers

Set any combination of these on construction; the SDK sends them as `X-Tolvyn-*` headers automatically:

```typescript
const client = new OpenAI({
  tolvynApiKey: "tlv_live_...",
  team:         "backend",
  service:      "invoice-summarizer",
  feature:      "summarize",
  agent:        "claude-code",
  user:         "alice@company.com",
  endCustomer:  "acme-corp",
});
```

The TOLVYN proxy strips all six headers before forwarding the request upstream — they never reach OpenAI/Anthropic/Google/DeepSeek.

## Fail-open behavior

If TOLVYN cannot be reached, the SDK sends the request directly to the provider with your provider key
(`openAIApiKey`, `anthropicApiKey`, `googleApiKey` or `deepSeekApiKey`). Turn this off with `failOpen: false`.

It goes direct only when the request was never sent to TOLVYN: the connection was refused, the name did not
resolve, connecting timed out or the TLS handshake failed; or TOLVYN answered 503 with `X-Tolvyn-Unavailable: 1`,
which it sends only when it did not forward the request (not for Google: there, that 503 is returned to your code).
For Google, the SDK tells a refused connection from a sent request by the connection attempt itself, without an
extra request; chat sessions and models from cached content do not fail open.

Once a request has been sent, any error is returned to your code. The SDK does not send the same request again
directly, because the provider may already be serving it. It does not go direct on a 4xx (authentication, budget
and rate limits, the kill switch, a bad request) or on the provider's own 503. A retry made by the client itself
(`maxRetries`) does not go direct either, since an earlier attempt may have been sent: only a request's first attempt
fails open. While TOLVYN cannot be reached, that means a retry after a direct attempt (say, a provider's 429) returns
a connection error rather than going direct again.

The direct request carries your provider key and nothing else of TOLVYN's: no `X-Tolvyn-*` header and no TOLVYN
key, including any you put in custom headers. Requests that go direct are not metered, budget-checked or attributed.

The SDK does not follow redirects from the proxy URL: a redirect is returned as an error, so your keys are not sent
to another address.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `TOLVYN_API_KEY` | Yes (unless `tolvynApiKey` option is passed) | Your TOLVYN API key (`tlv_live_...`) |
| `OPENAI_API_KEY` | For fail-open | Fallback OpenAI key if proxy unreachable |
| `ANTHROPIC_API_KEY` | For fail-open | Fallback Anthropic key if proxy unreachable |
| `GOOGLE_API_KEY` | For fail-open | Fallback Google key if proxy unreachable (`generateContent` in v1.0.6+; `generateContentStream`/`countTokens`/`embedContent`/`batchEmbedContents` in v1.0.10+) |
| `DEEPSEEK_API_KEY` | For fail-open | Fallback DeepSeek key if proxy unreachable (v1.0.9+) |
| `TOLVYN_PROXY_URL` | No | Override the proxy URL. It must start with `https://`; `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`. A host other than `proxy.tolvyn.io` prints a one-time warning, because your TOLVYN key and your prompts are sent to it. |

## API keys

- Production keys start with `tlv_live_`
- Test keys start with `tlv_test_` (use these in CI / staging)
- Get your key at [app.tolvyn.io](https://app.tolvyn.io) → API Keys
- **Provider keys** (OpenAI / Anthropic / Google / DeepSeek) go in the dashboard under **Account → Provider Keys** — never in code. They are stored encrypted server-side.

## TypeScript

Fully typed. Import the option interfaces directly when you need them:

```typescript
import type {
  TolvynOpenAIOptions,
  TolvynAnthropicOptions,
  TolvynGoogleOptions,
  TolvynDeepSeekOptions,
} from "tolvyn";
```

## Changelog

[github.com/tolvyn/tolvyn-cli/releases](https://github.com/tolvyn/tolvyn-cli/releases)

## Links

- Docs: [docs.tolvyn.io/sdks/nodejs](https://docs.tolvyn.io/sdks/nodejs)
- Quickstart: [docs.tolvyn.io/getting-started/quickstart](https://docs.tolvyn.io/getting-started/quickstart)
- Dashboard: [app.tolvyn.io](https://app.tolvyn.io)
- Issues: [github.com/tolvyn/tolvyn-nodejs/issues](https://github.com/tolvyn/tolvyn-nodejs/issues)

## Feedback

[founder@tolvyn.io](mailto:founder@tolvyn.io) — we read every message.

---

© 2026 TOLVYN. MIT licensed.
