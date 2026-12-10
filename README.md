# 🔎 Token Due-Diligence Agent (Solana)

**Type a Solana token (ticker or mint). The agent pulls CoinGecko on-chain market data and Solana mainnet account data, flags the risks, and writes a due-diligence memo in which every number links to the API call it came from.**

Built for the **"Long Tail: AI Agents" track: Superteam × CoinGecko (Solana)**.

**Live demo:** https://longtail-dd-agent.vercel.app · API: https://longtail-dd-agent.vercel.app/api/analyze?q=BONK

---

## What it does

1. **Resolves the token.** A ticker such as `BONK` is searched across Solana pools on CoinGecko on-chain data. Candidates are ranked by exact ticker match, then by whether the token has a CoinGecko coin page, then by real 24h volume, then by liquidity. This keeps copycat tokens that report large fake reserves with no trading from winning. A mint address skips this step.
2. **Runs a fixed tool plan** (an agent loop that does not depend on an LLM):
   - CoinGecko: token price, FDV, market cap, 24h volume, total liquidity, top pools
   - CoinGecko: token info (holder count and distribution, GeckoTerminal trust score, mint and freeze flags, honeypot flag)
   - CoinGecko: 30-day daily OHLCV of the deepest pool → 7d/30d change, high/low, max drawdown, daily volatility
   - CoinGecko: comparables (same CoinGecko category with a Pro key, otherwise top Solana pools by 24h volume), closest by FDV
   - Solana RPC: `getAccountInfo` on the mint → mint authority, freeze authority, supply, SPL Token vs Token-2022, risky Token-2022 extensions
   - Solana RPC: `getTokenLargestAccounts` → on-chain concentration
3. **Records every number as a Fact** (`F1`, `F2`…) tied to a **Source** (`S1`…) that holds the public API URL (never a key) and a human page (GeckoTerminal, Solscan).
4. **Derives rule-based risk flags** (active mint or freeze authority, thin liquidity, liquidity/FDV, new pool, volume churn, holder concentration, drawdown, low trust score, honeypot, not listed). It also computes a 0–100 risk score (high 25, medium 10, low 3).
5. **Writes the memo** in English or Portuguese:
   - With `GEMINI_API_KEY`, Google Gemini writes the memo. It only sees the fact table and must cite facts by id, so it cannot invent numbers.
   - Without a key, a deterministic template writes the memo from the same facts.
6. Shows the memo, flags, price chart, top pools, comparables, the source list and the full **agent trace** (each tool call, status, timing).

It is also a **JSON API**: `GET /api/analyze?q=<ticker|mint>&lang=en|pt` (or `POST {"q": "...", "lang": "pt"}`) returns the full report.

---

## Setup

Requirements: Node.js ≥ 18.18 (tested on Node 22).

```bash
cd agents
npm install
cp .env.example .env.local     # optional: works with no keys at all
npm run dev                    # http://localhost:3000
```

Production build:

```bash
npm run build && npm start
```

Quick API check (server running):

```bash
curl "http://localhost:3000/api/analyze?q=BONK&lang=pt"
```

### Environment variables (`.env.example`)

| Var | Required | Purpose |
|---|---|---|
| `COINGECKO_API_KEY` | no | CoinGecko **Pro/Analyst** key → `https://pro-api.coingecko.com/api/v3/onchain`, header `x-cg-pro-api-key`. Unlocks category comparables and top-holder lists, and gives higher rate limits. |
| `GEMINI_API_KEY` | no | Google Gemini key for the LLM-written memo. Without it the template memo is used. |
| `GEMINI_MODEL` | no | Default `gemini-2.5-flash` |
| `SOLANA_RPC_URL` | no | Default `https://api.mainnet-beta.solana.com`. A Helius/QuickNode/Triton URL is recommended because the public RPC rate-limits `getTokenLargestAccounts`. |

With **no keys**, the app uses the public **GeckoTerminal API** (`https://api.geckoterminal.com/api/v2`). This is CoinGecko's on-chain DEX data in the same JSON:API shape, limited to about 30 calls/min.

### Deploy to Vercel

1. Push the `agents/` folder to GitHub (or run `vercel` from inside it).
2. Import it in Vercel. The framework (Next.js) is auto-detected, so no build settings are needed.
3. Optionally add `COINGECKO_API_KEY`, `GEMINI_API_KEY`, `SOLANA_RPC_URL`.
4. `/api/analyze` sets `maxDuration = 60` so slow public-API retries fit within a Vercel function.

