/**
 * LP Position Planner — CoinGecko "Long Tail" hackathon track (Superteam Earn)
 *
 * Small Node server (no dependencies, Node >= 18):
 *  - proxies the CoinGecko API (avoids browser CORS issues + keeps the key server-side)
 *  - serves the static frontend in ./public
 *  - computes fee-income vs impermanent-loss estimates for Solana LP positions
 *
 * Data modes:
 *  - live  : COINGECKO_API_KEY is set and the API answers (Pro base tried first,
 *            then the Demo base). Pool data, OHLCV and trades are real.
 *  - keyless: no key (or key rejected). Token prices + price history still come
 *            from CoinGecko's keyless endpoints; pool rows fall back to SAMPLE data.
 *  - sample : CoinGecko unreachable at all. Everything is labeled SAMPLE.
 *
 * The API key is read ONLY from the COINGECKO_API_KEY env var (see .env.example).
 * It is never logged, never sent to the browser, and never committed (.gitignore).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// ---------- config ----------
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnv();

const PORT = parseInt(process.env.PORT || '3000', 10);
const API_KEY = (process.env.COINGECKO_API_KEY || '').trim();
const API_BASE_OVERRIDE = (process.env.COINGECKO_API_BASE || '').trim();

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const DEMO_BASE = 'https://api.coingecko.com/api/v3';

// ---------- token / pair catalog ----------
const TOKENS = {
  SOL:  { mint: 'So11111111111111111111111111111111111111112', cgId: 'solana',   symbol: 'SOL' },
  USDC: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', cgId: 'usd-coin', symbol: 'USDC' },
  USDT: { mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', cgId: 'tether',   symbol: 'USDT' },
  BONK: { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', cgId: 'bonk',     symbol: 'BONK' },
  JUP:  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', cgId: 'jupiter',  symbol: 'JUP' },
  RAY:  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkfaACpNMwQGsH5K7Bv', cgId: 'raydium',  symbol: 'RAY' },
};

const PAIRS = [
  { id: 'SOL/USDC',  base: 'SOL',  quote: 'USDC' },
  { id: 'SOL/USDT',  base: 'SOL',  quote: 'USDT' },
  { id: 'BONK/SOL',  base: 'BONK', quote: 'SOL' },
  { id: 'JUP/SOL',   base: 'JUP',  quote: 'SOL' },
  { id: 'RAY/SOL',   base: 'RAY',  quote: 'SOL' },
  { id: 'USDC/USDT', base: 'USDC', quote: 'USDT' },
];

// Assumed fee tiers (used ONLY when CoinGecko does not report pool_fee_percentage).
// Shown to the user as "assumed" wherever they are used.
const FEE_TIERS = {
  raydium: 0.0025,
  'raydium-clmm': 0.0025,
  orca: 0.003,
  meteora: 0.0025,
};
const DEX_LABELS = {
  raydium: 'Raydium',
  'raydium-clmm': 'Raydium CLMM',
  orca: 'Orca',
  meteora: 'Meteora',
};
const DEX_ALLOW = new Set(Object.keys(FEE_TIERS));

// ---------- sample data (fallback only, always labeled SAMPLE) ----------
const SAMPLE_POOLS = {
  'SOL/USDC': [
    { address: 'SAMPLE-SOL-USDC-RAY', name: 'SOL / USDC', dex: 'raydium', tvlUsd: 12400000, volume24h: 8200000, priceUsd: 57.12, priceChange24h: -5.5, txns24h: 48210, createdAt: '2023-05-12T00:00:00Z' },
    { address: 'SAMPLE-SOL-USDC-ORCA', name: 'SOL / USDC', dex: 'orca', tvlUsd: 9100000, volume24h: 5600000, priceUsd: 57.1, priceChange24h: -5.4, txns24h: 32100, createdAt: '2023-06-02T00:00:00Z' },
    { address: 'SAMPLE-SOL-USDC-MET', name: 'SOL / USDC', dex: 'meteora', tvlUsd: 6800000, volume24h: 4100000, priceUsd: 57.15, priceChange24h: -5.6, txns24h: 21400, createdAt: '2024-01-18T00:00:00Z' },
    { address: 'SAMPLE-SOL-USDC-CLMM', name: 'SOL / USDC', dex: 'raydium-clmm', tvlUsd: 3200000, volume24h: 2900000, priceUsd: 57.08, priceChange24h: -5.3, txns24h: 15800, createdAt: '2024-03-09T00:00:00Z' },
  ],
  'SOL/USDT': [
    { address: 'SAMPLE-SOL-USDT-RAY', name: 'SOL / USDT', dex: 'raydium', tvlUsd: 5400000, volume24h: 3100000, priceUsd: 57.12, priceChange24h: -5.5, txns24h: 18900, createdAt: '2023-07-21T00:00:00Z' },
    { address: 'SAMPLE-SOL-USDT-ORCA', name: 'SOL / USDT', dex: 'orca', tvlUsd: 2100000, volume24h: 1200000, priceUsd: 57.09, priceChange24h: -5.4, txns24h: 7400, createdAt: '2023-09-14T00:00:00Z' },
  ],
  'BONK/SOL': [
    { address: 'SAMPLE-BONK-SOL-RAY', name: 'BONK / SOL', dex: 'raydium', tvlUsd: 3800000, volume24h: 2600000, priceUsd: 0.0000124, priceChange24h: -8.2, txns24h: 27600, createdAt: '2024-02-11T00:00:00Z' },
    { address: 'SAMPLE-BONK-SOL-MET', name: 'BONK / SOL', dex: 'meteora', tvlUsd: 1900000, volume24h: 1400000, priceUsd: 0.0000123, priceChange24h: -8.1, txns24h: 12300, createdAt: '2024-05-30T00:00:00Z' },
    { address: 'SAMPLE-BONK-SOL-ORCA', name: 'BONK / SOL', dex: 'orca', tvlUsd: 900000, volume24h: 600000, priceUsd: 0.0000124, priceChange24h: -8.3, txns24h: 6100, createdAt: '2024-08-19T00:00:00Z' },
  ],
  'JUP/SOL': [
    { address: 'SAMPLE-JUP-SOL-RAY', name: 'JUP / SOL', dex: 'raydium', tvlUsd: 2900000, volume24h: 1800000, priceUsd: 0.31, priceChange24h: -3.9, txns24h: 14200, createdAt: '2024-02-01T00:00:00Z' },
    { address: 'SAMPLE-JUP-SOL-MET', name: 'JUP / SOL', dex: 'meteora', tvlUsd: 1100000, volume24h: 700000, priceUsd: 0.31, priceChange24h: -4.0, txns24h: 6800, createdAt: '2024-04-25T00:00:00Z' },
  ],
  'RAY/SOL': [
    { address: 'SAMPLE-RAY-SOL-RAY', name: 'RAY / SOL', dex: 'raydium', tvlUsd: 1700000, volume24h: 900000, priceUsd: 1.42, priceChange24h: -6.1, txns24h: 8900, createdAt: '2023-11-08T00:00:00Z' },
    { address: 'SAMPLE-RAY-SOL-ORCA', name: 'RAY / SOL', dex: 'orca', tvlUsd: 600000, volume24h: 300000, priceUsd: 1.41, priceChange24h: -6.0, txns24h: 3200, createdAt: '2024-01-27T00:00:00Z' },
  ],
  'USDC/USDT': [
    { address: 'SAMPLE-USDC-USDT-RAY', name: 'USDC / USDT', dex: 'raydium', tvlUsd: 8600000, volume24h: 2400000, priceUsd: 0.9998, priceChange24h: -0.01, txns24h: 9800, createdAt: '2023-08-15T00:00:00Z' },
    { address: 'SAMPLE-USDC-USDT-ORCA', name: 'USDC / USDT', dex: 'orca', tvlUsd: 4300000, volume24h: 1100000, priceUsd: 0.9997, priceChange24h: -0.01, txns24h: 4500, createdAt: '2023-10-03T00:00:00Z' },
  ],
};

function samplePools(pairId) {
  return (SAMPLE_POOLS[pairId] || []).map((p) => ({
    ...p,
    feeTier: FEE_TIERS[p.dex],
    feeTierSource: 'assumed',
    source: 'sample',
  }));
}

// ---------- CoinGecko client ----------
const cache = new Map(); // key -> { ts, data }
const CACHE_TTL_MS = 60_000;

let apiMode = { mode: 'sample', base: null, headerName: null, keyConfigured: !!API_KEY };

async function cgFetch(path, { useKey = true, timeoutMs = 15000 } = {}) {
  const cacheKey = `${apiMode.base || 'keyless'}|${path}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  const base = useKey && apiMode.base ? apiMode.base : DEMO_BASE;
  const headers = { accept: 'application/json' };
  if (useKey && API_KEY && apiMode.headerName) headers[apiMode.headerName] = API_KEY;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(base + path, { headers, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`CoinGecko ${res.status} for ${path}`);
      err.status = res.status;
      err.body = text.slice(0, 300);
      throw err;
    }
    const data = JSON.parse(text);
    cache.set(cacheKey, { ts: Date.now(), data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function probeApiMode() {
  if (API_BASE_OVERRIDE) {
    apiMode = { mode: 'live', base: API_BASE_OVERRIDE, headerName: API_KEY ? 'x-cg-pro-api-key' : null, keyConfigured: !!API_KEY };
    return;
  }
  if (!API_KEY) { apiMode = { mode: 'keyless', base: null, headerName: null, keyConfigured: false }; return; }
  // Try Pro base first (this key turned out to be a Pro key), then Demo base.
  for (const [base, headerName] of [[PRO_BASE, 'x-cg-pro-api-key'], [DEMO_BASE, 'x-cg-demo-api-key']]) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const res = await fetch(base + '/ping', { headers: { accept: 'application/json', [headerName]: API_KEY }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        apiMode = { mode: 'live', base, headerName, keyConfigured: true };
        return;
      }
    } catch { /* try next */ }
  }
  apiMode = { mode: 'keyless', base: null, headerName: null, keyConfigured: true };
}

