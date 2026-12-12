import { checkAndRecordRateLimit } from './rateLimit.js';

export const ORS_DIRECTIONS_URL =
  'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';

// Input limits. The proxy serves Vijayawada and Nellore operating areas, so a leaked
// URL cannot be used as a free worldwide routing or LLM endpoint.
export const OPERATING_BBOX = {
  minLng: 80.45,
  maxLng: 80.85,
  minLat: 16.35,
  maxLat: 16.7,
} as const;
export const NELLORE_BBOX = {
  minLng: 79.75,
  maxLng: 80.25,
  minLat: 14.15,
  maxLat: 14.7,
} as const;
export const OPERATING_BBOXES = [OPERATING_BBOX, NELLORE_BBOX] as const;
export const MAX_ROUTE_COORDINATES = 5;
export const MAX_POLYGON_VERTICES = 200;
export const MAX_AVOID_POLYGONS = 10;
export const MAX_PROMPT_CHARS = 500;
export const MAX_CONTEXT_CHARS = 4000;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_MEDIA_BODY_BYTES = 1_500_000;

export {
  buildGeminiPrompt,
  GEMINI_TASKS,
  handleGeminiProxy,
  validateGeminiBody,
  type GeminiTask,
  type GeminiValidation,
} from './geminiProxy.js';

export interface ProxyResponse {
  status: number;
  body: unknown;
}

type Position = [number, number];

type HeaderMap = Record<string, string | string[] | undefined>;

function firstHeader(headers: HeaderMap, name: string): string | null {
  const raw = headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const first = value.split(',')[0].trim();
  return first.length > 0 ? first : null;
}

// Prefer headers set by the hosting platform (Vercel overwrites these) over the
// client-controllable X-Forwarded-For chain.
export function extractClientIp(headers: HeaderMap): string {
  return (
    firstHeader(headers, 'x-vercel-forwarded-for') ??
    firstHeader(headers, 'x-real-ip') ??
    firstHeader(headers, 'x-forwarded-for') ??
    '127.0.0.1'
  );
}

// Parses a request body that may arrive as a string or an already-parsed object.
// Never throws: malformed or oversized input becomes a 400 instead of a 500.
export function parseJsonBody(
  raw: unknown,
  maxBytes = MAX_BODY_BYTES
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} };
  if (typeof raw === 'string') {
    if (raw.length > maxBytes) return { ok: false, error: 'Request body too large' };
    try {
      const parsed: unknown = JSON.parse(raw);
      return isPlainObject(parsed)
        ? { ok: true, value: parsed }
        : { ok: false, error: 'Request body must be a JSON object' };
    } catch {
      return { ok: false, error: 'Request body is not valid JSON' };
    }
  }
  if (isPlainObject(raw)) {
    if (JSON.stringify(raw).length > maxBytes) {
      return { ok: false, error: 'Request body too large' };
    }
    return { ok: true, value: raw };
  }
  return { ok: false, error: 'Request body must be a JSON object' };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type OperatingBox = (typeof OPERATING_BBOXES)[number];

function isPositionInBox(value: unknown, box: OperatingBox): value is Position {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lng, lat] = value;
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= box.minLng &&
    lng <= box.maxLng &&
    lat >= box.minLat &&
    lat <= box.maxLat
  );
}

function isValidRing(ring: unknown, box: OperatingBox): boolean {
  return (
    Array.isArray(ring) &&
    ring.length >= 4 &&
    ring.length <= MAX_POLYGON_VERTICES &&
    ring.every((pt) => isPositionInBox(pt, box))
  );
}

function isValidPolygonRings(rings: unknown, box: OperatingBox): boolean {
  return (
    Array.isArray(rings) &&
    rings.length >= 1 &&
    rings.length <= 5 &&
    rings.every((r) => isValidRing(r, box))
  );
}

