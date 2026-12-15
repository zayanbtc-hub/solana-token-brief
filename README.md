# Solana Token Brief

**Paste a Solana token mint address, get a plain-English risk brief in seconds.**

An AI research agent for the CoinGecko API × Superteam **Long Tail** Solana hackathon (AI Agents track). It pulls market and safety data from the CoinGecko API / GeckoTerminal, checks the token's mint account directly on Solana, decides which follow-up calls are worth making, and writes a short, neutral brief: what the token is, liquidity and volume, price action, holder concentration, GT score and safety flags.

**Live demo:** https://solana-token-brief.netlify.app

> Not financial advice. The brief describes risk signals from public data. It never tells you to buy or sell and never predicts prices.

> **No official token.** Solana Token Brief has no token, coin or presale. Any token using this name (for example "$STF" on Pump.fun) was made by someone else and is not affiliated with this project. Never connect your wallet to "claim" anything in its name.

## Screenshots

**Home page**: paste a Solana token mint address, or pick an example or trending token.

![Home page of Solana Token Brief](docs/screenshots/01-home.png)

**JUP brief overview**: price, market cap, liquidity, 24h volume, GT score, the verdict and the risk flags.

![JUP brief overview with verdict and risk flags](docs/screenshots/02-jup-overview-risk-flags.png)

**What it is, price action and pools**: the token summary, the 30-day candle chart, and the top pools with liquidity, volume and buys/sells.

![JUP summary, candle chart and top pools](docs/screenshots/03-chart-pools.png)

**Holders, safety checks and agent trace**: holder concentration, the "CoinGecko says / the chain says" match table for mint and freeze authority, and the agent's steps with timings.

![Holder concentration, safety checks match table and agent trace](docs/screenshots/04-holders-safety-trace.png)

## What you get

- **What it is**: name, symbol, description and categories from GeckoTerminal.
- **Liquidity & volume**: total liquidity and 24h volume, the top pools by liquidity with DEX, volume and buy/sell counts.
- **Price action**: 30 daily candles from the deepest pool, 24h / 7d / 30d change, 30-day range and distance from the high. On big moves or brand-new pools the agent also pulls hourly candles.
- **Holder concentration**: holder count and how much the top 10 / 11–20 / 21–40 wallets own.
- **GT score**: GeckoTerminal's 0–100 trust score.
- **Safety checks, side by side**: "CoinGecko says X, the chain says Y" for mint authority, freeze authority, supply and decimals, plus honeypot flags and risky Token-2022 extensions (permanent delegate, transfer fees, transfer hooks, non-transferable, pausable, default-frozen accounts).
- **Verdict**: a short neutral summary of the risk signals found.
- **Agent trace**: every call the agent made, why it made it, and how long it took.
- Example buttons (JUP, BONK, WIF, USDC, PYUSD) and live "Trending now" tokens from CoinGecko.
- Shareable links: `/?address=<mint>`.

## Setup

Requires Node.js 20+ and a CoinGecko API key with on-chain (GeckoTerminal) access.

```bash
git clone https://github.com/zayanbtc-hub/solana-token-brief.git solana-token-brief
cd solana-token-brief
npm i
cp .env.example .env     # then put your key in COINGECKO_API_KEY
npm run dev              # http://localhost:3000
```

Production build: `npm run build && npm start`.

### Environment variables

| Variable | Required | What it does |
| --- | --- | --- |
| `COINGECKO_API_KEY` | yes | CoinGecko Pro API key. Only read on the server. |
| `SOLANA_RPC_URL` | no | Your own Solana RPC. Defaults to the public mainnet RPC. |
| `BRIEF_LLM` | no | Opt in to an LLM writer: `openai` or `anthropic`. Unset = built-in rule-based writer. |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | only if `BRIEF_LLM=openai` | OpenAI key, optional base URL (e.g. Netlify AI Gateway), model (default `gpt-4o-mini`). |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` | only if `BRIEF_LLM=anthropic` | Anthropic key, optional base URL, model. |

### API

`GET /api/brief?address=<mint>` returns `{ facts, brief, trace, generatedAt, sources }`.
Errors come back as `{ error: { code, message } }` with codes `INVALID_ADDRESS` (400), `NOT_FOUND` (404), `RATE_LIMITED` (429) and `UPSTREAM` (5xx).

`GET /api/trending` returns a few trending Solana tokens for the quick-pick buttons.

## How Coingecko API is used

All calls go to `https://pro-api.coingecko.com/api/v3` from server route handlers only, with the `x-cg-pro-api-key` header, so the key never reaches the browser. Responses are cached in memory for 60 seconds (trending for 5 minutes).