// ---------- math ----------
function impermanentLoss(ratio) {
  if (!(ratio > 0)) return 0;
  return 2 * Math.sqrt(ratio) / (1 + ratio) - 1; // <= 0, fraction of position
}

function normalizePool(p) {
  const a = p.attributes || {};
  const dexId = (p.relationships && p.relationships.dex && p.relationships.dex.data && p.relationships.dex.data.id) || '';
  const txns = a.transactions || {};
  const vol = a.volume_usd || {};
  const feePct = a.pool_fee_percentage != null ? parseFloat(a.pool_fee_percentage) / 100 : null;
  return {
    address: a.address || '',
    name: a.name || '',
    dex: DEX_LABELS[dexId] || dexId || 'Unknown',
    dexId,
    priceUsd: parseFloat(a.base_token_price_usd || '0') || 0,
    tvlUsd: parseFloat(a.reserve_in_usd || '0') || 0,
    volume24h: parseFloat(vol.h24 || '0') || 0,
    priceChange24h: a.price_change_percentage ? parseFloat(a.price_change_percentage.h24 || '0') : 0,
    txns24h: (txns.h24 ? (txns.h24.buys || 0) + (txns.h24.sells || 0) : 0),
    fdvUsd: parseFloat(a.fdv_usd || '0') || 0,
    createdAt: a.pool_created_at || null,
    feeTier: feePct != null ? feePct : (FEE_TIERS[dexId] ?? 0.0025),
    feeTierSource: feePct != null ? 'reported' : 'assumed',
    source: 'live',
  };
}

