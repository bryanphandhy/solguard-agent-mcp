import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
} from '../src/engine/agent_core.js';
import { buildMcpManifest, handleJsonRpcMessage } from '../api/mcp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_PATH = path.resolve(__dirname, '..', 'mcp-server.mjs');
const CLI_PATH = path.resolve(__dirname, '..', 'cli.mjs');

test('1. Trade guard ALLOWS execution when Jupiter quote aligns within 75 bps of CoinGecko spot', () => {
  const res = evaluateAgentTradeGuard({
    inputToken: KNOWN_TOKENS.SOL,
    outputToken: KNOWN_TOKENS.USDC,
    inputAmountUi: 10,
    cgInputUsd: 58.0,
    cgOutputUsd: 1.0,
    jupQuote: { outAmount: String(579_200_000), priceImpactPct: '0.0012', routePlan: [{ swapInfo: { label: 'Raydium CLMM' } }] },
    poolLiquidityUsd: 15_000_000,
  });
  assert.equal(res.ok, true);
  assert.equal(res.decision, 'ALLOW');
  assert.equal(res.allowExecution, true);
  assert.ok(res.gapBps < 20);
  assert.ok(res.citations.length >= 2);
});

test('2. Trade guard WARNS when execution trails CoinGecko reference by 75..199 bps', () => {
  const res = evaluateAgentTradeGuard({
    inputToken: KNOWN_TOKENS.SOL,
    outputToken: KNOWN_TOKENS.USDC,
    inputAmountUi: 10,
    cgInputUsd: 58.0,
    cgOutputUsd: 1.0,
    jupQuote: { outAmount: String(573_000_000), priceImpactPct: '0.005', routePlan: [] }, // ~120 bps gap
    poolLiquidityUsd: 500_000,
  });
  assert.equal(res.decision, 'WARN');
  assert.equal(res.allowExecution, false);
  assert.ok(res.gapBps > 100 && res.gapBps < 150);
});

test('3. Trade guard BLOCKS when execution trails CoinGecko reference by >=200 bps (sandwich/stale protection)', () => {
  const res = evaluateAgentTradeGuard({
    inputToken: KNOWN_TOKENS.SOL,
    outputToken: KNOWN_TOKENS.USDC,
    inputAmountUi: 100,
    cgInputUsd: 58.0,
    cgOutputUsd: 1.0,
    jupQuote: { outAmount: String(5_550_000_000), priceImpactPct: '0.043', routePlan: [] }, // ~431 bps gap
    poolLiquidityUsd: 500_000,
  });
  assert.equal(res.decision, 'BLOCK');
  assert.equal(res.allowExecution, false);
  assert.ok(res.gapBps >= 400);
});

test('4. Trade guard BLOCKS when CoinGecko Onchain pool liquidity falls below policy floor', () => {
  const res = evaluateAgentTradeGuard({
    inputToken: KNOWN_TOKENS.USDC,
    outputToken: KNOWN_TOKENS.BONK,
    inputAmountUi: 100,
    cgInputUsd: 1.0,
    cgOutputUsd: 0.000002,
    jupQuote: { outAmount: String(50_000_000 * 1e5), priceImpactPct: '0.001' },
    poolLiquidityUsd: 8_000,
    policy: { minPoolLiquidityUsd: 25_000 },
  });
  assert.equal(res.decision, 'BLOCK');
  assert.match(res.reasons[0], /below policy minimum/i);
});

test('5. Trade guard BLOCKS when no Jupiter route is returned', () => {
  const res = evaluateAgentTradeGuard({
    inputToken: KNOWN_TOKENS.SOL,
    outputToken: KNOWN_TOKENS.USDC,
    inputAmountUi: 10,
    cgInputUsd: 58.0,
    cgOutputUsd: 1.0,
    jupQuote: null,
  });
  assert.equal(res.decision, 'BLOCK');
});

