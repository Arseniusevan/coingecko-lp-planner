// LP Position Planner — frontend (no build step, vanilla JS)
const $ = (id) => document.getElementById(id);
const fmtUsd = (n, digits = 2) =>
  n == null || isNaN(n) ? '—' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: n < 10 ? digits : 0 });
const fmtCompact = (n) =>
  n == null || isNaN(n) ? '—' : '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
const fmtPct = (n, digits = 2) => (n == null || isNaN(n) ? '—' : (n >= 0 ? '+' : '') + n.toFixed(digits) + '%');
const fmtPrice = (n) => (n == null || isNaN(n) ? '—' : n < 0.01 ? '$' + n.toPrecision(3) : fmtUsd(n, n < 100 ? 4 : 2));

let state = { pair: 'SOL/USDC', pools: [], selected: null, days: 30, position: 1000 };

async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function setBadge(mode, keyConfigured) {
  const b = $('badge-mode');
  const k = $('badge-key');
  if (mode === 'live') {
    b.textContent = '● LIVE — CoinGecko API data';
    b.className = 'badge live';
  } else if (mode === 'keyless') {
    b.textContent = '● LIVE token prices · SAMPLE pool data';
    b.className = 'badge keyless';
  } else {
    b.textContent = '● SAMPLE DATA — CoinGecko unreachable';
    b.className = 'badge sample';
  }
  k.textContent = keyConfigured ? 'API key: configured' : 'API key: not set (set COINGECKO_API_KEY for live pools)';
}

async function loadHealth() {
  try {
    const h = await api('/api/health');
    setBadge(h.mode, h.keyConfigured);
  } catch {
    setBadge('sample', false);
  }
}

async function loadPairs() {
  const { pairs } = await api('/api/pairs');
  const sel = $('pair-select');
  sel.innerHTML = '';
  pairs.forEach((p) => {
    const o = document.createElement('option');
    o.value = p.id; o.textContent = p.id;
    sel.appendChild(o);
  });
  sel.value = state.pair;
  const params = new URLSearchParams(location.search);
  if (params.get('pair') && pairs.some((p) => p.id === params.get('pair'))) {
    state.pair = params.get('pair');
    sel.value = state.pair;
  }
}

async function loadPools() {
  const body = $('pools-body');
  body.innerHTML = '<tr><td colspan="10">Loading pools…</td></tr>';
  try {
    const { pair, source, pools } = await api('/api/pools?pair=' + encodeURIComponent(state.pair));
    state.pools = pools;
    $('pools-pair').textContent = '— ' + pair;
    $('pools-note').textContent = source === 'live'
      ? 'Pool data is LIVE from the CoinGecko Onchain API.'
      : 'Pool data is SAMPLE (CoinGecko pool endpoints need an API key). Token prices below still come from live CoinGecko data where available.';
    if (!pools.length) { body.innerHTML = '<tr><td colspan="10">No pools found for this pair.</td></tr>'; return; }
    body.innerHTML = '';
    pools.forEach((p, i) => {
      const apr = p.tvlUsd > 0 ? (p.volume24h * p.feeTier / p.tvlUsd) * 365 * 100 : 0;
      const tr = document.createElement('tr');
      if (state.selected === p.address) tr.classList.add('selected');
      tr.innerHTML =
        `<td>${i + 1}</td>` +
        `<td><strong>${p.name}</strong><br><span class="muted">${p.address.slice(0, 6)}…${p.address.slice(-4)}</span></td>` +
        `<td>${p.dex}</td>` +
        `<td>${fmtPrice(p.priceUsd)}</td>` +
        `<td>${fmtCompact(p.tvlUsd)}</td>` +
        `<td>${fmtCompact(p.volume24h)}</td>` +
        `<td>${(p.feeTier * 100).toFixed(2)}% <span class="muted">(${p.feeTierSource})</span></td>` +
        `<td>${apr.toFixed(1)}%</td>` +
        `<td class="${p.priceChange24h >= 0 ? 'pos' : 'neg'}">${fmtPct(p.priceChange24h)}</td>` +
        `<td><button class="secondary" data-addr="${p.address}">Plan →</button></td>`;
      tr.querySelector('button').addEventListener('click', () => selectPool(p.address));
      body.appendChild(tr);
    });
    // Auto-select the top pool on first load.
    if (!state.selected && pools.length) selectPool(pools[0].address);
  } catch (e) {
    body.innerHTML = '<tr><td colspan="10">Failed to load pools: ' + e.message + '</td></tr>';
  }
}

function drawChart(ohlcv) {
  const canvas = $('chart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!ohlcv || ohlcv.length < 2) { ctx.fillStyle = '#8fa3bf'; ctx.font = '14px sans-serif'; ctx.fillText('No price history available.', 16, H / 2); return; }
  const closes = ohlcv.map((d) => d.close);
  const min = Math.min(...closes), max = Math.max(...closes);
  const pad = (max - min) * 0.1 || 1;
  const lo = min - pad, hi = max + pad;
  const x = (i) => 10 + (i / (closes.length - 1)) * (W - 20);
  const y = (v) => H - 14 - ((v - lo) / (hi - lo)) * (H - 28);
  ctx.strokeStyle = '#33465f'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(10, y(min)); ctx.lineTo(W - 10, y(min)); ctx.stroke();
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
  ctx.beginPath();
  closes.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i), y(v)) : ctx.lineTo(x(i), y(v))));
  ctx.stroke();
  ctx.fillStyle = '#8fa3bf'; ctx.font = '12px sans-serif';
  ctx.fillText(fmtPrice(max), 12, 16);
  ctx.fillText(fmtPrice(min), 12, H - 6);
  const first = new Date(ohlcv[0].ts * 1000).toLocaleDateString();
  const last = new Date(ohlcv[ohlcv.length - 1].ts * 1000).toLocaleDateString();
  ctx.fillText(first + ' → ' + last, W - 170, H - 6);
}

