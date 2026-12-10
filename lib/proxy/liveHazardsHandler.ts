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
  { id: 'wx_singhnagar', name: 'Ajit Singh Nagar', lat: 16.535, lng: 80.642 },
  { id: 'wx_budameru', name: 'Budameru-Gunadala', lat: 16.528, lng: 80.665 },
  { id: 'wx_ggh', name: 'GGH Central', lat: 16.512, lng: 80.633 },
  { id: 'wx_bhavanipuram', name: 'Bhavanipuram', lat: 16.523, lng: 80.594 },
  { id: 'wx_benz', name: 'Benz Circle', lat: 16.497, lng: 80.654 },
  { id: 'wx_jakkapudi', name: 'Jakkapudi North', lat: 16.565, lng: 80.618 },
];

const FEED_TIMEOUT_MS = 7000;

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

  const [wxRes, flRes, gdRes] = await Promise.allSettled([
    doFetch(weatherUrl, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
    doFetch(floodUrl, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
    doFetch(gdacsUrl, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) }),
  ]);

  let rain: LiveRainPoint[] | null = null;
  if (wxRes.status === 'fulfilled') {
    if (wxRes.value.ok) {
      try {
        const raw = (await wxRes.value.json()) as unknown;
        const arr = Array.isArray(raw) ? raw : [raw];
        rain = points.map((pt, idx) => {
          const entry = arr[idx] as
            { current?: { precipitation?: number; rain?: number } } | undefined;
          const mm = Number(
            (entry?.current?.rain ?? entry?.current?.precipitation ?? 0).toFixed(2)
          );
          return { ...pt, mmPerHour: mm };
        });
      } catch {
        errors.push('Open-Meteo rainfall: invalid JSON');
      }
    } else {
      errors.push(`Open-Meteo rainfall: HTTP ${wxRes.value.status}`);
    }
  } else {
    errors.push('Open-Meteo rainfall: unreachable');
  }

  let dischargeM3s: number | null = null;
  if (flRes.status === 'fulfilled') {
    if (flRes.value.ok) {
      try {
        const flData = (await flRes.value.json()) as {
          daily?: { river_discharge?: Array<number | null> };
        };
        const vals = (flData.daily?.river_discharge ?? []).filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v)
        );
        if (vals.length > 0) {
          dischargeM3s = Number(Math.max(...vals).toFixed(2));
        } else {
          errors.push('GloFAS discharge: no daily readings');
        }
      } catch {
        errors.push('GloFAS discharge: invalid JSON');
      }
    } else {
      errors.push(`GloFAS discharge: HTTP ${flRes.value.status}`);
    }
  } else {
    errors.push('GloFAS discharge: unreachable');
  }

  let gdacs: LiveGdacsAlert[] | null = null;
  if (gdRes.status === 'fulfilled') {
    if (gdRes.value.ok) {
      try {
        const gdData = (await gdRes.value.json()) as {
          features?: Array<{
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
          }>;
        };
        gdacs = (gdData.features ?? [])
          .map((f, idx) => {
            const id = String(f.properties?.eventid ?? idx);
            const type = f.properties?.eventtype ?? 'FL';
            const rawFrom = (f.properties?.fromdate ?? f.properties?.todate ?? '').slice(0, 10);
            const rawTo = (f.properties?.todate ?? f.properties?.fromdate ?? '').slice(0, 10);
            const toMs = rawTo ? Date.parse(`${rawTo}T00:00:00Z`) : NaN;
            if (!Number.isFinite(toMs) || toMs < windowStartMs) {
              return null;
            }
            const status: 'Active' | 'Recent (ended)' =
              toMs >= activeCutoffMs ? 'Active' : 'Recent (ended)';
            return {
              toMs,
              alert: {
                id,
                name: f.properties?.name ?? 'GDACS Flood/Cyclone Alert',
                type,
                alertLevel: f.properties?.alertlevel ?? 'Orange',
                country: f.properties?.country ?? 'Unknown',
                lng: f.geometry?.coordinates?.[0] ?? centerLng,
                lat: f.geometry?.coordinates?.[1] ?? centerLat,
                date: rawTo,
                fromDate: rawFrom || rawTo,
                toDate: rawTo,
                status,
                url:
                  f.properties?.url?.report ??
                  `https://www.gdacs.org/report.aspx?eventtype=${encodeURIComponent(type)}&eventid=${encodeURIComponent(id)}`,
              },
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
          .sort((a, b) => {
            if (a.alert.status !== b.alert.status) return a.alert.status === 'Active' ? -1 : 1;
            return b.toMs - a.toMs;
          })
          .slice(0, 10)
          .map((item) => item.alert);
      } catch {
        errors.push('GDACS alerts: invalid JSON');
      }
    } else {
      errors.push(`GDACS alerts: HTTP ${gdRes.value.status}`);
    }
  } else {
    errors.push('GDACS alerts: unreachable');
  }

  const payload: LiveHazardsApiResponse = {
    fetchedAt,
    rain,
    dischargeM3s,
    gdacs,
    errors,
  };
  return { status: 200, body: payload };
}

export { extractClientIp };
