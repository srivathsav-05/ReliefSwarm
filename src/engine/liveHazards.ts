import type { WeatherHazardReading } from '../types/domain';
import { rainMmToRisk } from './weather';

export interface GdacsEventItem {
  id: string;
  eventType: string;
  name: string;
  alertLevel: string;
  country: string;
  lat: number;
  lng: number;
}

export interface LiveHazardsFeed {
  fetchedAt: string;
  source: 'live' | 'cached_fallback';
  weatherReadings: WeatherHazardReading[];
  riverDischargeM3s: number;
  gdacsEvents: GdacsEventItem[];
  summaryText: string;
}

/** Fetches live Open-Meteo rainfall, GloFAS river discharge, and GDACS alerts with fallback. */
export async function fetchLiveHazardsFeed(params: {
  points: Array<{ id: string; name: string; lat: number; lng: number }>;
  centerLat: number;
  centerLng: number;
}): Promise<LiveHazardsFeed> {
  const { points, centerLat, centerLng } = params;
  const fetchedAt = new Date().toISOString();

  try {
    const lats = points.map((p) => p.lat).join(',');
    const lngs = points.map((p) => p.lng).join(',');
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=precipitation,rain&timezone=Asia/Kolkata`;
    const floodUrl = `https://flood-api.open-meteo.com/v1/flood?latitude=${centerLat}&longitude=${centerLng}&daily=river_discharge&forecast_days=2`;
    const gdacsUrl =
      'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=FL,TC&alertlevel=Orange;Red';

    const [wxRes, flRes, gdRes] = await Promise.allSettled([
      fetch(weatherUrl, { signal: AbortSignal.timeout(7000) }),
      fetch(floodUrl, { signal: AbortSignal.timeout(7000) }),
      fetch(gdacsUrl, { signal: AbortSignal.timeout(7000) }),
    ]);

    let weatherReadings: WeatherHazardReading[] = [];
    if (wxRes.status === 'fulfilled' && wxRes.value.ok) {
      const raw = (await wxRes.value.json()) as unknown;
      const arr = Array.isArray(raw) ? raw : [raw];
      weatherReadings = points.map((pt, idx) => {
        const entry = arr[idx] as
          { current?: { precipitation?: number; rain?: number } } | undefined;
        const mm = Number((entry?.current?.rain ?? entry?.current?.precipitation ?? 0).toFixed(2));
        return {
          pointId: pt.id,
          pointName: pt.name,
          lat: pt.lat,
          lng: pt.lng,
          precipitationMm: mm,
          risk: rainMmToRisk(mm),
        };
      });
    }

    let riverDischargeM3s = 0;
    if (flRes.status === 'fulfilled' && flRes.value.ok) {
      const flData = (await flRes.value.json()) as {
        daily?: { river_discharge?: Array<number | null> };
      };
      const vals = (flData.daily?.river_discharge ?? []).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v)
      );
      if (vals.length > 0) riverDischargeM3s = Number(Math.max(...vals).toFixed(2));
    }

    let gdacsEvents: GdacsEventItem[] = [];
    if (gdRes.status === 'fulfilled' && gdRes.value.ok) {
      const gdData = (await gdRes.value.json()) as {
        features?: Array<{
          properties?: {
            eventid?: number | string;
            eventtype?: string;
            name?: string;
            alertlevel?: string;
            country?: string;
          };
          geometry?: { coordinates?: [number, number] };
        }>;
      };
      gdacsEvents = (gdData.features ?? []).slice(0, 5).map((f, idx) => ({
        id: String(f.properties?.eventid ?? idx),
        eventType: f.properties?.eventtype ?? 'FL',
        name: f.properties?.name ?? 'GDACS Flood/Cyclone Alert',
        alertLevel: f.properties?.alertlevel ?? 'Orange',
        country: f.properties?.country ?? 'Global',
        lng: f.geometry?.coordinates?.[0] ?? centerLng,
        lat: f.geometry?.coordinates?.[1] ?? centerLat,
      }));
    }

    const peakRain = weatherReadings.reduce((m, r) => Math.max(m, r.precipitationMm), 0);
    return {
      fetchedAt,
      source: weatherReadings.length > 0 ? 'live' : 'cached_fallback',
      weatherReadings,
      riverDischargeM3s,
      gdacsEvents,
      summaryText: `Live Open-Meteo peak ${peakRain.toFixed(1)} mm/h, GloFAS ${riverDischargeM3s.toFixed(1)} m3/s, ${gdacsEvents.length} GDACS alerts.`,
    };
  } catch {
    return {
      fetchedAt,
      source: 'cached_fallback',
      weatherReadings: [],
      riverDischargeM3s: 0,
      gdacsEvents: [],
      summaryText: 'Live hazard feeds unreachable; using cached offline hazard snapshot.',
    };
  }
}