async function selectPool(address) {
  state.selected = address;
  document.querySelectorAll('#pools-body tr').forEach((tr) => tr.classList.remove('selected'));
  const rows = [...document.querySelectorAll('#pools-body tr')];
  rows.forEach((tr) => { if (tr.querySelector(`[data-addr="${address}"]`)) tr.classList.add('selected'); });
  $('detail').classList.remove('hidden');
  const pool = state.pools.find((p) => p.address === address);
  $('detail-title').textContent = pool ? `${pool.name} — ${pool.dex}` : 'Pool detail';
  $('estimate').innerHTML = 'Loading estimate…';
  try {
    const detail = await api('/api/pool/' + encodeURIComponent(address) + '?days=' + state.days);
    drawChart(detail.ohlcv);
    $('chart-source').textContent = detail.ohlcvSource === 'live'
      ? '(pool OHLCV, live CoinGecko)'
      : detail.ohlcvSource === 'live-token-price'
        ? '(token price history, live CoinGecko)'
        : '(sample data)';
    const tb = $('trades-body');
    if (detail.trades && detail.trades.length) {
      $('trades-note').textContent = '(live CoinGecko trades)';
      tb.innerHTML = detail.trades.map((t) =>
        `<tr><td>${t.timestamp ? new Date(t.timestamp).toISOString().replace('T', ' ').slice(0, 19) : '—'}</td>` +
        `<td class="${t.kind === 'buy' ? 'pos' : 'neg'}">${t.kind || '—'}</td>` +
        `<td>${fmtUsd(t.volumeUsd)}</td>` +
        `<td><span class="muted">${t.txHash ? t.txHash.slice(0, 8) + '…' : '—'}</span></td></tr>`).join('');
    } else {
      $('trades-note').textContent = '(needs API key)';
      tb.innerHTML = '<tr><td colspan="4">No live trades — set COINGECKO_API_KEY for real trade data.</td></tr>';
    }
    const est = await api('/api/estimate?pool=' + encodeURIComponent(address) + '&position=' + state.position + '&days=' + state.days);
    renderEstimate(est);
  } catch (e) {
    $('estimate').innerHTML = 'Failed to load detail: ' + e.message;
  }
}

function renderEstimate({ pool, estimate }) {
  const e = estimate;
  const verdictClass = e.verdict === 'profitable' ? 'verdict-profit' : 'verdict-loss';
  const verdictText = e.verdict === 'profitable'
    ? '▲ Fees beat impermanent loss over this horizon'
    : '▼ Impermanent loss beats fees over this horizon';
  $('estimate').innerHTML =
    `<div class="row-line"><span>Position</span><strong>${fmtUsd(e.positionUsd, 0)} for ${e.days} days</strong></div>` +
    `<div class="row-line"><span>Pool</span><strong>${pool.name} · ${pool.dex}</strong></div>` +
    `<div class="row-line"><span>Fee income (est.)</span><strong class="pos">+${fmtUsd(e.feeIncomeUsd)}</strong></div>` +
    `<div class="row-line"><span>Impermanent loss (est.)</span><strong class="neg">−${fmtUsd(e.impermanentLossUsd)} (${fmtPct(e.impermanentLossPct)})</strong></div>` +
    `<div class="row-line"><span>Your share of pool</span><strong>${e.yourSharePct.toFixed(3)}%</strong></div>` +
    `<div class="row-line"><span>Est. APR</span><strong>${e.aprPct.toFixed(1)}%</strong></div>` +
    `<div class="big ${verdictClass}">${e.netUsd >= 0 ? '+' : '−'}${fmtUsd(Math.abs(e.netUsd))} net</div>` +
    `<div class="${verdictClass}">${verdictText}</div>` +
    `<ul>${e.assumptions.map((a) => `<li>${a}</li>`).join('')}</ul>` +
    `<p class="note">Price-ratio source: ${e.priceRatioSource === 'live' ? 'live CoinGecko price history' : 'sample (no move assumed)'} · ` +
    `Fee tier: ${(e.feeTier * 100).toFixed(2)}% (${e.feeTierSource}) · Pool data: ${pool.source === 'live' ? 'live' : 'SAMPLE'}.</p>`;
}

$('pair-select').addEventListener('change', (e) => { state.pair = e.target.value; state.selected = null; loadPools(); });
$('days-select').addEventListener('change', (e) => { state.days = parseInt(e.target.value, 10); if (state.selected) selectPool(state.selected); });
$('position-input').addEventListener('change', (e) => { state.position = Math.max(parseFloat(e.target.value) || 1000, 1); if (state.selected) selectPool(state.selected); });
$('refresh-btn').addEventListener('click', () => { loadHealth(); loadPools(); });

(async () => { await loadHealth(); await loadPairs(); await loadPools(); })();
