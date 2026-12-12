import { extractClientIp, parseJsonBody, type ProxyResponse } from './handlers.js';
import { checkLiveHazardsRateLimit } from './rateLimit.js';

export interface LiveSamplePointInput {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface LiveRainPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  mmPerHour: number;
}

export interface LiveGdacsAlert {
  id: string;
  name: string;
  type: string;
  alertLevel: string;
  country: string;
  lat: number;
  lng: number;
  date: string;
  fromDate: string;
  toDate: string;
  status: 'Active' | 'Recent (ended)';
  url: string;
}

export interface LiveHazardsApiResponse {
  fetchedAt: string;
  rain: LiveRainPoint[] | null;
  dischargeM3s: number | null;
  gdacs: LiveGdacsAlert[] | null;
  errors: string[];
}

const DEFAULT_SAMPLE_POINTS: LiveSamplePointInput[] = [
  { id: 'ap_vizag', name: 'Visakhapatnam / North Coast', lat: 17.6868, lng: 83.2185 },
  { id: 'ap_vijayawada', name: 'Vijayawada / Central', lat: 16.5062, lng: 80.648 },
  { id: 'ap_nellore', name: 'Nellore / South Coast', lat: 14.4426, lng: 79.9865 },
  { id: 'ap_tirupati', name: 'Tirupati / Southeast', lat: 13.6288, lng: 79.4192 },
  { id: 'ap_kadapa', name: 'Kadapa / Southwest', lat: 14.4673, lng: 78.8242 },
  { id: 'ap_kurnool', name: 'Kurnool / Northwest', lat: 15.8281, lng: 78.0373 },
];

const FEED_TIMEOUT_MS = 8500;

