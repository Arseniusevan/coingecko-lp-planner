# LP Position Planner — Solana pools, powered by CoinGecko

An LP position planner for **Raydium / Orca / Meteora** pools on Solana, built for the
CoinGecko **“Long Tail: Trading & Financial Markets with CoinGecko Data”** track
(Superteam Earn Solana hackathon).

For a chosen pair it shows the top pools, estimates **fee income against impermanent
loss** from real volume + price history, and compares pools for the same pair — so an LP
can see, before depositing, whether fees are likely to beat IL over their horizon.

![Main view — SOL/USDC pools with estimate](screenshots/01-main-sol-usdc.png)
![BONK/SOL pools](screenshots/02-bonk-sol.png)

## Run it

```bash
npm install
npm start
# open http://localhost:3000
```

No build step, no dependencies (Node ≥ 18). The server proxies CoinGecko so the
browser never sees the API key and never hits CORS issues.

### API key (optional but recommended)

Copy `.env.example` to `.env` and add your CoinGecko API key:

```bash
cp .env.example .env
# edit .env: COINGECKO_API_KEY=your-key-here
```

- **With a key** (Demo/Analyst or Pro): pool data, OHLCV and recent trades are all
  LIVE from the CoinGecko Onchain API. The server auto-detects whether the key is a
  Pro key (`pro-api.coingecko.com`, header `x-cg-pro-api-key`) or a Demo key
  (`api.coingecko.com`, header `x-cg-demo-api-key`).
- **Without a key**: token prices and price history still come live from CoinGecko's
  keyless endpoints; pool rows fall back to clearly labeled **SAMPLE** data so the app
  still runs and demos. The badge at the top of the page always shows which mode you
  are in.

`.env` is git-ignored. Never commit a real key.

## How CoinGecko API is used

CoinGecko is the core of every number in the app:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/{network}/tokens/{address}/pools` | Top pools for the selected pair (TVL, 24h volume, price, 24h change, txns), filtered to Raydium / Orca / Meteora |
| `GET /onchain/networks/{network}/pools/{address}` | Pool detail for the selected pool |
| `GET /onchain/networks/{network}/pools/{address}/ohlcv/{timeframe}` | Daily OHLCV for the price-history chart |
| `GET /onchain/networks/{network}/pools/{address}/trades` | Recent trades for the selected pool |
| `GET /coins/{id}/market_chart` (keyless) | Price history of both tokens — the IL estimate is computed from their real price-ratio move |
| `GET /simple/price` (keyless) | Live spot prices |

**Fee income** = 24h volume × fee tier × (your position ÷ TVL) × days.
**Impermanent loss** = 2√r ÷ (1+r) − 1, where r is the real price-ratio change of the
two tokens over the horizon. **Net** = fee income − IL. **APR** = (daily fees ÷ TVL) × 365.

Fee tiers: CoinGecko reports `pool_fee_percentage` for some pools; where it does not,
we use per-DEX defaults (Raydium 0.25%, Orca 0.30%, Meteora 0.25%) and label them
“assumed” in the UI. Volume is assumed constant at the last-24h level; gas, price
impact, and concentrated-liquidity ranges are not modeled (full-range position assumed).
Estimates are not financial advice.

## How Solana is used

- **Pools are Solana-only**: every pool comes from the CoinGecko Onchain API scoped to
  `networks/solana`, and only Raydium, Orca and Meteora — the three biggest Solana
  DEXes — are listed.
- **Pairs are Solana pairs**: SOL/USDC, SOL/USDT, BONK/SOL, JUP/SOL, RAY/SOL, USDC/USDT,
  resolved by their Solana mint addresses.
- **Prices are SOL-ecosystem prices**: pool prices, OHLCV and trades are on-chain
  Solana pool data; the IL ratio uses the two tokens' real market prices.
- **Trades link to Solana**: recent trades show real Solana transaction hashes.

## Project structure

```
server.js            # Node server (no deps): CoinGecko proxy + estimate engine
public/
  index.html         # UI
  styles.css
  app.js             # pool table, chart, estimate rendering
.env.example         # key template (no real key)
screenshots/          # app screenshots for the submission
```

## Hackathon submission checklist

- [x] Working product, CoinGecko API as its core + meaningful Solana integration
- [x] README with how to run, `.env.example`, “How CoinGecko API is used”, “How Solana is used”
- [x] Screenshots of the working app (`screenshots/`)
- [ ] Public GitHub repo (owner to create/push — no git credentials in this workspace)
- [ ] Demo video ≤ 3 minutes
- [ ] Submit through Superteam Earn by **15 Dec 2026, 23:59 UTC**
