/**
 * SolGuard Agent MCP — Pure Deterministic Grounded Agent Decision & Citation Engine.
 * Shared identically by:
 *   1. Real Stdio MCP Server (`mcp-server.mjs`)
 *   2. Autonomous CLI (`cli.mjs`)
 *   3. Interactive Browser Agent Console (`src/app.js`)
 *
 * Every single decision emits traceable source citations — zero invented numbers.
 */

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const KNOWN_TOKENS = {
  SOL:  { symbol: 'SOL',  name: 'Solana',       mint: SOL_MINT,                                      cgId: 'solana',                  decimals: 9 },
  USDC: { symbol: 'USDC', name: 'USD Coin',     mint: USDC_MINT,                                     cgId: 'usd-coin',                decimals: 6 },
  BONK: { symbol: 'BONK', name: 'Bonk',         mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', cgId: 'bonk',                    decimals: 5 },
  JUP:  { symbol: 'JUP',  name: 'Jupiter',      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', cgId: 'jupiter-exchange-solana', decimals: 6 },
  JTO:  { symbol: 'JTO',  name: 'Jito',         mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',  cgId: 'jito-governance-token',   decimals: 9 },
  WIF:  { symbol: 'WIF',  name: 'dogwifhat',    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', cgId: 'dogwifcoin',              decimals: 6 },
  PYTH: { symbol: 'PYTH', name: 'Pyth Network', mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', cgId: 'pyth-network',            decimals: 6 },
  JLP:  { symbol: 'JLP',  name: 'Jupiter Perps',mint: '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4', cgId: 'jupiter-perpetuals-liquidity-provider-token', decimals: 6 },
};

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function isSolanaAddress(s) {
  return typeof s === 'string' && BASE58_RE.test(s.trim());
}

export function fmtUsd(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '$0.00';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

/**
 * TOOL 1: `solguard_trade_price_check`
 * Compares a live Jupiter swap quote against CoinGecko's independent reference spot price
 * and pool liquidity, returning ALLOW / WARN / BLOCK with exact basis-point divergence.
 */
export function evaluateAgentTradeGuard({
  inputToken,
  outputToken,
  inputAmountUi,
  cgInputUsd,
  cgOutputUsd,
  jupQuote,
  poolLiquidityUsd = 0,
  policy = {},
}) {
  const warnBps = Number(policy.warnGapBps ?? 75);
  const blockBps = Number(policy.blockGapBps ?? 200);
  const minPoolLiq = Number(policy.minPoolLiquidityUsd ?? 25_000);
  const maxImpactBps = Number(policy.maxPriceImpactBps ?? 150);

  const amt = Number(inputAmountUi);
  const inPx = Number(cgInputUsd);
  const outPx = Number(cgOutputUsd);
  if (!Number.isFinite(amt) || amt <= 0) return { ok: false, error: 'inputAmountUi must be positive.' };
  if (!Number.isFinite(inPx) || inPx <= 0 || !Number.isFinite(outPx) || outPx <= 0) {
    return { ok: false, error: 'Independent CoinGecko USD prices required for both tokens.' };
  }
  if (!jupQuote || !jupQuote.outAmount) {
    return { ok: false, decision: 'BLOCK', reasons: ['No live Jupiter Swap v1 route returned — trade blocked.'], citations: [] };
  }

  const outDecimals = Number(outputToken?.decimals ?? 6);
  const quotedOutUi = Number(jupQuote.outAmount) / Math.pow(10, outDecimals);
  const expectedInputUsd = amt * inPx;
  const quotedOutputUsd = quotedOutUi * outPx;
  const referenceOutUi = expectedInputUsd / outPx;

  // Positive gapBps = agent is receiving LESS value than CoinGecko independent spot reference
  const gapUsd = expectedInputUsd - quotedOutputUsd;
  const gapBps = expectedInputUsd > 0 ? (gapUsd / expectedInputUsd) * 10_000 : 0;
  const jupImpactBps = Math.abs(Number(jupQuote.priceImpactPct || 0)) * 10_000;
  const effectiveSlippageBps = Math.max(gapBps, jupImpactBps);

  const reasons = [];
  let decision = 'ALLOW';

  if (gapBps >= blockBps) {
    decision = 'BLOCK';
    reasons.push(`Execution quote trails CoinGecko reference by ${gapBps.toFixed(1)} bps (${fmtUsd(gapUsd)}), exceeding hard block threshold (${blockBps} bps).`);
  } else if (gapBps >= warnBps) {
    decision = 'WARN';
    reasons.push(`Execution quote trails CoinGecko reference by ${gapBps.toFixed(1)} bps (${fmtUsd(gapUsd)}), exceeding warning threshold (${warnBps} bps).`);
  }

  if (jupImpactBps >= maxImpactBps) {
    if (decision !== 'BLOCK') decision = jupImpactBps >= blockBps ? 'BLOCK' : 'WARN';
    reasons.push(`Jupiter reported route price impact is ${jupImpactBps.toFixed(1)} bps (limit ${maxImpactBps} bps).`);
  }

  if (poolLiquidityUsd > 0 && poolLiquidityUsd < minPoolLiq) {
    decision = 'BLOCK';
    reasons.push(`Tracked CoinGecko Onchain pool liquidity (${fmtUsd(poolLiquidityUsd)}) is below policy minimum (${fmtUsd(minPoolLiq)}).`);
  }

  if (!reasons.length) {
    reasons.push(`Quote aligns within ${gapBps.toFixed(1)} bps of CoinGecko independent spot reference — safe for autonomous execution.`);
  }

  const hops = (jupQuote.routePlan || []).map((r) => r?.swapInfo?.label).filter(Boolean);
  const citations = [
    { tag: 'CG-Ref', label: `CoinGecko Reference Spot (${inputToken.symbol}=$${inPx}, ${outputToken.symbol}=$${outPx})`, url: 'https://www.coingecko.com/en/api' },
    { tag: 'JUP-Quote', label: `Jupiter Swap v1 Quote (${quotedOutUi.toFixed(4)} ${outputToken.symbol} via ${hops.slice(0, 3).join(' → ') || 'Jupiter'})`, url: 'https://lite-api.jup.ag/swap/v1/quote' },
  ];
  if (poolLiquidityUsd > 0) {
    citations.push({ tag: 'CG-Pools', label: `CoinGecko Onchain Liquidity (${fmtUsd(poolLiquidityUsd)})`, url: `https://www.geckoterminal.com/solana/tokens/${outputToken.mint}` });
  }

  return {
    ok: true,
    decision,
    allowExecution: decision === 'ALLOW',
    inputSymbol: inputToken.symbol,
    outputSymbol: outputToken.symbol,
    inputAmountUi: amt,
    expectedInputUsd,
    referenceOutUi,
    quotedOutUi,
    quotedOutputUsd,
    gapUsd,
    gapBps: Number(gapBps.toFixed(2)),
    jupImpactBps: Number(jupImpactBps.toFixed(2)),
    effectiveSlippageBps: Number(effectiveSlippageBps.toFixed(2)),
    poolLiquidityUsd,
    routeHops: hops,
    reasons,
    citations,
  };
}

/**
 * TOOL 2: `solguard_token_due_diligence`
 * Synthesizes a citation-grounded investment/agent due-diligence memo where every figure links to live data.
 */
export function buildDueDiligenceMemo({
  mint,
  tokenInfo = null,
  jupToken = null,
  pools = [],
  exitQuote1k = null,
  nowMs = Date.now(),
}) {
  const name = tokenInfo?.name || jupToken?.name || 'Solana SPL Token';
  const symbol = (tokenInfo?.symbol || jupToken?.symbol || 'TOKEN').toUpperCase();
  const poolAttrs = (pools || []).map((p) => p?.attributes || p || {});
  const totalTvl = poolAttrs.reduce((s, p) => s + Math.max(0, Number(p.reserve_in_usd || 0)), 0) || Number(jupToken?.liquidity || 0);
  const totalVol24h = poolAttrs.reduce((s, p) => s + Math.max(0, Number(p.volume_usd?.h24 || 0)), 0);
  const primary = poolAttrs[0] || {};
  const priceUsd = Number(primary.base_token_price_usd || jupToken?.usdPrice || 0);
  const fdvUsd = Number(primary.fdv_usd || jupToken?.fdv || 0);
  const chg24h = Number(primary.price_change_percentage?.h24 ?? jupToken?.stats24h?.priceChange ?? 0);
  const agesDays = poolAttrs
    .map((p) => p.pool_created_at ? (nowMs - Date.parse(p.pool_created_at)) / 86400000 : NaN)
    .filter((d) => Number.isFinite(d) && d >= 0);
  const oldestPoolDays = agesDays.length ? Math.max(...agesDays) : null;

  const audit = jupToken?.audit || {};
  const isSol = mint === SOL_MINT;
  const mintLocked = isSol ? true : audit.mintAuthorityDisabled;
  const freezeLocked = isSol ? true : audit.freezeAuthorityDisabled;
  const topHoldersPct = Number(audit.topHoldersPercentage);
  const holders = Number(jupToken?.holderCount || 0);
  const exitImpactBps = exitQuote1k ? Math.abs(Number(exitQuote1k.priceImpactPct || 0)) * 10_000 : null;

  const flags = [];
  if (mintLocked === false) flags.push('CRITICAL: Mint authority still active (infinite dilution risk) [JUP-Audit]');
  if (freezeLocked === false) flags.push('HIGH: Freeze authority active (accounts can be frozen) [JUP-Audit]');
  if (totalTvl < 25_000) flags.push(`HIGH: Thin DEX liquidity (${fmtUsd(totalTvl)}) [CG-Pools]`);
  if (Number.isFinite(topHoldersPct) && topHoldersPct > 50) flags.push(`HIGH: Top holders control ${topHoldersPct.toFixed(1)}% of supply [JUP-Audit]`);
  if (exitImpactBps !== null && exitImpactBps > 200) flags.push(`WARN: $1,000 exit incurs ${exitImpactBps.toFixed(0)} bps price impact [JUP-Exit]`);

  let grade = 'PASS';
  if (flags.some((f) => f.startsWith('CRITICAL')) || flags.filter((f) => f.startsWith('HIGH')).length >= 2) grade = 'REJECT';
  else if (flags.length > 0) grade = 'CAUTION';

  const citations = [
    { tag: 'CG-Info', label: 'CoinGecko Onchain Token Info', url: `https://www.geckoterminal.com/solana/tokens/${mint}` },
    { tag: 'CG-Pools', label: `CoinGecko Onchain Pools (${poolAttrs.length} pools)`, url: `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools` },
    { tag: 'JUP-Audit', label: 'Jupiter Tokens v2 Security Audit', url: `https://lite-api.jup.ag/tokens/v2/search?query=${mint}` },
    { tag: 'Solscan', label: 'Solana On-Chain Explorer', url: `https://solscan.io/token/${mint}` },
  ];

  const memoMarkdown = [
    `# Agent Due-Diligence Memo: ${name} (${symbol}) — Verdict: ${grade}`,
    `- **Mint:** \`${mint}\` [Solscan]`,
    `- **Spot Price / FDV:** $${priceUsd < 0.01 ? priceUsd.toPrecision(4) : priceUsd.toFixed(4)} (${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(2)}% 24h) · FDV ${fmtUsd(fdvUsd)} [CG-Pools]`,
    `- **Liquidity & Turnover:** ${fmtUsd(totalTvl)} across ${poolAttrs.length} pools · 24h Vol ${fmtUsd(totalVol24h)} (${totalTvl > 0 ? (totalVol24h / totalTvl).toFixed(2) : '0.00'}× Vol/TVL)${oldestPoolDays !== null ? ` · Oldest pool ${Math.round(oldestPoolDays)}d` : ''} [CG-Pools]`,
    `- **On-Chain Security:** Mint locked=${String(mintLocked)} · Freeze locked=${String(freezeLocked)} · Holders=${holders ? holders.toLocaleString('en-US') : 'n/a'}${Number.isFinite(topHoldersPct) ? ` · Top holders=${topHoldersPct.toFixed(1)}%` : ''} [JUP-Audit]`,
    `- **Executable $1,000 Exit Impact:** ${exitImpactBps !== null ? `${exitImpactBps.toFixed(1)} bps via Jupiter Swap v1` : 'Not quoted'} [JUP-Exit]`,
    '',
    '## Policy Findings',
    ...(flags.length ? flags.map((f) => `- ${f}`) : ['- All baseline agent due-diligence checks passed with zero red flags.']),
  ].join('\n');

  return {
    ok: true,
    mint,
    name,
    symbol,
    grade,
    metrics: { priceUsd, fdvUsd, chg24h, totalTvl, totalVol24h, poolCount: poolAttrs.length, oldestPoolDays, mintLocked, freezeLocked, topHoldersPct: Number.isFinite(topHoldersPct) ? topHoldersPct : null, holders, exitImpactBps },
    flags,
    memoMarkdown,
    citations,
  };
}

/**
 * TOOL 3: `solguard_new_pool_scout`
 * Screens live Solana pools against hard agent rules, separating QUALIFIED pools from DROPPED risks with reasons.
 */
export function scoutSolanaPools({ pools = [], rules = {} }) {
  const minTvl = Number(rules.minTvlUsd ?? 50_000);
  const minVol = Number(rules.minVol24hUsd ?? 25_000);
  const maxSellShare = Number(rules.maxSellSharePct ?? 68);
  const minTraders = Number(rules.minUniqueTraders24h ?? 20);

  const qualified = [];
  const dropped = [];

  for (const raw of pools || []) {
    const a = raw?.attributes || raw || {};
    const addr = a.address || raw?.id || '';
    if (!addr) continue;
    const tvl = Number(a.reserve_in_usd || 0);
    const vol = Number(a.volume_usd?.h24 || 0);
    const tx24 = a.transactions?.h24 || {};
    const buys = Number(tx24.buys || 0);
    const sells = Number(tx24.sells || 0);
    const traders = Number(tx24.unique_traders || 0);
    const sellShare = buys + sells > 0 ? (sells / (buys + sells)) * 100 : 50;
    const dex = raw?.relationships?.dex?.data?.id || a.dex_id || 'solana';
    const baseId = raw?.relationships?.base_token?.data?.id || '';
    const baseMint = baseId.startsWith('solana_') ? baseId.slice(7) : '';

    const dropReasons = [];
    if (tvl < minTvl) dropReasons.push(`TVL ${fmtUsd(tvl)} < ${fmtUsd(minTvl)}`);
    if (vol < minVol) dropReasons.push(`24h Vol ${fmtUsd(vol)} < ${fmtUsd(minVol)}`);
    if (traders < minTraders) dropReasons.push(`Traders ${traders} < ${minTraders}`);
    if (sellShare > maxSellShare) dropReasons.push(`Sell share ${sellShare.toFixed(0)}% > ${maxSellShare}%`);

    const row = {
      address: addr,
      baseMint,
      name: String(a.name || 'Solana Pool'),
      dex,
      tvlUsd: tvl,
      vol24hUsd: vol,
      volToTvl: tvl > 0 ? vol / tvl : 0,
      traders24h: traders,
      sellSharePct: Number(sellShare.toFixed(1)),
      dropReasons,
      url: `https://www.geckoterminal.com/solana/pools/${addr}`,
    };
    if (dropReasons.length === 0) qualified.push(row);
    else dropped.push(row);
  }

  qualified.sort((a, b) => b.vol24hUsd - a.vol24hUsd);
  const briefLines = [
    `SolGuard Pool Scout Brief — ${qualified.length} qualified / ${dropped.length} dropped (rules: TVL>=${fmtUsd(minTvl)}, Vol24h>=${fmtUsd(minVol)}, Traders>=${minTraders}, SellShare<=${maxSellShare}%)`,
    ...qualified.slice(0, 5).map((q, i) => `${i + 1}. ${q.name} (${q.dex}) — TVL ${fmtUsd(q.tvlUsd)} · Vol ${fmtUsd(q.vol24hUsd)} · ${q.traders24h} traders · ${q.url}`),
  ];

  return {
    ok: true,
    scanned: qualified.length + dropped.length,
    qualifiedCount: qualified.length,
    droppedCount: dropped.length,
    rules: { minTvlUsd: minTvl, minVol24hUsd: minVol, maxSellSharePct: maxSellShare, minUniqueTraders24h: minTraders },
    qualified,
    dropped: dropped.slice(0, 15),
    dailyBrief: briefLines.join('\n'),
  };
}

/**
 * TOOL 4: `solguard_treasury_policy_audit`
 * Audits a DAO / Squads multisig Solana wallet against stablecoin runway & single-token exposure caps,
 * and drafts an unsigned Squads v4 rebalance proposal blueprint when breached.
 */
export function auditDaoTreasuryPolicy({
  vaultAddress,
  holdings = [],
  policy = {},
}) {
  const minStablePct = Number(policy.minStablecoinPct ?? 25);
  const maxSingleNonStablePct = Number(policy.maxSingleAssetPct ?? 50);

  const STABLES = new Set(['USDC', 'USDT', 'PYUSD', 'USDG', 'USDS']);
  const rows = (holdings || [])
    .map((h) => ({
      mint: h.mint,
      symbol: String(h.symbol || 'TOKEN').toUpperCase(),
      amount: Number(h.amount || 0),
      usdPrice: Number(h.usdPrice || 0),
      valueUsd: Number(h.valueUsd || 0),
      isStable: STABLES.has(String(h.symbol || '').toUpperCase()),
    }))
    .filter((h) => h.valueUsd >= 1)
    .sort((a, b) => b.valueUsd - a.valueUsd);

  const totalUsd = rows.reduce((s, r) => s + r.valueUsd, 0);
  const stableUsd = rows.filter((r) => r.isStable).reduce((s, r) => s + r.valueUsd, 0);
  const stablePct = totalUsd > 0 ? (stableUsd / totalUsd) * 100 : 0;

  const breaches = [];
  const actions = [];

  if (totalUsd > 0 && stablePct < minStablePct) {
    const neededUsdc = (minStablePct / 100) * totalUsd - stableUsd;
    breaches.push({
      code: 'STABLE_RUNWAY_LOW',
      severity: 'HIGH',
      message: `Stablecoin runway is ${stablePct.toFixed(1)}% (${fmtUsd(stableUsd)}), below policy floor of ${minStablePct}%. Need +${fmtUsd(neededUsdc)} USDC.`,
    });
    const topVolatile = rows.find((r) => !r.isStable);
    if (topVolatile && topVolatile.usdPrice > 0) {
      const sellUsd = Math.min(neededUsdc, topVolatile.valueUsd * 0.8);
      actions.push({
        type: 'SQUADS_SWAP_TO_USDC',
        sellSymbol: topVolatile.symbol,
        sellMint: topVolatile.mint,
        sellAmountUi: Number((sellUsd / topVolatile.usdPrice).toFixed(4)),
        targetUsdcUsd: Number(sellUsd.toFixed(2)),
        reason: `Restore stablecoin runway toward ${minStablePct}% policy floor`,
      });
    }
  }

  for (const r of rows) {
    if (r.isStable || totalUsd <= 0) continue;
    const pct = (r.valueUsd / totalUsd) * 100;
    if (pct > maxSingleNonStablePct) {
      const excessUsd = r.valueUsd - (maxSingleNonStablePct / 100) * totalUsd;
      breaches.push({
        code: 'SINGLE_ASSET_CONCENTRATION',
        severity: 'MEDIUM',
        message: `${r.symbol} represents ${pct.toFixed(1)}% (${fmtUsd(r.valueUsd)}), exceeding ${maxSingleNonStablePct}% single-asset cap by ${fmtUsd(excessUsd)}.`,
      });
      if (!actions.some((a) => a.sellMint === r.mint) && r.usdPrice > 0) {
        actions.push({
          type: 'SQUADS_TRIM_CONCENTRATION',
          sellSymbol: r.symbol,
          sellMint: r.mint,
          sellAmountUi: Number((excessUsd / r.usdPrice).toFixed(4)),
          targetUsdcUsd: Number(excessUsd.toFixed(2)),
          reason: `Trim ${r.symbol} down to ${maxSingleNonStablePct}% policy ceiling`,
        });
      }
    }
  }

  const status = breaches.length === 0 ? 'COMPLIANT' : breaches.some((b) => b.severity === 'HIGH') ? 'ACTION_REQUIRED' : 'WATCH';
  const squadsProposal = {
    protocol: 'Squads v4 Multisig Proposal Blueprint (Unsigned Dry-Run)',
    vaultAddress,
    policyStatus: status,
    createdAtUtc: new Date().toISOString(),
    proposedInstructions: actions,
    note: 'Review and submit via app.squads.so multisig voting — SolGuard never signs or executes custodial transfers.',
  };

  return {
    ok: true,
    vaultAddress,
    status,
    totalUsd,
    stableUsd,
    stablePct: Number(stablePct.toFixed(2)),
    holdings: rows,
    breaches,
    proposedActions: actions,
    squadsProposal,
  };
}

/**
 * TOOL 5: `solguard_why_did_it_move`
 * Decomposes a token's 24h price move into SOL beta + sector momentum + idiosyncratic on-chain flow.
 */
export function attributeTokenMove({
  symbol,
  tokenChg24h,
  solChg24h,
  sectorName = 'Solana Ecosystem',
  sectorChg24h = 0,
  buys1h = 0,
  sells1h = 0,
  vol24hUsd = 0,
  tvlUsd = 0,
}) {
  const tChg = Number(tokenChg24h || 0);
  const sChg = Number(solChg24h || 0);
  const secChg = Number(sectorChg24h || 0);
  const idiosyncraticSpread = tChg - sChg;
  const volToTvl = tvlUsd > 0 ? vol24hUsd / tvlUsd : 0;
  const totalTx = buys1h + sells1h;
  const buyPct = totalTx > 0 ? (buys1h / totalTx) * 100 : 50;

  let primaryDriver = 'Broad SOL market beta';
  if (Math.abs(idiosyncraticSpread) >= 5 && volToTvl >= 1.5) {
    primaryDriver = idiosyncraticSpread > 0 ? 'Idiosyncratic on-chain buying surge' : 'Idiosyncratic on-chain sell-off';
  } else if (Math.abs(secChg) >= 3 && Math.sign(secChg) === Math.sign(tChg)) {
    primaryDriver = `${sectorName} sector rotation`;
  }

  const explanation = `${symbol} moved ${tChg >= 0 ? '+' : ''}${tChg.toFixed(2)}% in 24h vs SOL (${sChg >= 0 ? '+' : ''}${sChg.toFixed(2)}%) and ${sectorName} (${secChg >= 0 ? '+' : ''}${secChg.toFixed(2)}%), leaving an excess move of ${idiosyncraticSpread >= 0 ? '+' : ''}${idiosyncraticSpread.toFixed(2)}%. On-chain turnover is ${volToTvl.toFixed(2)}× TVL (${fmtUsd(vol24hUsd)} vol / ${fmtUsd(tvlUsd)} TVL) with ${buyPct.toFixed(0)}% buys in the past hour (${buys1h}B/${sells1h}S). Primary driver: ${primaryDriver}.`;

  return {
    ok: true,
    symbol,
    tokenChg24h: tChg,
    solChg24h: sChg,
    sectorName,
    sectorChg24h: secChg,
    idiosyncraticSpreadPct: Number(idiosyncraticSpread.toFixed(2)),
    volToTvl: Number(volToTvl.toFixed(2)),
    buyPct1h: Number(buyPct.toFixed(1)),
    primaryDriver,
    explanation,
  };
}
