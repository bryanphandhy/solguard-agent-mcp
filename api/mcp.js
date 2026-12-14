/**
 * SolGuard Agent MCP v2.0 — Public Remote Streamable HTTP JSON-RPC 2.0 MCP Server!
 *
 * Mount directly with ZERO git clone & ZERO npm install in Claude Desktop, Cursor, or Antigravity:
 *   POST https://solguard-agent-mcp.vercel.app/api/mcp   (JSON-RPC 2.0: initialize, tools/list, tools/call)
 *   GET  https://solguard-agent-mcp.vercel.app/api/mcp   (Server metadata & quick-connect manifest)
 */
import { MCP_TOOLS, dispatchTool } from '../mcp-server.mjs';

export function buildMcpManifest(origin) {
  return {
    name: 'solguard-agent-mcp',
    version: '2.0.0',
    transport: 'streamable-http+stdio',
    endpoint: `${origin}/api/mcp`,
    protocolVersion: '2024-11-05',
    toolsCount: MCP_TOOLS.length,
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    quickConfig: {
      mcpServers: {
        'solguard-agent-mcp': {
          url: `${origin}/api/mcp`,
        },
      },
    },
  };
}

export async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') {
    return { status: 400, payload: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } } };
  }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'solguard-agent-mcp', version: '2.0.0' },
        },
      },
    };
  }
  if (method === 'notifications/initialized') {
    return { status: 202, payload: null };
  }
  if (method === 'ping') {
    return { status: 200, payload: { jsonrpc: '2.0', id: id ?? null, result: {} } };
  }
  if (method === 'tools/list') {
    return { status: 200, payload: { jsonrpc: '2.0', id: id ?? null, result: { tools: MCP_TOOLS } } };
  }
  if (method === 'tools/call') {
    const { name, arguments: toolArgs } = params || {};
    try {
      const out = await dispatchTool(name, toolArgs || {});
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id: id ?? null,
          result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] },
        },
      };
    } catch (err) {
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(err?.message || err) }) }],
          },
        },
      };
    }
  }
  return {
    status: 200,
    payload: { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } },
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'solguard-agent-mcp.vercel.app';
  const origin = `${proto}://${host}`;

  if (req.method === 'GET') {
    return res.status(200).json(buildMcpManifest(origin));
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  }

  if (Array.isArray(body)) {
    const out = [];
    for (const item of body) {
      const r = await handleJsonRpcMessage(item);
      if (r.payload !== null) out.push(r.payload);
    }
    return res.status(200).json(out);
  }

  const r = await handleJsonRpcMessage(body);
  if (r.payload === null) return res.status(r.status).end();
  return res.status(r.status).json(r.payload);
}
