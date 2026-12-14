/**
 * Edge-cached CORS-safe CoinGecko, GeckoTerminal & Jupiter public read-only proxy for SolGuard Agent MCP.
 */
const ALLOWED_UPSTREAMS = {
  cg: 'https://api.coingecko.com/api/v3',
  gt: 'https://api.geckoterminal.com/api/v2',
  jup: 'https://lite-api.jup.ag',
};
const ALLOWED_PATH_RE = /^\/[a-zA-Z0-9/_,-]+$/;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-cg-demo-api-key, x-cg-pro-api-key');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const hostKey = String(req.query.host || 'cg');
  const base = ALLOWED_UPSTREAMS[hostKey];
  const path = String(req.query.path || '');
  if (!base || !ALLOWED_PATH_RE.test(path) || path.includes('..')) {
    return res.status(400).json({ error: 'Invalid proxy target' });
  }

  const fwd = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'host' || k === 'path') continue;
    if (Array.isArray(v)) v.forEach((item) => fwd.append(k, String(item)));
    else if (v !== undefined) fwd.set(k, String(v));
  }
  const targetUrl = `${base}${path}${fwd.toString() ? `?${fwd.toString()}` : ''}`;

  const headers = { Accept: 'application/json', 'User-Agent': 'SolGuardAgentMCP/2.0' };
  const demoKey = req.headers['x-cg-demo-api-key'] || process.env.COINGECKO_DEMO_API_KEY || '';
  const proKey = req.headers['x-cg-pro-api-key'] || process.env.COINGECKO_PRO_API_KEY || '';
  let finalUrl = targetUrl;
  if (hostKey === 'cg' && proKey) {
    finalUrl = targetUrl.replace('https://api.coingecko.com', 'https://pro-api.coingecko.com');
    headers['x-cg-pro-api-key'] = String(proKey);
  } else if (hostKey === 'cg' && demoKey) {
    headers['x-cg-demo-api-key'] = String(demoKey);
  }

  try {
    const upstream = await fetch(finalUrl, { headers, signal: AbortSignal.timeout(12000) });
    const text = await upstream.text();
    if (upstream.ok) {
      res.setHeader('Cache-Control', 'public, s-maxage=25, stale-while-revalidate=60');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(upstream.status).send(text);
  } catch (err) {
    return res.status(502).json({ error: err?.message || 'Upstream fetch failed' });
  }
}