test('6. Trade guard validates positive input amounts and prices', () => {
  assert.equal(evaluateAgentTradeGuard({ inputToken: KNOWN_TOKENS.SOL, outputToken: KNOWN_TOKENS.USDC, inputAmountUi: 0, cgInputUsd: 58, cgOutputUsd: 1 }).ok, false);
  assert.equal(evaluateAgentTradeGuard({ inputToken: KNOWN_TOKENS.SOL, outputToken: KNOWN_TOKENS.USDC, inputAmountUi: 5, cgInputUsd: 0, cgOutputUsd: 1 }).ok, false);
});

test('7. Due-diligence memo grades clean liquid token as PASS with 4 citations', () => {
  const res = buildDueDiligenceMemo({
    mint: KNOWN_TOKENS.BONK.mint,
    tokenInfo: { name: 'Bonk', symbol: 'BONK' },
    jupToken: { holderCount: 1_000_000, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 18 } },
    pools: [{ attributes: { base_token_price_usd: '0.0000019', reserve_in_usd: '5400000', volume_usd: { h24: '2100000' }, pool_created_at: '2024-05-01T00:00:00Z' } }],
    exitQuote1k: { priceImpactPct: '0.002' },
    nowMs: Date.parse('2026-12-14T00:00:00Z'),
  });
  assert.equal(res.grade, 'PASS');
  assert.equal(res.flags.length, 0);
  assert.equal(res.citations.length, 4);
  assert.match(res.memoMarkdown, /\[CG-Pools\]/);
  assert.match(res.memoMarkdown, /\[JUP-Audit\]/);
});

test('8. Due-diligence memo REJECTS token with active mint authority', () => {
  const res = buildDueDiligenceMemo({
    mint: 'Mintable111111111111111111111111111111111111',
    jupToken: { name: 'Dilute', symbol: 'DIL', audit: { mintAuthorityDisabled: false, freezeAuthorityDisabled: true, topHoldersPercentage: 22 } },
    pools: [{ attributes: { reserve_in_usd: '100000' } }],
  });
  assert.equal(res.grade, 'REJECT');
  assert.ok(res.flags.some((f) => f.includes('CRITICAL')));
});

test('9. Due-diligence memo REJECTS thin-liquidity concentrated rug token', () => {
  const res = buildDueDiligenceMemo({
    mint: 'RugMint1111111111111111111111111111111111111',
    jupToken: { audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: false, topHoldersPercentage: 78 } },
    pools: [{ attributes: { reserve_in_usd: '4000' } }],
    exitQuote1k: { priceImpactPct: '0.18' },
  });
  assert.equal(res.grade, 'REJECT');
  assert.ok(res.flags.length >= 3);
});

test('10. Due-diligence memo marks native SOL authorities locked automatically', () => {
  const res = buildDueDiligenceMemo({ mint: SOL_MINT, pools: [{ attributes: { reserve_in_usd: '90000000' } }] });
  assert.equal(res.metrics.mintLocked, true);
  assert.equal(res.metrics.freezeLocked, true);
  assert.equal(res.grade, 'PASS');
});

test('11. New-pool scout separates qualified liquid pools from dropped thin/dumping pools', () => {
  const res = scoutSolanaPools({
    pools: [
      { id: 'solana_good', relationships: { dex: { data: { id: 'pumpswap' } } }, attributes: { address: 'good1', name: 'GOOD / SOL', reserve_in_usd: '120000', volume_usd: { h24: '350000' }, transactions: { h24: { buys: 140, sells: 110, unique_traders: 95 } } } },
      { id: 'solana_thin', relationships: { dex: { data: { id: 'pump-fun' } } }, attributes: { address: 'thin1', name: 'THIN / SOL', reserve_in_usd: '1200', volume_usd: { h24: '500' }, transactions: { h24: { buys: 2, sells: 1, unique_traders: 2 } } } },
      { id: 'solana_dump', relationships: { dex: { data: { id: 'raydium' } } }, attributes: { address: 'dump1', name: 'DUMP / SOL', reserve_in_usd: '90000', volume_usd: { h24: '80000' }, transactions: { h24: { buys: 10, sells: 90, unique_traders: 40 } } } },
    ],
    rules: { minTvlUsd: 50_000, minVol24hUsd: 25_000, maxSellSharePct: 68, minUniqueTraders24h: 20 },
  });
  assert.equal(res.scanned, 3);
  assert.equal(res.qualifiedCount, 1);
  assert.equal(res.droppedCount, 2);
  assert.equal(res.qualified[0].name, 'GOOD / SOL');
  assert.match(res.dailyBrief, /1 qualified \/ 2 dropped/);
});

