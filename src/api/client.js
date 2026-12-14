/**
 * SolGuard Agent MCP — Universal (Node 20+ & Browser) Rate-Limit-Safe CoinGecko + GeckoTerminal + Jupiter Client.
 * Runs identically inside `mcp-server.mjs`, `cli.mjs`, and the live GitHub Pages browser console!
 */

import { KNOWN_TOKENS, SOL_MINT, USDC_MINT } from '../engine/agent_core.js';

const CACHE_PREFIX = 'solguard_v1:';
const MEM = new Map();
const IN_FLIGHT = new Map();

function makeQueue(minGapMs) {
  let last = 0;
  let chain = Promise.resolve();
  return (fn) => {
    const task = chain.then(async () => {
      const wait = Math.max(0, last + minGapMs - Date.now());
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      return fn();
    });
    chain = task.catch(() => {});
    return task;
  };
}

const cgQueue = makeQueue(1400);
const gtQueue = makeQueue(1000);
const jupQueue = makeQueue(250);

export const telemetry = { liveCalls: 0, cacheHits: 0, rateLimits: 0 };

export function getApiConfig() {
  if (typeof process !== 'undefined' && process?.env) {
    const key = process.env.COINGECKO_API_KEY || '';
    const tier = process.env.COINGECKO_API_TIER || (key ? 'demo' : 'public');
    return { key, tier };
  }
  try {
    return {
      key: sessionStorage.getItem('sg_cg_key') || '',
      tier: sessionStorage.getItem('sg_cg_tier') || 'public',
    };
  } catch {
    return { key: '', tier: 'public' };
  }
}

export function setApiConfig(key, tier) {
  try {
    if (key) sessionStorage.setItem('sg_cg_key', key.trim());
    else sessionStorage.removeItem('sg_cg_key');
    sessionStorage.setItem('sg_cg_tier', tier || 'public');
  } catch { /* node env */ }
}

function readCache(key, ttlMs) {
  const now = Date.now();
  const m = MEM.get(key);
  if (m && now - m.ts < ttlMs) {
    telemetry.cacheHits++;
    return { data: m.data, stale: false, ts: m.ts };
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.data !== undefined) {
          MEM.set(key, parsed);
          if (now - parsed.ts < ttlMs) {
            telemetry.cacheHits++;
            return { data: parsed.data, stale: false, ts: parsed.ts };
          }
          return { data: parsed.data, stale: true, ts: parsed.ts };
        }
      }
    } catch { /* ignore */ }
  }
  return null;
}

function writeCache(key, data) {
  const entry = { ts: Date.now(), data };
  MEM.set(key, entry);
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry)); } catch { /* ignore */ }
  }
}

async function fetchCached(key, url, { ttlMs = 60_000, queue = jupQueue, headers = {}, retries = 1 } = {}) {
  const cached = readCache(key, ttlMs);
  if (cached && !cached.stale) return { ok: true, data: cached.data, fromCache: true, ts: cached.ts };
  if (IN_FLIGHT.has(key)) return IN_FLIGHT.get(key);

  const p = (async () => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await queue(() => fetch(url, { headers: { Accept: 'application/json', ...headers } }));
        if (res.status === 429) {
          telemetry.rateLimits++;
          if (attempt < retries) {
            await new Promise((r) => setTimeout(r, 1800 * (attempt + 1)));
            continue;
          }
          if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, rateLimited: true, ts: cached.ts };
          return { ok: false, status: 429, error: 'Rate limit reached — retry in a moment or configure COINGECKO_API_KEY.' };
        }
        if (!res.ok) {
          if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, ts: cached.ts };
          return { ok: false, status: res.status, error: `HTTP ${res.status}` };
        }
        const data = await res.json();
        telemetry.liveCalls++;
        writeCache(key, data);
        return { ok: true, data, fromCache: false, ts: Date.now() };
      } catch (err) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, rateLimited: true, ts: cached.ts };
        return { ok: false, error: err?.message || 'Network error' };
      }
    }
    return { ok: false, error: 'Request failed' };
  })().finally(() => IN_FLIGHT.delete(key));

  IN_FLIGHT.set(key, p);
  return p;
}

function isVercelRuntime() {
  try {
    return typeof location !== 'undefined' && /\.vercel\.app$/i.test(location.hostname);
  } catch {
    return false;
  }
}

