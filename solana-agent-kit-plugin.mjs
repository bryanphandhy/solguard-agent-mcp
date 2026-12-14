/**
 * SolGuard Agent MCP — Official Solana Agent Kit Plugin (`solana-agent-kit-plugin.mjs`).
 * Drop-in plugin for `solana-agent-kit` v2 (`agent.use(SolGuardPlugin)`) exposing all 5
 * citation-grounded CoinGecko + Jupiter + Squads v4 guardrail tools with zero extra dependencies.
 */
import { MCP_TOOLS, dispatchTool } from './mcp-server.mjs';

function makeAction(tool) {
  return {
    name: tool.name.toUpperCase(),
    similes: [tool.name, tool.name.replace(/^solguard_/, '').replace(/_/g, ' ')],
    description: tool.description,
    schema: tool.inputSchema,
    handler: async (_agent, input = {}) => dispatchTool(tool.name, input),
  };
}

export const SolGuardPlugin = {
  name: 'solguard-coingecko-guardrails',
  version: '2.1.0',
  methods: {
    solguardTradePriceCheck: (args) => dispatchTool('solguard_trade_price_check', args),
    solguardTokenDueDiligence: (args) => dispatchTool('solguard_token_due_diligence', args),
    solguardNewPoolScout: (args) => dispatchTool('solguard_new_pool_scout', args),
    solguardTreasuryPolicyAudit: (args) => dispatchTool('solguard_treasury_policy_audit', args),
    solguardWhyDidItMove: (args) => dispatchTool('solguard_why_did_it_move', args),
  },
  actions: MCP_TOOLS.map(makeAction),
  initialize() {
    // Stateless read-only plugin — zero custodial private keys accessed.
  },
};

export default SolGuardPlugin;