async function livePoolsForPair(pair) {
  const base = TOKENS[pair.base];
  const url = `/onchain/networks/solana/tokens/${base.mint}/pools?page=1`;
  const json = await cgFetch(url);
  const pools = (json.data || [])
    .map(normalizePool)
    .filter((p) => DEX_ALLOW.has(p.dexId) && p.tvlUsd > 0)
    .filter((p) => {
      const n = p.name.toUpperCase();
      return n.includes(pair.base) && n.includes(pair.quote);
    })
    .sort((a, b) => b.volume24h - a.volume24h)
    .slice(0, 8);
  return pools;
}

async function livePoolDetail(address) {
  const json = await cgFetch(`/onchain/networks/solana/pools/${address}`);
  return normalizePool(json.data);
}

async function liveOhlcv(address, days) {
  const limit = Math.min(Math.max(days + 1, 2), 90);
  const json = await cgFetch(`/onchain/networks/solana/pools/${address}/ohlcv/day?aggregate=1&limit=${limit}&currency=usd`);
  const list = (json.data && json.data.attributes && json.data.attributes.ohlcv_list) || [];
  // CoinGecko returns OHLCV newest-first; reverse to chronological (oldest → newest)
  // so the chart reads left-to-right in time.
  return list.map(([ts, open, high, low, close, volume]) => ({ ts, open, high, low, close, volume })).reverse();
}