test('12. DAO Treasury policy audit returns COMPLIANT when runway & concentration caps are met', () => {
  const res = auditDaoTreasuryPolicy({
    vaultAddress: 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ',
    holdings: [
      { mint: USDC_MINT, symbol: 'USDC', amount: 400_000, usdPrice: 1, valueUsd: 400_000 },
      { mint: SOL_MINT, symbol: 'SOL', amount: 5000, usdPrice: 60, valueUsd: 300_000 },
      { mint: KNOWN_TOKENS.JUP.mint, symbol: 'JUP', amount: 1_500_000, usdPrice: 0.2, valueUsd: 300_000 },
    ],
    policy: { minStablecoinPct: 25, maxSingleAssetPct: 50 },
  });
  assert.equal(res.status, 'COMPLIANT');
  assert.equal(res.breaches.length, 0);
  assert.equal(res.proposedActions.length, 0);
});

test('13. DAO Treasury policy audit flags ACTION_REQUIRED & drafts Squads v4 swap when stable runway is low', () => {
  const res = auditDaoTreasuryPolicy({
    vaultAddress: 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ',
    holdings: [
      { mint: USDC_MINT, symbol: 'USDC', amount: 50_000, usdPrice: 1, valueUsd: 50_000 },
      { mint: SOL_MINT, symbol: 'SOL', amount: 15_000, usdPrice: 60, valueUsd: 900_000 },
    ],
    policy: { minStablecoinPct: 25, maxSingleAssetPct: 50 },
  });
  assert.equal(res.status, 'ACTION_REQUIRED');
  assert.ok(res.breaches.some((b) => b.code === 'STABLE_RUNWAY_LOW'));
  assert.ok(res.breaches.some((b) => b.code === 'SINGLE_ASSET_CONCENTRATION'));
  assert.equal(res.proposedActions.length, 1);
  assert.equal(res.proposedActions[0].type, 'SQUADS_SWAP_TO_USDC');
  assert.match(res.squadsProposal.protocol, /Squads v4/);
});

test('14. DAO Treasury policy audit flags WATCH when single non-stable asset breaches cap despite adequate stables', () => {
  const res = auditDaoTreasuryPolicy({
    vaultAddress: 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ',
    holdings: [
      { mint: USDC_MINT, symbol: 'USDC', amount: 300_000, usdPrice: 1, valueUsd: 300_000 },
      { mint: SOL_MINT, symbol: 'SOL', amount: 11_666, usdPrice: 60, valueUsd: 700_000 },
    ],
    policy: { minStablecoinPct: 25, maxSingleAssetPct: 50 },
  });
  assert.equal(res.status, 'WATCH');
  assert.equal(res.proposedActions[0].type, 'SQUADS_TRIM_CONCENTRATION');
});

test('15. attributeTokenMove identifies idiosyncratic on-chain surge vs flat SOL', () => {
  const res = attributeTokenMove({
    symbol: 'BONK',
    tokenChg24h: 18.4,
    solChg24h: 0.5,
    sectorName: 'Solana Meme',
    sectorChg24h: 1.2,
    buys1h: 180,
    sells1h: 60,
    vol24hUsd: 4_000_000,
    tvlUsd: 1_500_000,
  });
  assert.equal(res.primaryDriver, 'Idiosyncratic on-chain buying surge');
  assert.ok(res.idiosyncraticSpreadPct > 17);
  assert.equal(res.buyPct1h, 75);
});

