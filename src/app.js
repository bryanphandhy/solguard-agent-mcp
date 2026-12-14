import {
  KNOWN_TOKENS,
  SOL_MINT,
  USDC_MINT,
  isSolanaAddress,
  fmtUsd,
  evaluateAgentTradeGuard,
  buildDueDiligenceMemo,
  scoutSolanaPools,
  auditDaoTreasuryPolicy,
  attributeTokenMove,
} from './engine/agent_core.js';
import {
  telemetry,
  getApiConfig,
  setApiConfig,
  fetchReferencePrices,
  fetchTokenInfo,
  fetchTokenPools,
  fetchScoutFeedPools,
  fetchCategories,
  fetchJupiterToken,
  fetchJupiterQuote,
  fetchWalletBalances,
  fetchJupiterPrices,
} from './api/client.js';

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function showBanner(msg, autoMs = 0) {
  const el = $('statusBanner');
  if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
  el.textContent = msg;
  el.classList.remove('hidden');
  if (autoMs > 0) setTimeout(() => { if (el.textContent === msg) el.classList.add('hidden'); }, autoMs);
}

function updateFooter() {
  const cfg = getApiConfig();
  $('footerTelemetry').textContent = `Tier: ${cfg.tier.toUpperCase()} · Live: ${telemetry.liveCalls} · Cache: ${telemetry.cacheHits}`;
}

async function copyText(txt, toast) {
  try { await navigator.clipboard.writeText(txt); showBanner(toast, 3000); }
  catch { showBanner('Copy blocked — select text directly.', 3000); }
}

async function resolveTokenBrowser(tok) {
  const clean = String(tok || '').trim();
  const up = clean.toUpperCase();
  if (KNOWN_TOKENS[up]) return KNOWN_TOKENS[up];
  const jt = await fetchJupiterToken(clean);
  updateFooter();
  if (jt.ok && jt.data?.id) {
    return {
      symbol: (jt.data.symbol || up).toUpperCase(),
      name: jt.data.name || up,
      mint: jt.data.id,
      cgId: '',
      decimals: Number(jt.data.decimals ?? 6),
      usdPrice: Number(jt.data.usdPrice || 0),
    };
  }
  return null;
}

// ==================== TAB 1: TRADE PRICE GUARD ====================
function updateGuardRpcBox() {
  const payload = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'solguard_trade_price_check',
      arguments: {
        input_token: $('guardIn').value,
        output_token: $('guardOut').value,
        input_amount: Number($('guardAmt').value || 25),
        warn_gap_bps: Number($('guardWarnBps').value || 75),
        block_gap_bps: Number($('guardBlockBps').value || 200),
        min_pool_liquidity_usd: Number($('guardMinTvl').value || 25000),
      },
    },
  };
  $('guardRpcPreview').textContent = JSON.stringify(payload, null, 2);
}