async function liveTrades(address) {
  const json = await cgFetch(`/onchain/networks/solana/pools/${address}/trades`);
  return (json.data || []).slice(0, 10).map((t) => {
    const a = t.attributes || {};
    return {
      txHash: a.tx_hash || '',
      kind: a.kind || '',
      fromSymbol: a.from_token_amount != null ? '' : '',
      priceUsd: parseFloat(a.price_from_in_usd || a.price_to_in_usd || '0') || 0,
      volumeUsd: parseFloat(a.volume_in_usd || '0') || 0,
      timestamp: a.block_timestamp || '',
    };
  });
}

// Keyless price history (works with or without a key) — used for the IL ratio.
async function priceHistory(cgId, days) {
  const json = await cgFetch(`/coins/${cgId}/market_chart?vs_currency=usd&days=${days}&interval=daily`, { useKey: false });
  return (json.prices || []).map(([ts, price]) => ({ ts, price }));
}

async function estimateForPool(pool, positionUsd, days) {
  const pair = PAIRS.find((p) => p.id === pool.pairId) || PAIRS[0];
  const base = TOKENS[pair.base];
  const quote = TOKENS[pair.quote];

  // Price ratio change over the horizon, from real CoinGecko price history.
  let ratio = 1;
  let ratioSource = 'sample';
  try {
    const [bHist, qHist] = await Promise.all([priceHistory(base.cgId, days), priceHistory(quote.cgId, days)]);
    if (bHist.length >= 2 && qHist.length >= 2) {
      const b0 = bHist[0].price, b1 = bHist[bHist.length - 1].price;
      const q0 = qHist[0].price, q1 = qHist[qHist.length - 1].price;
      if (b0 > 0 && b1 > 0 && q0 > 0 && q1 > 0) {
        ratio = (b1 / b0) / (q1 / q0);
        ratioSource = 'live';
      }
    }
  } catch { /* fall through to sample ratio = 1 (no IL) */ }

  const ilPct = impermanentLoss(ratio);
  const ilUsd = positionUsd * Math.abs(ilPct);
  const dailyFees = pool.volume24h * pool.feeTier;
  const share = pool.tvlUsd > 0 ? positionUsd / pool.tvlUsd : 0;
  const feeIncome = dailyFees * share * days;
  const apr = pool.tvlUsd > 0 ? (dailyFees / pool.tvlUsd) * 365 * 100 : 0;
  const net = feeIncome - ilUsd;

  return {
    positionUsd, days,
    priceRatioChange: ratio,
    priceRatioSource: ratioSource,
    impermanentLossPct: ilPct * 100,
    impermanentLossUsd: ilUsd,
    feeIncomeUsd: feeIncome,
    dailyFeesUsd: dailyFees,
    yourSharePct: share * 100,
    aprPct: apr,
    netUsd: net,
    verdict: net >= 0 ? 'profitable' : 'unprofitable',
    feeTier: pool.feeTier,
    feeTierSource: pool.feeTierSource,
    assumptions: [
      'Trading volume is assumed constant at the last-24h level for the whole horizon.',
      'Fee tier is ' + (pool.feeTierSource === 'reported' ? 'as reported by CoinGecko for this pool.' : 'an assumed per-DEX default (see README).'),
      'IL is estimated from the real price-ratio move of the two tokens over the horizon.',
      'No gas, no price impact of your own trade, no concentrated-liquidity range effects (assumes full-range v2-style position).',
    ],
  };
}