test('16. attributeTokenMove identifies sector rotation when token tracks hot sector', () => {
  const res = attributeTokenMove({
    symbol: 'JUP',
    tokenChg24h: 4.1,
    solChg24h: 1.0,
    sectorName: 'DeFi',
    sectorChg24h: 4.5,
    buys1h: 50,
    sells1h: 50,
    vol24hUsd: 500_000,
    tvlUsd: 5_000_000,
  });
  assert.equal(res.primaryDriver, 'DeFi sector rotation');
});

test('17. attributeTokenMove identifies broad SOL market beta when spread is small', () => {
  const res = attributeTokenMove({
    symbol: 'JTO',
    tokenChg24h: -1.4,
    solChg24h: -1.2,
    sectorName: 'DeFi',
    sectorChg24h: -0.4,
    buys1h: 20,
    sells1h: 22,
    vol24hUsd: 100_000,
    tvlUsd: 1_000_000,
  });
  assert.equal(res.primaryDriver, 'Broad SOL market beta');
});

test('18. isSolanaAddress validates real Base58 addresses and rejects EVM / junk strings', () => {
  assert.equal(isSolanaAddress(SOL_MINT), true);
  assert.equal(isSolanaAddress(USDC_MINT), true);
  assert.equal(isSolanaAddress('0x0000000000000000000000000000000000000000'), false);
  assert.equal(isSolanaAddress('bad!char'), false);
});

test('19. Real Stdio MCP Server JSON-RPC 2.0 handshake & tools/list returns all 5 grounded tools', () => {
  const input = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'solguard_treasury_policy_audit', arguments: { vault_address: 'INVALID_ADDR' } } }),
  ].join('\n') + '\n';

  const cp = spawnSync(process.execPath, [MCP_PATH], { input, encoding: 'utf8', timeout: 15000 });
  assert.equal(cp.status, 0, cp.stderr);
  const responses = cp.stdout.trim().split('\n').map((l) => JSON.parse(l));
  const initResp = responses.find((r) => r.id === 1);
  const listResp = responses.find((r) => r.id === 2);
  const callResp = responses.find((r) => r.id === 3);

  assert.equal(initResp.result.serverInfo.name, 'solguard-agent-mcp');
  assert.equal(listResp.result.tools.length, 5);
  const names = listResp.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'solguard_trade_price_check',
    'solguard_token_due_diligence',
    'solguard_new_pool_scout',
    'solguard_treasury_policy_audit',
    'solguard_why_did_it_move',
  ]);
  const errPayload = JSON.parse(callResp.result.content[0].text);
  assert.equal(errPayload.ok, false);
  assert.match(errPayload.error, /Base58/);
});

test('20. Autonomous CLI prints clean help output with zero runtime dependencies', () => {
  const cp = spawnSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(cp.status, 0, cp.stderr);
  assert.match(cp.stdout, /SolGuard Agent CLI/);
  assert.match(cp.stdout, /node cli\.mjs guard/);
});

test('21. Remote Streamable HTTP MCP handler supports initialize, tools/list, and manifest cleanly', async () => {
  const manifest = buildMcpManifest('https://solguard-agent-mcp.vercel.app');
  assert.equal(manifest.toolsCount, 5);
  assert.equal(manifest.endpoint, 'https://solguard-agent-mcp.vercel.app/api/mcp');

  const init = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} });
  assert.equal(init.status, 200);
  assert.equal(init.payload.result.serverInfo.version, '2.0.0');

  const list = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} });
  assert.equal(list.payload.result.tools.length, 5);

  const errCall = await handleJsonRpcMessage({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'solguard_treasury_policy_audit', arguments: { vault_address: 'NOT_A_WALLET' } },
  });
  const parsed = JSON.parse(errCall.payload.result.content[0].text);
  assert.equal(parsed.ok, false);
});
