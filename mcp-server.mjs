#!/usr/bin/env node
/**
 * SolGuard Agent MCP — Zero-Dependency Model Context Protocol (MCP) Stdio Server.
 * Speaks JSON-RPC 2.0 over newline-delimited stdio (`initialize`, `tools/list`, `tools/call`).
 * Exposes 5 citation-grounded CoinGecko + Solana agent tools for Claude Desktop, Cursor, or Antigravity.
 */
import readline from 'node:readline';

import {
  KNOWN_TOKENS,
  SOL_MINT,
  USDC_MINT,
  isSolanaAddress,
  evaluateAgentTradeGuard,
  buildDueDiligenceMemo,
  scoutSolanaPools,
  auditDaoTreasuryPolicy,
  attributeTokenMove,
} from './src/engine/agent_core.js';
import {
  fetchReferencePrices,
  fetchTokenInfo,
  fetchTokenPools,
  fetchScoutFeedPools,
  fetchCategories,
  fetchJupiterToken,
  fetchJupiterQuote,
  fetchWalletBalances,
  fetchJupiterPrices,
} from './src/api/client.js';

export const MCP_TOOLS = [
  {
    name: 'solguard_trade_price_check',
    description:
      'Compare a live Jupiter Swap v1 quote against independent CoinGecko spot prices and Solana pool liquidity; returns ALLOW, WARN, or BLOCK with exact basis-point divergence and source citations.',
    inputSchema: {
      type: 'object',
      properties: {
        input_token: { type: 'string', default: 'SOL', description: 'Token symbol (SOL, USDC, BONK, JUP, JTO, WIF, PYTH) or Solana mint.' },
        output_token: { type: 'string', default: 'USDC', description: 'Target token symbol or Solana mint.' },
        input_amount: { type: 'number', default: 10, description: 'Amount of input token in UI units.' },
        warn_gap_bps: { type: 'number', default: 75 },
        block_gap_bps: { type: 'number', default: 200 },
        min_pool_liquidity_usd: { type: 'number', default: 25000 },
      },
      required: ['input_token', 'output_token', 'input_amount'],
    },
  },
  {
    name: 'solguard_token_due_diligence',
    description:
      'Generate a citation-grounded Solana token due-diligence memo combining CoinGecko Onchain liquidity/pools, Jupiter Tokens v2 Mint/Freeze authority & holder audits, and live $1,000 Jupiter exit impact.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', description: 'Solana token symbol (e.g. BONK, JUP) or Base58 mint address.' },
      },
      required: ['token'],
    },
  },
  {
    name: 'solguard_new_pool_scout',
    description:
      'Screen live Solana new & trending pools from CoinGecko Onchain against agent risk rules (min TVL, min 24h vol, min traders, max sell share), separating qualified opportunities from dropped risks.',
    inputSchema: {
      type: 'object',
      properties: {
        min_tvl_usd: { type: 'number', default: 50000 },
        min_vol_24h_usd: { type: 'number', default: 25000 },
        max_sell_share_pct: { type: 'number', default: 68 },
        min_unique_traders_24h: { type: 'number', default: 20 },
      },
    },
  },
  {
    name: 'solguard_treasury_policy_audit',
    description:
      'Audit a Solana DAO or Squads multisig treasury wallet against stablecoin runway and single-asset concentration rules, drafting an unsigned Squads v4 rebalance proposal blueprint.',
    inputSchema: {
      type: 'object',
      properties: {
        vault_address: { type: 'string', description: 'Solana multisig or treasury public key (Base58).' },
        min_stablecoin_pct: { type: 'number', default: 25 },
        max_single_asset_pct: { type: 'number', default: 50 },
      },
      required: ['vault_address'],
    },
  },
  {
    name: 'solguard_why_did_it_move',
    description:
      'Attribute a Solana token 24h move across SOL beta, CoinGecko sector rotation, and on-chain volume/buy-sell imbalance with traceable citations.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', default: 'BONK', description: 'Solana token symbol or mint address.' },
      },
      required: ['token'],
    },
  },
];

async function resolveToken(tok) {
  const clean = String(tok || '').trim();
  const upper = clean.toUpperCase();
  if (KNOWN_TOKENS[upper]) return KNOWN_TOKENS[upper];
  if (isSolanaAddress(clean)) {
    const jt = await fetchJupiterToken(clean);
    const d = jt.ok ? jt.data : null;
    return {
      symbol: (d?.symbol || 'TOKEN').toUpperCase(),
      name: d?.name || 'Solana Token',
      mint: clean,
      cgId: '',
      decimals: Number(d?.decimals ?? 6),
      usdPrice: Number(d?.usdPrice || 0),
    };
  }
  const jt = await fetchJupiterToken(clean);
  if (jt.ok && jt.data?.id) {
    return {
      symbol: (jt.data.symbol || upper).toUpperCase(),
      name: jt.data.name || upper,
      mint: jt.data.id,
      cgId: '',
      decimals: Number(jt.data.decimals ?? 6),
      usdPrice: Number(jt.data.usdPrice || 0),
    };
  }
  return null;
}