// ---------- HTTP server ----------
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = url.pathname;

    if (pathname === '/' || pathname === '/index.html') return sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
    if (pathname.startsWith('/static/')) {
      const f = path.join(PUBLIC_DIR, pathname.replace('/static/', ''));
      if (!f.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('forbidden'); }
      return sendFile(res, f);
    }

    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        mode: apiMode.mode,
        keyConfigured: apiMode.keyConfigured,
        apiBase: apiMode.base ? apiMode.base.replace('https://', '') : null,
        pairs: PAIRS.map((p) => p.id),
        timestamp: new Date().toISOString(),
      });
    }

    if (pathname === '/api/pairs') {
      return sendJson(res, 200, { pairs: PAIRS });
    }

    if (pathname === '/api/pools') {
      const pairId = url.searchParams.get('pair') || 'SOL/USDC';
      const pair = PAIRS.find((p) => p.id === pairId) || PAIRS[0];
      let pools = [];
      let source = 'sample';
      if (apiMode.mode === 'live') {
        try {
          pools = await livePoolsForPair(pair);
          if (pools.length) source = 'live';
        } catch (e) { pools = []; }
      }
      if (!pools.length) pools = samplePools(pair.id);
      return sendJson(res, 200, { pair: pair.id, source, pools, count: pools.length });
    }

    if (pathname.startsWith('/api/pool/')) {
      const address = pathname.split('/')[3];
      const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 2), 90);
      let pool = null;
      let source = 'sample';
      if (apiMode.mode === 'live' && !address.startsWith('SAMPLE-')) {
        try { pool = await livePoolDetail(address); source = 'live'; } catch { pool = null; }
      }
      if (!pool) {
        const all = Object.values(SAMPLE_POOLS).flat();
        const s = all.find((p) => p.address === address);
        if (!s) return sendJson(res, 404, { error: 'pool not found' });
        pool = { ...s, feeTier: FEE_TIERS[s.dex], feeTierSource: 'assumed', source: 'sample' };
      }
      pool.pairId = PAIRS.find((p) => pool.name.toUpperCase().includes(p.base) && pool.name.toUpperCase().includes(p.quote))?.id || 'SOL/USDC';

      let ohlcv = [];
      let ohlcvSource = 'sample';
      if (source === 'live') {
        try { ohlcv = await liveOhlcv(address, days); if (ohlcv.length) ohlcvSource = 'live'; } catch { ohlcv = []; }
      }
      if (!ohlcv.length) {
        // Real token price history as the chart fallback (keyless endpoint).
        try {
          const pair = PAIRS.find((p) => p.id === pool.pairId) || PAIRS[0];
          const hist = await priceHistory(TOKENS[pair.base].cgId, days);
          ohlcv = hist.map((h) => ({ ts: Math.floor(h.ts / 1000), open: h.price, high: h.price, low: h.price, close: h.price, volume: 0 }));
          if (ohlcv.length) ohlcvSource = 'live-token-price';
        } catch { ohlcv = []; }
      }

      let trades = [];
      if (source === 'live') {
        try { trades = await liveTrades(address); } catch { trades = []; }
      }
      return sendJson(res, 200, { pool, source, ohlcv, ohlcvSource, trades });
    }

    if (pathname === '/api/estimate') {
      const address = url.searchParams.get('pool') || '';
      const positionUsd = Math.max(parseFloat(url.searchParams.get('position') || '1000') || 1000, 1);
      const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 1), 365);
      let pool = null;
      if (apiMode.mode === 'live' && address && !address.startsWith('SAMPLE-')) {
        try { pool = await livePoolDetail(address); } catch { pool = null; }
      }
      if (!pool) {
        const s = Object.values(SAMPLE_POOLS).flat().find((p) => p.address === address);
        if (!s) return sendJson(res, 404, { error: 'pool not found — pick a pool from /api/pools first' });
        pool = { ...s, feeTier: FEE_TIERS[s.dex], feeTierSource: 'assumed', source: 'sample' };
      }
      pool.pairId = PAIRS.find((p) => pool.name.toUpperCase().includes(p.base) && pool.name.toUpperCase().includes(p.quote))?.id || 'SOL/USDC';
      const estimate = await estimateForPool(pool, positionUsd, days);
      return sendJson(res, 200, { pool, estimate, dataSource: pool.source });
    }

    res.writeHead(404);
    res.end('not found');
  } catch (e) {
    sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

probeApiMode().then(() => {
  server.listen(PORT, () => {
    console.log(`LP planner listening on http://localhost:${PORT} (mode=${apiMode.mode}, key=${apiMode.keyConfigured ? 'set' : 'missing'})`);
  });
});