async function runGuard() {
  updateGuardRpcBox();
  const outEl = $('guardOutput');
  const inSym = $('guardIn').value;
  const outSym = $('guardOut').value;
  if (inSym === outSym) {
    outEl.innerHTML = `<div class="empty-state">Select two different tokens to run the trade price-gap check.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="empty-state">Comparing Jupiter Swap v1 quote vs CoinGecko independent reference spot…</div>`;

  const inTok = KNOWN_TOKENS[inSym];
  const outTok = KNOWN_TOKENS[outSym];
  const amt = Number($('guardAmt').value || 25);
  const amountRaw = Math.max(1, Math.round(amt * Math.pow(10, inTok.decimals)));

  const [cgRes, qRes, poolsRes] = await Promise.all([
    fetchReferencePrices(),
    fetchJupiterQuote({ inputMint: inTok.mint, outputMint: outTok.mint, amountRaw, slippageBps: 50 }),
    outTok.mint === USDC_MINT ? Promise.resolve({ ok: true, data: { data: [] } }) : fetchTokenPools(outTok.mint),
  ]);
  updateFooter();

  const cg = cgRes.ok ? cgRes.data : {};
  const poolLiq = (poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [])
    .reduce((s, p) => s + Math.max(0, Number(p?.attributes?.reserve_in_usd || 0)), 0);

  const res = evaluateAgentTradeGuard({
    inputToken: inTok,
    outputToken: outTok,
    inputAmountUi: amt,
    cgInputUsd: cg?.[inTok.cgId]?.usd || 0,
    cgOutputUsd: cg?.[outTok.cgId]?.usd || (outTok.mint === USDC_MINT ? 1 : 0),
    jupQuote: qRes.ok ? qRes.data : null,
    poolLiquidityUsd: poolLiq,
    policy: {
      warnGapBps: Number($('guardWarnBps').value || 75),
      blockGapBps: Number($('guardBlockBps').value || 200),
      minPoolLiquidityUsd: Number($('guardMinTvl').value || 25000),
    },
  });

  if (!res.ok) {
    outEl.innerHTML = `<div class="empty-state">${esc(res.error || 'Trade guard check failed — retry in a moment.')}</div>`;
    return;
  }

  outEl.innerHTML = `
    <div class="decision-banner ${res.decision}">
      <div>
        <div class="decision-tag">AGENT DECISION: ${esc(res.decision)}</div>
        <div style="font-size:13.5px;margin-top:3px;">${esc(res.reasons[0])}</div>
      </div>
      <div class="mono" style="font-size:13px;font-weight:700;">Gap: ${res.gapBps >= 0 ? '+' : ''}${res.gapBps.toFixed(1)} bps</div>
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-l">CoinGecko Ref Value</div><div class="kpi-v mono">${fmtUsd(res.expectedInputUsd)}</div></div>
      <div class="kpi"><div class="kpi-l">Jupiter Quoted Out</div><div class="kpi-v mono">${res.quotedOutUi.toFixed(4)} ${esc(res.outputSymbol)}</div></div>
      <div class="kpi"><div class="kpi-l">Quote Gap ($ / bps)</div><div class="kpi-v mono">${fmtUsd(res.gapUsd)} (${res.gapBps.toFixed(1)} bps)</div></div>
      <div class="kpi"><div class="kpi-l">Route Price Impact</div><div class="kpi-v mono">${res.jupImpactBps.toFixed(1)} bps</div></div>
    </div>

    <h3>Traceable Citations</h3>
    <div class="cite-row">
      ${res.citations.map((c) => `<a class="cite-pill" href="${esc(c.url)}" target="_blank" rel="noopener">[${esc(c.tag)}] ${esc(c.label)} ↗</a>`).join('')}
    </div>

    <details style="margin-top:14px;">
      <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--text-muted);">Inspect Raw Agent JSON Response</summary>
      <pre class="code-block mono" style="margin-top:8px;">${esc(JSON.stringify(res, null, 2))}</pre>
    </details>
  `;
}

// ==================== TAB 2: CITED TOKEN DUE-DILIGENCE ====================
async function runDueDiligence(rawTok) {
  const outEl = $('ddOutput');
  outEl.innerHTML = `<div class="empty-state">Gathering live CoinGecko Onchain pools, Jupiter Tokens v2 authority audit &amp; $1,000 exit impact…</div>`;
  const tok = await resolveTokenBrowser(rawTok || $('ddTokenInput').value);
  if (!tok) {
    outEl.innerHTML = `<div class="empty-state">Could not resolve Solana token "${esc(rawTok)}".</div>`;
    return;
  }
  $('ddTokenInput').value = tok.symbol;

  const [infoRes, poolsRes, jupRes] = await Promise.all([
    fetchTokenInfo(tok.mint),
    fetchTokenPools(tok.mint),
    fetchJupiterToken(tok.mint),
  ]);
  let exitQuote1k = null;
  if (tok.mint !== USDC_MINT) {
    const px = Number(jupRes.data?.usdPrice || poolsRes.data?.data?.[0]?.attributes?.base_token_price_usd || 0);
    if (px > 0) {
      const rawAmt = Math.max(1, Math.round((1000 / px) * Math.pow(10, Number(jupRes.data?.decimals ?? tok.decimals))));
      const q = await fetchJupiterQuote({ inputMint: tok.mint, outputMint: USDC_MINT, amountRaw: rawAmt, slippageBps: 100 });
      if (q.ok) exitQuote1k = q.data;
    }
  }
  updateFooter();

  const res = buildDueDiligenceMemo({
    mint: tok.mint,
    tokenInfo: infoRes.ok ? infoRes.data?.attributes : null,
    jupToken: jupRes.ok ? jupRes.data : null,
    pools: poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [],
    exitQuote1k,
  });

  outEl.innerHTML = `
    <div class="decision-banner ${res.grade}">
      <div>
        <div class="decision-tag">${esc(res.name)} (${esc(res.symbol)}) — ${esc(res.grade)}</div>
        <div style="font-size:13px;margin-top:3px;">${res.flags.length ? esc(res.flags[0]) : 'Passed all baseline Mint/Freeze, liquidity, concentration, and exit checks.'}</div>
      </div>
      <button id="btnCopyDdMemo" class="btn-primary" type="button">Copy Cited Markdown</button>
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-l">Tracked Pool TVL</div><div class="kpi-v mono">${fmtUsd(res.metrics.totalTvl)}</div></div>
      <div class="kpi"><div class="kpi-l">24h DEX Volume</div><div class="kpi-v mono">${fmtUsd(res.metrics.totalVol24h)}</div></div>
      <div class="kpi"><div class="kpi-l">Mint / Freeze Locked</div><div class="kpi-v mono">${String(res.metrics.mintLocked)} / ${String(res.metrics.freezeLocked)}</div></div>
      <div class="kpi"><div class="kpi-l">$1k Exit Impact</div><div class="kpi-v mono">${res.metrics.exitImpactBps !== null ? `${res.metrics.exitImpactBps.toFixed(1)} bps` : 'n/a'}</div></div>
    </div>

    <pre class="code-block mono">${esc(res.memoMarkdown)}</pre>

    <div class="cite-row">
      ${res.citations.map((c) => `<a class="cite-pill" href="${esc(c.url)}" target="_blank" rel="noopener">[${esc(c.tag)}] ${esc(c.label)} ↗</a>`).join('')}
    </div>
  `;
  $('btnCopyDdMemo').addEventListener('click', () => copyText(res.memoMarkdown, 'Copied citation-grounded DD memo!'));
}

// ==================== TAB 3: NEW-POOL SCOUT ====================
async function runScout() {
  const outEl = $('scoutOutput');
  outEl.innerHTML = `<div class="empty-state">Screening live Solana new &amp; trending pools from CoinGecko Onchain against agent rules…</div>`;
  const feed = await fetchScoutFeedPools();
  updateFooter();
  const res = scoutSolanaPools({
    pools: feed.pools,
    rules: {
      minTvlUsd: Number($('scoutMinTvl').value || 50000),
      minVol24hUsd: Number($('scoutMinVol').value || 25000),
      maxSellSharePct: Number($('scoutMaxSell').value || 68),
      minUniqueTraders24h: 20,
    },
  });

  outEl.innerHTML = `
    <div class="card-head">
      <h2>Scout Report: ${res.qualifiedCount} Qualified · ${res.droppedCount} Dropped</h2>
      <button id="btnCopyScoutBrief" class="btn-primary" type="button">Copy Daily Agent Brief</button>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Qualified Pool</th><th>DEX</th><th class="num">TVL</th><th class="num">24h Vol</th><th class="num">Traders</th><th class="num">Sell %</th></tr></thead>
        <tbody>
          ${res.qualified.slice(0, 12).map((q) => `<tr>
            <td><a href="${esc(q.url)}" target="_blank" rel="noopener" style="color:var(--text);font-weight:700;text-decoration:none;">${esc(q.name)} ↗</a></td>
            <td class="mono">${esc(q.dex)}</td>
            <td class="num mono">${fmtUsd(q.tvlUsd)}</td>
            <td class="num mono">${fmtUsd(q.vol24hUsd)}</td>
            <td class="num mono">${q.traders24h}</td>
            <td class="num mono">${q.sellSharePct}%</td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty-state">No pools met these strict thresholds — try lowering min TVL or volume.</td></tr>'}
        </tbody>
      </table>
    </div>

    <h3 style="margin-top:16px;">Sample Dropped Pools &amp; Rejection Reasons</h3>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Dropped Pool</th><th>DEX</th><th>Agent Rejection Reasons</th></tr></thead>
        <tbody>
          ${res.dropped.slice(0, 8).map((d) => `<tr>
            <td>${esc(d.name)}</td>
            <td class="mono">${esc(d.dex)}</td>
            <td class="mono" style="color:var(--block-ink);">${esc(d.dropReasons.join(' · '))}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
  $('btnCopyScoutBrief').addEventListener('click', () => copyText(res.dailyBrief, 'Copied Daily Pool Scout Brief!'));
}

// ==================== TAB 4: SQUADS DAO TREASURY POLICY ====================
async function runTreasuryAudit() {
  const vault = $('vaultAddr').value.trim();
  const outEl = $('treasuryOutput');
  if (!isSolanaAddress(vault)) {
    outEl.innerHTML = `<div class="empty-state">Enter a valid Solana Base58 multisig vault address.</div>`;
    return;
  }
  outEl.innerHTML = `<div class="empty-state">Auditing Solana vault balances via Jupiter Ultra + CoinGecko reference prices…</div>`;

  const [balRes, cgRes] = await Promise.all([fetchWalletBalances(vault), fetchReferencePrices()]);
  const rawBal = balRes.ok && balRes.data ? balRes.data : {};
  const knownByMint = new Map(Object.values(KNOWN_TOKENS).map((t) => [t.mint, t]));
  const extra = { J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT' };
  const entries = [];
  for (const [k, v] of Object.entries(rawBal)) {
    const ui = Number(v?.uiAmount ?? v?.amount ?? 0);
    if (!Number.isFinite(ui) || ui <= 0) continue;
    const mint = k === 'SOL' ? SOL_MINT : k;
    entries.push({ mint, symbol: k === 'SOL' ? 'SOL' : (knownByMint.get(mint)?.symbol || extra[mint] || `${mint.slice(0, 4)}…${mint.slice(-3)}`), amount: ui });
  }
  const pxRes = await fetchJupiterPrices(entries.map((e) => e.mint));
  updateFooter();
  const pxMap = pxRes.ok && pxRes.data ? pxRes.data : {};
  const cg = cgRes.ok ? cgRes.data : {};
  const holdings = entries.map((e) => {
    const known = knownByMint.get(e.mint);
    const usdPrice = Number(pxMap[e.mint]?.usdPrice || (known ? cg[known.cgId]?.usd : 0) || 0);
    return { ...e, usdPrice, valueUsd: e.amount * usdPrice };
  });

  const res = auditDaoTreasuryPolicy({
    vaultAddress: vault,
    holdings,
    policy: {
      minStablecoinPct: Number($('minStablePct').value || 25),
      maxSingleAssetPct: Number($('maxSinglePct').value || 50),
    },
  });

  outEl.innerHTML = `
    <div class="decision-banner ${res.status}">
      <div>
        <div class="decision-tag">POLICY STATUS: ${esc(res.status)}</div>
        <div style="font-size:13px;margin-top:3px;">${res.breaches.length ? esc(res.breaches[0].message) : `All DAO treasury policy floors satisfied (${res.stablePct}% stablecoin runway).`}</div>
      </div>
      <button id="btnCopySquadsJson" class="btn-primary" type="button">Copy Squads Blueprint</button>
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-l">Total Vault Value</div><div class="kpi-v mono">${fmtUsd(res.totalUsd)}</div></div>
      <div class="kpi"><div class="kpi-l">Stablecoin Runway</div><div class="kpi-v mono">${res.stablePct}% (${fmtUsd(res.stableUsd)})</div></div>
      <div class="kpi"><div class="kpi-l">Policy Breaches</div><div class="kpi-v mono">${res.breaches.length}</div></div>
      <div class="kpi"><div class="kpi-l">Draft Rebalance Legs</div><div class="kpi-v mono">${res.proposedActions.length}</div></div>
    </div>

    <h3>Unsigned Squads v4 Multisig Proposal Blueprint</h3>
    <pre class="code-block mono">${esc(JSON.stringify(res.squadsProposal, null, 2))}</pre>
  `;
  $('btnCopySquadsJson').addEventListener('click', () => copyText(JSON.stringify(res.squadsProposal, null, 2), 'Copied unsigned Squads v4 proposal JSON!'));
}

// ==================== TAB 5: WHY DID IT MOVE? ====================
async function runWhy(rawTok) {
  const outEl = $('whyOutput');
  outEl.innerHTML = `<div class="empty-state">Correlating token 24h move against SOL beta, CoinGecko sector rotation, and on-chain flow…</div>`;
  const tok = await resolveTokenBrowser(rawTok || $('whyTokenInput').value);
  if (!tok) { outEl.innerHTML = `<div class="empty-state">Unknown token.</div>`; return; }
  $('whyTokenInput').value = tok.symbol;

  const [cgRes, poolsRes, catsRes] = await Promise.all([fetchReferencePrices(), fetchTokenPools(tok.mint), fetchCategories()]);
  updateFooter();
  const cg = cgRes.ok ? cgRes.data : {};
  const pools = poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [];
  const primary = pools[0]?.attributes || {};
  const cats = catsRes.ok && Array.isArray(catsRes.data) ? catsRes.data : [];
  const sector = cats.find((c) => c.id === (tok.symbol === 'BONK' || tok.symbol === 'WIF' ? 'solana-meme-coins' : 'decentralized-finance-defi')) || {};
  const totalTvl = pools.reduce((s, p) => s + Math.max(0, Number(p?.attributes?.reserve_in_usd || 0)), 0);
  const totalVol = pools.reduce((s, p) => s + Math.max(0, Number(p?.attributes?.volume_usd?.h24 || 0)), 0);

  const res = attributeTokenMove({
    symbol: tok.symbol,
    tokenChg24h: Number(primary?.price_change_percentage?.h24 ?? cg?.[tok.cgId]?.usd_24h_change ?? 0),
    solChg24h: Number(cg?.solana?.usd_24h_change || 0),
    sectorName: sector.name || 'DeFi',
    sectorChg24h: Number(sector.market_cap_change_24h || 0),
    buys1h: Number(primary?.transactions?.h1?.buys || 0),
    sells1h: Number(primary?.transactions?.h1?.sells || 0),
    vol24hUsd: totalVol,
    tvlUsd: totalTvl,
  });

  outEl.innerHTML = `
    <div class="decision-banner ALLOW">
      <div>
        <div class="decision-tag">${esc(res.symbol)}: ${esc(res.primaryDriver)}</div>
        <div style="font-size:13.5px;margin-top:4px;">${esc(res.explanation)}</div>
      </div>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-l">${esc(res.symbol)} 24h</div><div class="kpi-v mono">${res.tokenChg24h >= 0 ? '+' : ''}${res.tokenChg24h.toFixed(2)}%</div></div>
      <div class="kpi"><div class="kpi-l">SOL Beta 24h</div><div class="kpi-v mono">${res.solChg24h >= 0 ? '+' : ''}${res.solChg24h.toFixed(2)}%</div></div>
      <div class="kpi"><div class="kpi-l">Excess vs SOL</div><div class="kpi-v mono">${res.idiosyncraticSpreadPct >= 0 ? '+' : ''}${res.idiosyncraticSpreadPct.toFixed(2)}%</div></div>
      <div class="kpi"><div class="kpi-l">1h Buy Share</div><div class="kpi-v mono">${res.buyPct1h}%</div></div>
    </div>
  `;
}

// ==================== EVENTS ====================
function setTab(tab) {
  document.querySelectorAll('.tool-tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.tool-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
  if (tab === 'dd' && $('ddOutput').querySelector('.empty-state')) runDueDiligence('BONK');
  if (tab === 'scout' && $('scoutOutput').querySelector('.empty-state')) runScout();
  if (tab === 'treasury' && $('treasuryOutput').querySelector('.empty-state')) runTreasuryAudit();
  if (tab === 'why' && $('whyOutput').querySelector('.empty-state')) runWhy('JUP');
}

document.querySelectorAll('.tool-tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
['guardIn', 'guardOut', 'guardAmt', 'guardWarnBps', 'guardBlockBps', 'guardMinTvl'].forEach((id) => {
  $(id).addEventListener('change', updateGuardRpcBox);
});
$('btnRunGuard').addEventListener('click', runGuard);
$('btnGuardStress').addEventListener('click', () => {
  $('guardIn').value = 'SOL';
  $('guardOut').value = 'BONK';
  $('guardAmt').value = '5000';
  runGuard();
});

$('btnRunDd').addEventListener('click', () => runDueDiligence($('ddTokenInput').value));
document.querySelectorAll('.dd-chip').forEach((b) => b.addEventListener('click', () => runDueDiligence(b.dataset.tok)));
$('btnRunScout').addEventListener('click', runScout);
$('btnRunTreasury').addEventListener('click', runTreasuryAudit);
document.querySelectorAll('.vault-chip').forEach((b) => {
  b.addEventListener('click', () => {
    $('vaultAddr').value = b.dataset.addr;
    $('minStablePct').value = b.dataset.stable;
    runTreasuryAudit();
  });
});
$('btnRunWhy').addEventListener('click', () => runWhy($('whyTokenInput').value));
document.querySelectorAll('.why-chip').forEach((b) => b.addEventListener('click', () => runWhy(b.dataset.tok)));
$('btnCopyMcpCfg').addEventListener('click', () => copyText($('mcpConfigBlock').textContent, 'Copied MCP server config JSON!'));
if ($('btnTestRemoteMcp')) {
  $('btnTestRemoteMcp').addEventListener('click', async () => {
    const out = $('remoteMcpOut');
    out.classList.remove('hidden');
    out.textContent = 'Calling https://solguard-agent-mcp.vercel.app/api/mcp (JSON-RPC tools/list)…';
    try {
      const endpoint = /\.vercel\.app$/i.test(location.hostname) ? '/api/mcp' : 'https://solguard-agent-mcp.vercel.app/api/mcp';
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      const json = await r.json();
      const names = (json?.result?.tools || []).map((t) => t.name);
      out.textContent = JSON.stringify({ status: r.status, endpoint, toolsCount: names.length, tools: names }, null, 2);
    } catch (err) {
      out.textContent = `Remote MCP test error: ${err?.message || err}`;
    }
  });
}

$('btnTheme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  $('btnTheme').textContent = next === 'dark' ? '☀️' : '🌙';
});
$('btnApiModal').addEventListener('click', () => {
  const cfg = getApiConfig();
  $('cgTierInput').value = cfg.tier;
  $('cgKeyInput').value = cfg.key;
  $('apiModal').classList.remove('hidden');
});
$('btnCloseApiModal').addEventListener('click', () => $('apiModal').classList.add('hidden'));
$('btnSaveApiKey').addEventListener('click', () => {
  setApiConfig($('cgKeyInput').value, $('cgTierInput').value);
  $('apiModal').classList.add('hidden');
  updateFooter();
  showBanner('Saved CoinGecko API session settings.', 3000);
});
$('btnClearApiKey').addEventListener('click', () => {
  setApiConfig('', 'public');
  $('cgKeyInput').value = '';
  $('cgTierInput').value = 'public';
  $('apiModal').classList.add('hidden');
  updateFooter();
  showBanner('Reset to Free Public CoinGecko API.', 3000);
});

updateGuardRpcBox();
runGuard();