---

## How Coingecko API is used

All market data comes from **CoinGecko on-chain (GeckoTerminal) endpoints**: the Pro API `…/api/v3/onchain/…` when a key is set, the public `api.geckoterminal.com/api/v2/…` otherwise.

| Endpoint | Used for |
|---|---|
| `GET /search/pools?query=<q>&network=solana&include=base_token` | Resolve a ticker to a mint, with ranking that filters out copycats |
| `GET /networks/solana/tokens/{mint}?include=top_pools` | Price, FDV, market cap, 24h volume, total liquidity, top pools, pool age, buys/sells |
| `GET /networks/solana/tokens/{mint}/info` | Holder count and top-10/11-20/rest distribution, GT trust score, mint/freeze flags, honeypot flag, categories |
| `GET /networks/solana/pools/{pool}/ohlcv/day?limit=30&token=base\|quote` | 30-day price history → drawdown, volatility, 7d/30d change |
| `GET /networks/solana/pools?sort=h24_volume_usd_desc&include=base_token` | Comparables (public fallback) |
| `GET /categories/{id}/pools` *(Pro)* | Comparables from the same CoinGecko category |
| `GET /networks/solana/tokens/{mint}/top_holders` *(Pro)* | Largest single holder |

Rate-limit handling: a request queue (≥2.1 s gap on the public API, 120 ms with Pro), a 60 s in-memory cache, retry with backoff on 429/5xx (honouring `Retry-After`) inside a time budget. Each failure is recorded in the trace instead of hiding it.

**Attribution:** "Data by CoinGecko" with a link to coingecko.com appears in the header and footer. Every source in the memo links to the CoinGecko/GeckoTerminal endpoint and page that produced it.

## How Solana is used

The agent reads **Solana mainnet** directly over JSON-RPC (no SDK, no wallet, read-only):

- `getAccountInfo(mint, jsonParsed)`: mint authority, freeze authority, supply, decimals, owning program (SPL Token vs **Token-2022**) and Token-2022 extensions. Risky extensions (permanent delegate, transfer hook, transfer fee, non-transferable, default frozen state, etc.) raise a high flag.
- `getTokenLargestAccounts(mint)`: share of supply held by the largest token accounts, as an on-chain cross-check on CoinGecko's holder distribution.
- Every on-chain fact links to **Solscan** for the same mint.

Tokens are identified by their Solana mint address everywhere, and ticker search is limited to the `solana` network.

---

## Tested (11 Dec 2026, no API keys, public GeckoTerminal fallback)

- `npm run build`: passes (Next.js 15.5.9).
- `GET /api/analyze?q=BONK` → 200 in about 3–23 s. Resolves to the real BONK mint `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` (before the ranking fix it picked a copycat with $1.7M of fake reserves and ~$1 of volume). Result: mint and freeze authority revoked, about 1.0M holders, top-10 holders 41%, 30 daily candles, 4 comparables, template memo.
- The public Solana RPC returned 429 on `getTokenLargestAccounts`. The agent logged it in the trace and used CoinGecko's holder distribution instead.

## Project structure

```
app/page.tsx              UI (search, memo, flags, chart, pools, comparables, sources, trace)
app/api/analyze/route.ts  JSON API (GET/POST)
lib/agent.ts              agent plan, facts/sources, flags, risk score
lib/coingecko.ts          CoinGecko/GeckoTerminal client (throttle, cache, retry)
lib/solana.ts             minimal Solana JSON-RPC client
lib/memo.ts               Gemini memo (fact-constrained) + template memo
lib/types.ts, lib/format.ts
```

## Limitations

- On the public API (no key), comparables come from the top Solana pools by volume rather than the token's own category, so they are only loosely comparable. Top-holder lists need a Pro key.
- The public Solana RPC often rate-limits `getTokenLargestAccounts`. Use a private RPC for consistent on-chain concentration data.
- A cold run on the public API can take 10–30 s because of throttling, and two people running it at once share the 30 calls/min budget.
- The risk score is a simple weighted rule set, not a model. Large holders may be exchanges, treasuries or vesting contracts, so read the flags in context.
- The ticker ranking is a heuristic. For certainty, paste the mint address.
- Not financial advice.

## License

MIT © 2026 Luis Sérgio Robate. Market data © CoinGecko.
