// Thin Vercel serverless handler wrapper for Phase 1 smoke test.
// Kept framework-light so it can be moved to Netlify Functions if needed.

export interface ApiRequest {
  method?: string;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

export default function handler(req: ApiRequest, res: ApiResponse) {
  res.status(200).json({
    ok: true,
    service: 'reliefswarm-api',
    phase: 1,
    method: req.method ?? 'GET',
    timestamp: new Date().toISOString(),
  });
}