function cgUrl(pathAndQuery) {
  const { key, tier } = getApiConfig();
  if (isVercelRuntime()) {
    const [rawPath, rawQuery = ''] = pathAndQuery.split('?');
    const sep = rawQuery ? '&' : '';
    const headers = key ? (tier === 'pro' ? { 'x-cg-pro-api-key': key } : { 'x-cg-demo-api-key': key }) : {};
    return { url: `/api/cg?host=cg&path=${encodeURIComponent(rawPath)}${sep}${rawQuery}`, headers };
  }
  if (key && tier === 'pro') {
    return { url: `https://pro-api.coingecko.com/api/v3${pathAndQuery}`, headers: { 'x-cg-pro-api-key': key } };
  }
  return {
    url: `https://api.coingecko.com/api/v3${pathAndQuery}`,
    headers: key ? { 'x-cg-demo-api-key': key } : {},
  };
}

function gtUrl(pathAndQuery) {
  if (isVercelRuntime()) {
    const [rawPath, rawQuery = ''] = pathAndQuery.split('?');
    const sep = rawQuery ? '&' : '';
    return `/api/cg?host=gt&path=${encodeURIComponent(rawPath)}${sep}${rawQuery}`;
  }
  return `https://api.geckoterminal.com/api/v2${pathAndQuery}`;
}

export async function fetchReferencePrices() {
  const ids = Object.values(KNOWN_TOKENS).map((t) => t.cgId).join(',');
  const { url, headers } = cgUrl(`/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true`);
  return fetchCached('cg_ref_prices', url, { ttlMs: 90_000, queue: cgQueue, headers });
}

export async function fetchTokenInfo(mint) {
  const url = gtUrl(`/networks/solana/tokens/${encodeURIComponent(mint)}/info`);
  return fetchCached(`gt_info_${mint}`, url, { ttlMs: 180_000, queue: gtQueue });
}

export async function fetchTokenPools(mint) {
  const url = gtUrl(`/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`);
  return fetchCached(`gt_pools_${mint}`, url, { ttlMs: 90_000, queue: gtQueue });
}

export async function fetchScoutFeedPools() {
  const n = await fetchCached('gt_new_scout', gtUrl('/networks/solana/new_pools?page=1'), { ttlMs: 90_000, queue: gtQueue, retries: 2 });
  const t = await fetchCached('gt_trend_scout', gtUrl('/networks/solana/trending_pools?page=1'), { ttlMs: 90_000, queue: gtQueue, retries: 2 });
  const list = [
    ...(t.ok && Array.isArray(t.data?.data) ? t.data.data : []),
    ...(n.ok && Array.isArray(n.data?.data) ? n.data.data : []),
  ];
  return { ok: n.ok || t.ok, pools: list };
}

export async function fetchCategories() {
  const { url, headers } = cgUrl('/coins/categories?order=market_cap_desc');
  return fetchCached('cg_cats_agent', url, { ttlMs: 240_000, queue: cgQueue, headers });
}

export async function fetchJupiterToken(mintOrQuery) {
  const url = `https://lite-api.jup.ag/tokens/v2/search?query=${encodeURIComponent(mintOrQuery)}`;
  const res = await fetchCached(`jup_t_${mintOrQuery}`, url, { ttlMs: 120_000, queue: jupQueue });
  if (res.ok && Array.isArray(res.data)) {
    const exact = res.data.find((x) => x.id === mintOrQuery || String(x.symbol || '').toUpperCase() === String(mintOrQuery).toUpperCase()) || res.data[0] || null;
    return { ...res, data: exact };
  }
  return res;
}

export async function fetchJupiterQuote({ inputMint, outputMint, amountRaw, slippageBps = 50 }) {
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(inputMint)}&outputMint=${encodeURIComponent(outputMint)}&amount=${encodeURIComponent(String(amountRaw))}&slippageBps=${slippageBps}`;
  return fetchCached(`jup_q_${inputMint}_${outputMint}_${amountRaw}`, url, { ttlMs: 25_000, queue: jupQueue });
}

export async function fetchWalletBalances(walletAddress) {
  const url = `https://lite-api.jup.ag/ultra/v1/balances/${encodeURIComponent(walletAddress)}`;
  return fetchCached(`jup_bal_${walletAddress}`, url, { ttlMs: 45_000, queue: jupQueue });
}

export async function fetchJupiterPrices(mints) {
  const clean = (mints || []).filter(Boolean).slice(0, 25);
  if (!clean.length) return { ok: true, data: {} };
  const url = `https://lite-api.jup.ag/price/v3?ids=${encodeURIComponent(clean.join(','))}`;
  return fetchCached(`jup_p3_${clean.slice(0, 4).join('_')}_${clean.length}`, url, { ttlMs: 45_000, queue: jupQueue });
}

export { SOL_MINT, USDC_MINT };