function parsePoints(body: Record<string, unknown>): LiveSamplePointInput[] {
  if (!Array.isArray(body.points) || body.points.length === 0) return DEFAULT_SAMPLE_POINTS;
  const valid = body.points
    .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
    .slice(0, 12)
    .map((p, idx) => ({
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 40) : `pt_${idx}`,
      name:
        typeof p.name === 'string' && p.name.trim()
          ? p.name.trim().slice(0, 60)
          : `Point ${idx + 1}`,
      lat: typeof p.lat === 'number' && Number.isFinite(p.lat) ? p.lat : NaN,
      lng: typeof p.lng === 'number' && Number.isFinite(p.lng) ? p.lng : NaN,
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  return valid.length > 0 ? valid : DEFAULT_SAMPLE_POINTS;
}

async function parseRainResult(
  res: PromiseSettledResult<Response>,
  points: LiveSamplePointInput[],
  errors: string[]
): Promise<LiveRainPoint[] | null> {
  if (res.status !== 'fulfilled') {
    errors.push('Open-Meteo rainfall: unreachable');
    return null;
  }
  if (!res.value.ok) {
    errors.push(`Open-Meteo rainfall: HTTP ${res.value.status}`);
    return null;
  }
  try {
    const raw = (await res.value.json()) as unknown;
    const arr = Array.isArray(raw) ? raw : [raw];
    return points.map((pt, idx) => {
      const entry = arr[idx] as { current?: { precipitation?: number; rain?: number } } | undefined;
      const mm = Number((entry?.current?.rain ?? entry?.current?.precipitation ?? 0).toFixed(2));
      return { ...pt, mmPerHour: mm };
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    errors.push(isTimeout ? 'Open-Meteo rainfall: timeout' : 'Open-Meteo rainfall: invalid JSON');
    return null;
  }
}

async function parseDischargeResult(
  res: PromiseSettledResult<Response>,
  errors: string[]
): Promise<number | null> {
  if (res.status !== 'fulfilled') {
    errors.push('GloFAS discharge: unreachable');
    return null;
  }
  if (!res.value.ok) {
    errors.push(`GloFAS discharge: HTTP ${res.value.status}`);
    return null;
  }
  try {
    const flData = (await res.value.json()) as {
      daily?: { river_discharge?: Array<number | null> };
    };
    const vals = (flData.daily?.river_discharge ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    if (vals.length > 0) return Number(Math.max(...vals).toFixed(2));
    errors.push('GloFAS discharge: no daily readings');
    return null;
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    errors.push(isTimeout ? 'GloFAS discharge: timeout' : 'GloFAS discharge: invalid JSON');
    return null;
  }
}

interface RawGdacsFeature {
  properties?: {
    eventid?: number | string;
    eventtype?: string;
    name?: string;
    alertlevel?: string;
    country?: string;
    fromdate?: string;
    todate?: string;
    url?: { report?: string };
  };
  geometry?: { coordinates?: [number, number] };
}

function extractGdacsDates(props: RawGdacsFeature['properties'], windowStartMs: number) {
  const rawFrom = (props?.fromdate ?? props?.todate ?? '').slice(0, 10);
  const rawTo = (props?.todate ?? props?.fromdate ?? '').slice(0, 10);
  const toMs = rawTo ? Date.parse(`${rawTo}T00:00:00Z`) : NaN;
  if (!Number.isFinite(toMs) || toMs < windowStartMs) return null;
  return { rawFrom: rawFrom || rawTo, rawTo, toMs };
}

function resolveGdacsCoordsAndUrl(
  props: RawGdacsFeature['properties'],
  id: string,
  type: string,
  coords: [number, number] | undefined,
  centerLat: number,
  centerLng: number
) {
  const defaultUrl = `https://www.gdacs.org/report.aspx?eventtype=${encodeURIComponent(type)}&eventid=${encodeURIComponent(id)}`;
  return {
    lng: coords?.[0] ?? centerLng,
    lat: coords?.[1] ?? centerLat,
    url: props?.url?.report ?? defaultUrl,
  };
}

function resolveGdacsMeta(
  props: RawGdacsFeature['properties'],
  idx: number,
  coords: [number, number] | undefined,
  centerLat: number,
  centerLng: number
) {
  const id = String(props?.eventid ?? idx);
  const type = props?.eventtype ?? 'FL';
  const loc = resolveGdacsCoordsAndUrl(props, id, type, coords, centerLat, centerLng);
  return {
    id,
    type,
    name: props?.name ?? 'GDACS Flood/Cyclone Alert',
    alertLevel: props?.alertlevel ?? 'Orange',
    country: props?.country ?? 'Unknown',
    ...loc,
  };
}

function mapGdacsFeature(
  f: RawGdacsFeature,
  idx: number,
  windowStartMs: number,
  activeCutoffMs: number,
  centerLat: number,
  centerLng: number
): { toMs: number; alert: LiveGdacsAlert } | null {
  const dates = extractGdacsDates(f.properties, windowStartMs);
  if (!dates) return null;
  const meta = resolveGdacsMeta(f.properties, idx, f.geometry?.coordinates, centerLat, centerLng);
  return {
    toMs: dates.toMs,
    alert: {
      ...meta,
      date: dates.rawTo,
      fromDate: dates.rawFrom,
      toDate: dates.rawTo,
      status: dates.toMs >= activeCutoffMs ? 'Active' : 'Recent (ended)',
    },
  };
}

async function parseGdacsResult(
  res: PromiseSettledResult<Response>,
  windowStartMs: number,
  activeCutoffMs: number,
  centerLat: number,
  centerLng: number,
  errors: string[]
): Promise<LiveGdacsAlert[] | null> {
  if (res.status !== 'fulfilled') {
    errors.push('GDACS alerts: unreachable');
    return null;
  }
  if (!res.value.ok) {
    errors.push(`GDACS alerts: HTTP ${res.value.status}`);
    return null;
  }
  const bodyText = await res.value.text();
  if (res.value.status === 204 || bodyText.trim().length === 0) {
    return [];
  }
  try {
    const gdData = JSON.parse(bodyText) as { features?: RawGdacsFeature[] };
    return (gdData.features ?? [])
      .map((f, idx) => mapGdacsFeature(f, idx, windowStartMs, activeCutoffMs, centerLat, centerLng))
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) =>
        a.alert.status !== b.alert.status ? (a.alert.status === 'Active' ? -1 : 1) : b.toMs - a.toMs
      )
      .slice(0, 10)
      .map((item) => item.alert);
  } catch {
    const contentType = res.value.headers.get('content-type') || 'unknown';
    errors.push(`GDACS alerts: invalid JSON (${contentType})`);
    return null;
  }
}

export async function handleLiveHazardsProxy(params: {
  ip: string;
  body?: unknown;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<ProxyResponse> {
  const parsed = parseJsonBody(params.body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };

  const limit = checkLiveHazardsRateLimit(params.ip, params.nowMs);
  if (!limit.allowed) {
    return { status: 429, body: { error: limit.message, rateLimited: true } };
  }

  const points = parsePoints(parsed.value);
  const centerLat =
    typeof parsed.value.centerLat === 'number' && Number.isFinite(parsed.value.centerLat)
      ? parsed.value.centerLat
      : 16.5062;
  const centerLng =
    typeof parsed.value.centerLng === 'number' && Number.isFinite(parsed.value.centerLng)
      ? parsed.value.centerLng
      : 80.648;

  const doFetch = params.fetchImpl ?? fetch;
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const errors: string[] = [];

  const todayUtcMs = Date.UTC(
    new Date(nowMs).getUTCFullYear(),
    new Date(nowMs).getUTCMonth(),
    new Date(nowMs).getUTCDate()
  );
  const windowStartMs = todayUtcMs - 14 * 86_400_000;
  const activeCutoffMs = todayUtcMs - 2 * 86_400_000;
  const fromDateParam = new Date(windowStartMs).toISOString().slice(0, 10);
  const toDateParam = new Date(todayUtcMs).toISOString().slice(0, 10);

  const lats = points.map((p) => p.lat).join(',');
  const lngs = points.map((p) => p.lng).join(',');
  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=precipitation,rain&timezone=Asia/Kolkata`;
  const floodUrl = `https://flood-api.open-meteo.com/v1/flood?latitude=${centerLat}&longitude=${centerLng}&daily=river_discharge&forecast_days=2`;
  const gdacsUrl = `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=FL,TC&alertlevel=Orange;Red&fromdate=${fromDateParam}&todate=${toDateParam}`;

  const upstreamHeaders = {
    Accept: 'application/json',
    'User-Agent': 'ReliefSwarm/1.0 (+https://reliefswarm-nine.vercel.app)',
  };
  const [wxRes, flRes, gdRes] = await Promise.allSettled([
    doFetch(weatherUrl, { headers: upstreamHeaders, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
    doFetch(floodUrl, { headers: upstreamHeaders, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
    doFetch(gdacsUrl, { headers: upstreamHeaders, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
  ]);

  const [rain, dischargeM3s, gdacs] = await Promise.all([
    parseRainResult(wxRes, points, errors),
    parseDischargeResult(flRes, errors),
    parseGdacsResult(gdRes, windowStartMs, activeCutoffMs, centerLat, centerLng, errors),
  ]);

  return { status: 200, body: { fetchedAt, rain, dischargeM3s, gdacs, errors } };
}

export { extractClientIp };