export async function dispatchTool(name, args = {}) {
  if (name === 'solguard_trade_price_check') {
    const inTok = await resolveToken(args.input_token || 'SOL');
    const outTok = await resolveToken(args.output_token || 'USDC');
    if (!inTok || !outTok) return { ok: false, error: 'Could not resolve input or output token on Solana.' };
    const amt = Number(args.input_amount ?? 10);
    const amountRaw = Math.max(1, Math.round(amt * Math.pow(10, inTok.decimals)));

    const [cgRes, qRes, poolsRes] = await Promise.all([
      fetchReferencePrices(),
      fetchJupiterQuote({ inputMint: inTok.mint, outputMint: outTok.mint, amountRaw, slippageBps: 50 }),
      outTok.mint === USDC_MINT ? Promise.resolve({ ok: true, data: { data: [] } }) : fetchTokenPools(outTok.mint),
    ]);
    const cg = cgRes.ok ? cgRes.data : {};
    const inUsd = Number(cg?.[inTok.cgId]?.usd || inTok.usdPrice || 0);
    const outUsd = Number(cg?.[outTok.cgId]?.usd || outTok.usdPrice || (outTok.mint === USDC_MINT ? 1 : 0));
    const poolLiq = (poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [])
      .reduce((s, p) => s + Math.max(0, Number(p?.attributes?.reserve_in_usd || 0)), 0);

    return evaluateAgentTradeGuard({
      inputToken: inTok,
      outputToken: outTok,
      inputAmountUi: amt,
      cgInputUsd: inUsd,
      cgOutputUsd: outUsd,
      jupQuote: qRes.ok ? qRes.data : null,
      poolLiquidityUsd: poolLiq,
      policy: {
        warnGapBps: args.warn_gap_bps ?? 75,
        blockGapBps: args.block_gap_bps ?? 200,
        minPoolLiquidityUsd: args.min_pool_liquidity_usd ?? 25000,
      },
    });
  }

  if (name === 'solguard_token_due_diligence') {
    const tok = await resolveToken(args.token || 'BONK');
    if (!tok) return { ok: false, error: `Unknown token: ${args.token}` };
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
    return buildDueDiligenceMemo({
      mint: tok.mint,
      tokenInfo: infoRes.ok ? infoRes.data?.attributes : null,
      jupToken: jupRes.ok ? jupRes.data : null,
      pools: poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [],
      exitQuote1k,
    });
  }

  if (name === 'solguard_new_pool_scout') {
    const feed = await fetchScoutFeedPools();
    return scoutSolanaPools({
      pools: feed.pools,
      rules: {
        minTvlUsd: args.min_tvl_usd ?? 50000,
        minVol24hUsd: args.min_vol_24h_usd ?? 25000,
        maxSellSharePct: args.max_sell_share_pct ?? 68,
        minUniqueTraders24h: args.min_unique_traders_24h ?? 20,
      },
    });
  }

  if (name === 'solguard_treasury_policy_audit') {
    const vault = String(args.vault_address || '').trim();
    if (!isSolanaAddress(vault)) return { ok: false, error: 'vault_address must be a valid Solana Base58 address.' };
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
    const pxMap = pxRes.ok && pxRes.data ? pxRes.data : {};
    const cg = cgRes.ok ? cgRes.data : {};
    const holdings = entries.map((e) => {
      const known = knownByMint.get(e.mint);
      const usdPrice = Number(pxMap[e.mint]?.usdPrice || (known ? cg[known.cgId]?.usd : 0) || 0);
      return { ...e, usdPrice, valueUsd: e.amount * usdPrice };
    });
    return auditDaoTreasuryPolicy({
      vaultAddress: vault,
      holdings,
      policy: { minStablecoinPct: args.min_stablecoin_pct ?? 25, maxSingleAssetPct: args.max_single_asset_pct ?? 50 },
    });
  }

  if (name === 'solguard_why_did_it_move') {
    const tok = await resolveToken(args.token || 'BONK');
    if (!tok) return { ok: false, error: `Unknown token: ${args.token}` };
    const [cgRes, poolsRes, catsRes] = await Promise.all([
      fetchReferencePrices(),
      fetchTokenPools(tok.mint),
      fetchCategories(),
    ]);
    const cg = cgRes.ok ? cgRes.data : {};
    const pools = poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [];
    const primary = pools[0]?.attributes || {};
    const solChg = Number(cg?.solana?.usd_24h_change || 0);
    const tokenChg = Number(primary?.price_change_percentage?.h24 ?? cg?.[tok.cgId]?.usd_24h_change ?? 0);
    const cats = catsRes.ok && Array.isArray(catsRes.data) ? catsRes.data : [];
    const sector = cats.find((c) => c.id === (tok.symbol === 'BONK' || tok.symbol === 'WIF' ? 'solana-meme-coins' : 'decentralized-finance-defi')) || {};
    const totalTvl = pools.reduce((s, p) => s + Math.max(0, Number(p?.attributes?.reserve_in_usd || 0)), 0);
    const totalVol = pools.reduce((s, p) => s + Math.max(0, Number(p?.attributes?.volume_usd?.h24 || 0)), 0);
    return attributeTokenMove({
      symbol: tok.symbol,
      tokenChg24h: tokenChg,
      solChg24h: solChg,
      sectorName: sector.name || 'DeFi',
      sectorChg24h: Number(sector.market_cap_change_24h || 0),
      buys1h: Number(primary?.transactions?.h1?.buys || 0),
      sells1h: Number(primary?.transactions?.h1?.sells || 0),
      vol24hUsd: totalVol,
      tvlUsd: totalTvl,
    });
  }

  return { ok: false, error: `Unknown tool: ${name}` };
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try { msg = JSON.parse(trimmed); } catch { return; }

    if (msg.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'solguard-agent-mcp', version: '1.0.0' },
        },
      });
    } else if (msg.method === 'notifications/initialized') {
      // no response required
    } else if (msg.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: msg.id, result: { tools: MCP_TOOLS } });
    } else if (msg.method === 'tools/call') {
      const { name, arguments: toolArgs } = msg.params || {};
      try {
        const out = await dispatchTool(name, toolArgs || {});
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] },
        });
      } catch (err) {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(err?.message || err) }) }] },
        });
      }
    } else if (msg.id !== undefined) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
    }
  });
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('mcp-server.mjs')) {
  startStdioServer();
}
