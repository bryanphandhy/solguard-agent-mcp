#!/usr/bin/env node
/**
 * SolGuard Agent CLI — Run any of the 5 grounded Solana + CoinGecko agent tools from terminal or cron.
 * Usage:
 *   node cli.mjs guard SOL USDC 10
 *   node cli.mjs dd BONK
 *   node cli.mjs scout 50000
 *   node cli.mjs treasury GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ
 *   node cli.mjs why JUP
 */
import { dispatchTool } from './mcp-server.mjs';

const [, , cmd, ...rest] = process.argv;

async function main() {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log([
      'SolGuard Agent CLI (Grounded Solana + CoinGecko MCP Runtime)',
      'Commands:',
      '  node cli.mjs guard <IN_TOKEN> <OUT_TOKEN> <AMOUNT>    Check swap quote vs CoinGecko spot (ALLOW/WARN/BLOCK)',
      '  node cli.mjs dd <TOKEN_OR_MINT>                       Generate cited due-diligence memo',
      '  node cli.mjs scout [MIN_TVL_USD]                      Screen live Solana pools & drop risky rugs',
      '  node cli.mjs treasury <VAULT_ADDRESS>                 Audit DAO/Squads runway & draft rebalance proposal',
      '  node cli.mjs why <TOKEN_OR_MINT>                      Attribute 24h move (SOL beta vs sector vs flow)',
    ].join('\n'));
    return;
  }

  let res;
  if (cmd === 'guard') {
    res = await dispatchTool('solguard_trade_price_check', {
      input_token: rest[0] || 'SOL',
      output_token: rest[1] || 'USDC',
      input_amount: Number(rest[2] || 10),
    });
  } else if (cmd === 'dd') {
    res = await dispatchTool('solguard_token_due_diligence', { token: rest[0] || 'BONK' });
  } else if (cmd === 'scout') {
    res = await dispatchTool('solguard_new_pool_scout', { min_tvl_usd: Number(rest[0] || 50000) });
  } else if (cmd === 'treasury') {
    res = await dispatchTool('solguard_treasury_policy_audit', {
      vault_address: rest[0] || 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ',
    });
  } else if (cmd === 'why') {
    res = await dispatchTool('solguard_why_did_it_move', { token: rest[0] || 'BONK' });
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
  console.log(JSON.stringify(res, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
