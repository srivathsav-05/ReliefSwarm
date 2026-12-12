// Thin adapter shared by the Vercel functions in /api. Keeping it framework-light
// means the same handlers can move to Netlify Functions or the Vite dev proxy.
import { extractClientIp, type ProxyResponse } from './handlers.js';

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

export function createPostHandler(
  run: (args: { ip: string; body: unknown }) => Promise<ProxyResponse>
) {
  return async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
    res.setHeader?.('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader?.('Allow', 'POST');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const contentType = String(req.headers['content-type'] ?? '');
    if (!contentType.toLowerCase().includes('application/json')) {
      res.status(415).json({ error: 'Content-Type must be application/json' });
      return;
    }
    const result = await run({ ip: extractClientIp(req.headers), body: req.body });
    res.status(result.status).json(result.body);
  };
}

/** True only for a clean 200: a partial feed (any upstream errors) must not be edge-cached. */
export function isCacheableResult(result: { status: number; body: unknown }): boolean {
  if (result.status !== 200) return false;
  const errors = (result.body as { errors?: unknown } | null)?.errors;
  return !(Array.isArray(errors) && errors.length > 0);
}
export function createGetOrPostHandler(
  run: (args: { ip: string; body: unknown }) => Promise<ProxyResponse>,
  cacheControl = 'public, s-maxage=300, stale-while-revalidate=60'
) {
  return async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader?.('Allow', 'GET, POST');
      res.setHeader?.('Cache-Control', 'no-store');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (req.method === 'POST' && req.body !== undefined && req.body !== '') {
      const contentType = String(req.headers['content-type'] ?? '');
      if (!contentType.toLowerCase().includes('application/json')) {
        res.setHeader?.('Cache-Control', 'no-store');
        res.status(415).json({ error: 'Content-Type must be application/json' });
        return;
      }
    }
    const result = await run({
      ip: extractClientIp(req.headers),
      body: req.method === 'GET' ? {} : req.body,
    });
    res.setHeader?.('Cache-Control', isCacheableResult(result) ? cacheControl : 'no-store');
    res.status(result.status).json(result.body);
  };
}