export type OrsValidation =
  | {
      ok: true;
      coordinates: Position[];
      avoidPolygons: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
    }
  | { ok: false; error: string };

export function validateOrsBody(body: Record<string, unknown>): OrsValidation {
  const coords = body.coordinates;
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_ROUTE_COORDINATES) {
    return { ok: false, error: `Provide 2 to ${MAX_ROUTE_COORDINATES} coordinates` };
  }
  const matchedBox = OPERATING_BBOXES.find((box) => coords.every((c) => isPositionInBox(c, box)));
  if (!matchedBox) {
    return {
      ok: false,
      error: 'Coordinates must be [lng, lat] inside the Vijayawada or Nellore operating area',
    };
  }

  const avoid = body.avoidPolygons;
  if (avoid === undefined || avoid === null) {
    return { ok: true, coordinates: coords as Position[], avoidPolygons: null };
  }
  if (!isPlainObject(avoid)) return { ok: false, error: 'avoidPolygons must be a GeoJSON object' };

  if (avoid.type === 'Polygon' && isValidPolygonRings(avoid.coordinates, matchedBox)) {
    return {
      ok: true,
      coordinates: coords as Position[],
      avoidPolygons: avoid as unknown as GeoJSON.Polygon,
    };
  }
  if (
    avoid.type === 'MultiPolygon' &&
    Array.isArray(avoid.coordinates) &&
    avoid.coordinates.length >= 1 &&
    avoid.coordinates.length <= MAX_AVOID_POLYGONS &&
    avoid.coordinates.every((p) => isValidPolygonRings(p, matchedBox))
  ) {
    return {
      ok: true,
      coordinates: coords as Position[],
      avoidPolygons: avoid as unknown as GeoJSON.MultiPolygon,
    };
  }
  return {
    ok: false,
    error: 'avoidPolygons must be a small Polygon or MultiPolygon inside the operating area',
  };
}

export function getEnvVar(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

export function cleanKey(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '');
}

export const RATE_LIMITED_BODY = {
  error: 'Online limit reached, using cached data',
  rateLimited: true,
};

export async function handleOrsProxy(params: {
  ip: string;
  body: unknown;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProxyResponse> {
  const parsed = parseJsonBody(params.body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const input = validateOrsBody(parsed.value);
  if (!input.ok) return { status: 400, body: { error: input.error } };

  const limit = checkAndRecordRateLimit('ors', params.ip);
  if (!limit.allowed) {
    return {
      status: 429,
      body: { ...RATE_LIMITED_BODY, error: limit.message ?? RATE_LIMITED_BODY.error },
    };
  }

  const key = cleanKey(params.apiKey ?? getEnvVar('ORS_API_KEY'));
  if (!key) return { status: 503, body: { error: 'Routing service is not configured' } };

  const orsBody: Record<string, unknown> = { coordinates: input.coordinates };
  if (input.avoidPolygons) orsBody.options = { avoid_polygons: input.avoidPolygons };

  const doFetch = params.fetchImpl ?? fetch;
  try {
    const res = await doFetch(ORS_DIRECTIONS_URL, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(orsBody),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      // Upstream error text is not echoed to the client (it can contain account details).
      return res.status === 429
        ? { status: 429, body: RATE_LIMITED_BODY }
        : { status: 502, body: { error: 'Routing service error' } };
    }

    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: Position[] };
        properties?: { summary?: { duration?: number; distance?: number } };
      }>;
    };

    const routes = (data.features ?? [])
      .flatMap((f) => {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) return [];
        return [
          {
            durationSec: Math.max(30, Math.round(f.properties?.summary?.duration ?? 180)),
            distanceMeters: Math.max(50, Math.round(f.properties?.summary?.distance ?? 500)),
            geometry: coords,
          },
        ];
      })
      .slice(0, 3);

    return { status: 200, body: { routes } };
  } catch {
    return { status: 502, body: { error: 'Routing service unreachable' } };
  }
}
