# SolGuard Agent MCP — Grounded Solana AI Agent Guardrails & Intelligence Runtime

**Live Production Console (Vercel + Public Remote HTTP MCP):** https://solguard-agent-mcp.vercel.app/  
**Instant Remote MCP Endpoint (Zero Install — Claude/Cursor/Antigravity):** `https://solguard-agent-mcp.vercel.app/api/mcp` (`GET` manifest · `POST` JSON-RPC 2.0)  
**GitHub Pages Mirror:** https://bryanphandhy.github.io/solguard-agent-mcp/  
**Demo Video (HD 720p, 2m 14s narrated — on X + instant player):** https://x.com/BryanPhanMF/status/2132390588926607673 ([Interactive Player](https://solguard-agent-mcp.vercel.app/demo.html) · [Release v1.0.0 MP4](https://github.com/bryanphandhy/solguard-agent-mcp/releases/tag/v1.0.0))  
**Track:** CoinGecko *Long Tail* Hackathon — **AI Agents**  
**License:** MIT · **Runtime Dependencies:** `0` (`Node >= 20`, Public Remote HTTP MCP + Stdio JSON-RPC 2.0 MCP Server + CLI + Web Console) · **Tests:** `21 / 21` passing (including live Remote HTTP + Stdio MCP JSON-RPC subprocess tests)

> *"Autonomous agents that verify before they act."*  
> **SolGuard Agent MCP** is a **real, zero-dependency Model Context Protocol (MCP) Server (`mcp-server.mjs`)**, **Autonomous CLI (`cli.mjs`)**, and **Live Interactive Web Agent Console** powered by **CoinGecko API & Jupiter**. Every single decision (`ALLOW` / `WARN` / `BLOCK`, `PASS` / `CAUTION` / `REJECT`, `COMPLIANT` / `ACTION_REQUIRED`) carries **exact basis-point calculations and clickable source citations** — zero hallucinated numbers, zero custodial keys.

---

## Live Screenshots

| Agent Trade Price-Gap Guardrail (MCP JSON-RPC) | Citation-Grounded Token Due-Diligence Memo | Squads DAO Treasury Policy & Pool Scout |
| :---: | :---: | :---: |
| ![Trade Price Guard](./docs/01_trade_guard.png) | ![Cited Token DD](./docs/02_token_dd.png) | ![Squads Treasury Policy](./docs/03_treasury_policy.png) |

---

## Five Grounded MCP Tools (`mcp-server.mjs` · `cli.mjs` · Live Web Console)

| MCP Tool Name | CLI Command | Grounded Autonomous Capability |
| :--- | :--- | :--- |
| **`solguard_trade_price_check`** | `node cli.mjs guard SOL USDC 25` | Compares live **Jupiter Swap v1** quotes against independent **CoinGecko spot prices** + Solana pool depth; returns hard **`ALLOW` / `WARN` / `BLOCK`** decision with gap in **bps** to protect trading agents from thin pools or stale quotes |
| **`solguard_token_due_diligence`** | `node cli.mjs dd BONK` | Gathers **CoinGecko Onchain** pools/liquidity/age + **Jupiter Tokens v2** Mint/Freeze Authority & top-holder concentration + live **$1,000 Jupiter exit impact**, writing a Markdown memo where every figure links to its source (`[CG-Pools]`, `[JUP-Audit]`, `[Solscan]`) |
| **`solguard_new_pool_scout`** | `node cli.mjs scout 50000` | Screens live Solana `new_pools` & `trending_pools` against configurable agent risk rules (`minTvlUsd`, `minVol24hUsd`, `maxSellSharePct`, `minUniqueTraders24h`), dropping rugs with explicit rejection reasons and outputting a Daily Agent Brief |
| **`solguard_treasury_policy_audit`** | `node cli.mjs treasury <vault>` | Audits any Solana DAO / Squads multisig wallet against stablecoin runway & single-asset caps, generating an **unsigned Squads v4 rebalance proposal blueprint** (never auto-signs custodial transfers!) |
| **`solguard_why_did_it_move`** | `node cli.mjs why JUP` | Decomposes a token's 24h move across **SOL beta**, **CoinGecko sector/category rotation**, and **on-chain volume/buy-sell imbalance** |

---

## How CoinGecko API Is Used

Shared identically across the Node.js MCP Server, CLI, and Browser Console with strict per-host paced queues, SWR caching, in-flight deduplication, and optional `COINGECKO_API_KEY` support (`env` in MCP/CLI, `sessionStorage` in browser — zero committed secrets):

- `GET /api/v3/simple/price` — Independent reference USD spot prices & 24h changes used to verify Jupiter swap quotes (`solguard_trade_price_check`) and SOL beta (`solguard_why_did_it_move`).
- `GET /networks/solana/tokens/{mint}/info` & `/pools` — Live Solana DEX pool liquidity, 24h volume, pool age, and 1h/24h buy-sell counts for due-diligence memos and liquidity-floor guardrails.
- `GET /networks/solana/new_pools` & `/trending_pools` — Live pool discovery feed for the autonomous New-Pool Scout.
- `GET /api/v3/coins/categories` — Live sector market-cap momentum for "Why Did It Move?" attribution.

---

## How Solana Is Used

- **Jupiter Swap v1 (`/swap/v1/quote`):** Live Solana multi-hop routing quotes for agent trade-gap verification and $1,000 executable exit-impact audits.
- **Jupiter Tokens v2 (`/tokens/v2/search`):** On-chain SPL Mint Authority, Freeze Authority, holder count, and top-holder concentration verification.
- **Jupiter Ultra Balances (`/ultra/v1/balances/{vault}`) & Price v3:** Live Solana multisig vault holdings inspection for DAO treasury runway policy enforcement.
- **Squads v4 Multisig Proposal Blueprints:** Deterministic unsigned rebalance proposal JSON ready for DAO governance voting (zero custody).

---

## Quick Start (MCP Server, CLI & Web Console — Zero Dependencies)

```bash
git clone https://github.com/bryanphandhy/solguard-agent-mcp.git
cd solguard-agent-mcp
cp .env.example .env          # optional — works free with NO API keys!
npm run check                 # syntax check + 20 tests (incl. live MCP JSON-RPC test)
node cli.mjs guard SOL USDC 25
npm run dev                   # Web Console at http://127.0.0.1:4176/
```

### Mount in Claude Desktop, Cursor, or Google Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "solguard-agent-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/solguard-agent-mcp/mcp-server.mjs"],
      "env": {
        "COINGECKO_API_KEY": ""
      }
    }
  }
}
```

---

## Attribution

Reference spot prices, category momentum, and Solana on-chain pool feeds are **Powered by [CoinGecko API](https://www.coingecko.com/en/api)**, paired with live Solana execution routing and SPL security audits via Jupiter.