| Endpoint | Why |
| --- | --- |
| `GET /onchain/networks/solana/tokens/{address}` | Name, symbol, image, price, FDV, market cap, total liquidity, 24h volume and the token's top pools. If this returns 404, the agent reports "token not found". |
| `GET /onchain/networks/solana/tokens/{address}/info` | GT score and its breakdown, holder count and distribution (top 10 / 11–20 / 21–40 / rest), mint and freeze authority, honeypot flag, developer holding, description and categories. |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Liquidity, 24h volume, buys/sells and DEX for each pool. Only called when the token has pools. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day` | 30 daily candles from the deepest pool for the price chart and 7d/30d change. Only called when a pool exists. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | 24 hourly candles. Only called when the price moved 15%+ in 24h or the pool is too new for daily candles. |
| `GET /onchain/networks/solana/trending_pools` | Live "Trending now" buttons on the home page. |

The agent decides which of these to call: no pools means no pool or OHLCV calls; a big 24h move or a brand-new pool triggers the hourly zoom; and pools whose reported USD liquidity looks mispriced are dropped before choosing the "deepest pool".

## How Solana is used

The app reads the token's **mint account directly from Solana** with the JSON-RPC method `getAccountInfo` (`jsonParsed` encoding) on mainnet (`https://api.mainnet-beta.solana.com` by default, or `SOLANA_RPC_URL`). From the live account it gets:

- **Mint authority** and **freeze authority** (renounced or still active, and by which address)
- **Supply** and **decimals**
- **Which token program** owns it (SPL Token or Token-2022)
- **Token-2022 extensions**, flagging ones that can change transfers: permanent delegate, transfer fee, transfer hook, non-transferable, pausable, default-frozen accounts

These are shown next to CoinGecko's values ("CoinGecko says X, the chain says Y") with a match / differs badge. Where the two disagree, the chain is treated as the source of truth. If the RPC is rate-limited or down, the brief still works and says the on-chain check was skipped. The same call also tells the agent whether an address CoinGecko doesn't know is a real mint, a wallet or nothing at all, so the error message can say which.

## How the agent works

1. Validate the address (base58 that decodes to 32 bytes).
2. In parallel: CoinGecko token, CoinGecko token info, Solana `getAccountInfo`.
3. If the token has pools: fetch pools, drop mispriced ones, pick the deepest pool.
4. If a pool exists: fetch daily OHLCV. If the price moved 15%+ in 24h or the pool is brand new: also fetch hourly OHLCV.
5. Score risk signals (authorities, Token-2022 extensions, honeypot flag, buys with no sells, liquidity under $10K or $100K, volume far above liquidity, pool age, holder concentration, dev holding, GT score, drawdown, source disagreement).
6. Write the brief.

The brief writer sits behind a small `BriefWriter` interface (`src/lib/brief`). **The deployed app uses the deterministic rule-based writer (`rules-v1`)** for every brief, so the text is built only from the fetched data. An LLM writer (OpenAI or Anthropic) is available but opt-in via `BRIEF_LLM`, and it honors `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL` so it can go through Netlify AI Gateway. A key alone does not switch it on, because Netlify injects gateway keys into functions automatically. We tested `gpt-4o-mini` through the gateway: it added about 6 seconds per brief and made mistakes (for example reading a 0.07% 24h change as 7%), so it is off. If the LLM call fails, the app falls back to the rule-based writer and still labels it `rules-v1`. The risk level always comes from the rules, and no writer gives advice or predictions.

## Tech stack

- Next.js (App Router) + TypeScript, React 19
- Server route handlers for every external call (`/api/brief`, `/api/trending`)
- CoinGecko Pro API (GeckoTerminal on-chain endpoints)
- Solana JSON-RPC (`getAccountInfo`, `jsonParsed`)
- Plain CSS dark UI with SVG candlestick chart; no client-side data libraries

## Project layout

```
src/app/api/brief/route.ts     brief endpoint
src/app/api/trending/route.ts  trending tokens
src/lib/agent.ts               the research agent and risk signals
src/lib/coingecko.ts           CoinGecko client (server only)
src/lib/solana.ts              Solana RPC mint check (server only)
src/lib/brief/                 BriefWriter interface, rule-based and LLM writers
src/components/                UI
```

## Data attribution

Data: [CoinGecko API](https://www.coingecko.com/en/api) / [GeckoTerminal](https://www.geckoterminal.com). Onchain check: Solana RPC.

## Disclaimer

This tool is for research and education only. It is **not financial advice**. Data can be delayed, incomplete or wrong, and a clean brief doesn't mean a token is safe. Always do your own research.

This project has **no token** and is not affiliated with any coin using its name.

## License

[MIT](LICENSE)
