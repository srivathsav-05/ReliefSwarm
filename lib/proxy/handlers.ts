import { checkAndRecordRateLimit } from './rateLimit.ts';

export const ORS_DIRECTIONS_URL =
  'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';

export interface ProxyResponse {
  status: number;
  body: unknown;
}

export function extractClientIp(headers: Record<string, string | string[] | undefined>): string {
  const fwd = headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd.length > 0) {
    return fwd[0].split(',')[0].trim();
  }
  const realIp = headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.length > 0) {
    return realIp.trim();
  }
  return '127.0.0.1';
}

function getEnvVar(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

function cleanKey(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '');
}

export async function handleOrsProxy(params: {
  ip: string;
  body: {
    coordinates?: Array<[number, number]>;
    avoidPolygons?: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  };
  apiKey?: string;
}): Promise<ProxyResponse> {
  const limit = checkAndRecordRateLimit('ors', params.ip);
  if (!limit.allowed) {
    return {
      status: 429,
      body: { error: limit.message ?? 'Online limit reached, using cached data', rateLimited: true },
    };
  }

  const key = cleanKey(params.apiKey ?? getEnvVar('ORS_API_KEY'));
  if (!key) {
    return { status: 503, body: { error: 'ORS_API_KEY not configured on server' } };
  }

  const coords = params.body?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return { status: 400, body: { error: 'At least two coordinates are required' } };
  }

  const orsBody: Record<string, unknown> = { coordinates: coords };
  if (params.body.avoidPolygons) {
    orsBody.options = { avoid_polygons: params.body.avoidPolygons };
  }

  try {
    const res = await fetch(ORS_DIRECTIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(orsBody),
    });

    if (!res.ok) {
      const text = await res.text();
      return {
        status: res.status === 429 ? 429 : 502,
        body: { error: `ORS error ${res.status}`, detail: text.slice(0, 240) },
      };
    }

    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: Array<[number, number]> };
        properties?: { summary?: { duration?: number; distance?: number } };
      }>;
    };

    const routes = (data.features ?? [])
      .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
      .map((f) => ({
        durationSec: Math.max(30, Math.round(f.properties?.summary?.duration ?? 180)),
        distanceMeters: Math.max(50, Math.round(f.properties?.summary?.distance ?? 500)),
        geometry: f.geometry!.coordinates!,
      }));

    return { status: 200, body: { routes } };
  } catch (err) {
    return {
      status: 502,
      body: { error: err instanceof Error ? err.message : 'ORS proxy network failure' },
    };
  }
}

export async function handleGeminiProxy(params: {
  ip: string;
  body: {
    task?: 'parse_order' | 'decision_why' | 'advisory';
    prompt?: string;
    context?: Record<string, unknown>;
  };
  apiKey?: string;
}): Promise<ProxyResponse> {
  const limit = checkAndRecordRateLimit('gemini', params.ip);
  if (!limit.allowed) {
    return {
      status: 429,
      body: { error: limit.message ?? 'Online limit reached, using cached data', rateLimited: true },
    };
  }

  const key = cleanKey(params.apiKey ?? getEnvVar('GEMINI_API_KEY'));
  if (!key) {
    return { status: 503, body: { error: 'GEMINI_API_KEY not configured on server' } };
  }

  const task = params.body?.task ?? 'parse_order';
  const promptText = String(params.body?.prompt ?? '').trim();
  if (!promptText) {
    return { status: 400, body: { error: 'Prompt is required' } };
  }

  const systemInstruction =
    task === 'parse_order'
      ? 'Extract ONLY { "site": string, "item": "Water"|"Medkits"|"Food"|"Blankets", "people": integer, "urgent": boolean }. Never output quantity or invent numbers. Return strict JSON only.'
      : task === 'decision_why'
        ? 'Write one concise plain-English sentence explaining the dispatch using ONLY the numbers in Context JSON and the words "ETA" and "priority". Never use the word "cost" in prose. No em dashes.'
        : 'Write a 1-2 sentence operational advisory for the Human Commander popup using only the supplied metrics. No em dashes.';

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `${systemInstruction}\n\nInput:\n${promptText}${
                    params.body.context ? `\n\nContext JSON:\n${JSON.stringify(params.body.context)}` : ''
                  }`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
        }),
      });

      if (res.status === 429) {
        return {
          status: 429,
          body: { error: 'Gemini API rate limit reached, using cached data', rateLimited: true },
        };
      }
      if (!res.ok) continue;

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) {
        return { status: 200, body: { text: text.replace(/\u2014/g, '-'), model } };
      }
    } catch {
      continue;
    }
  }

  return { status: 502, body: { error: 'Gemini upstream request failed' } };
}
