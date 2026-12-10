import type { LiveGdacsAlert, LiveHazardsApiResponse } from '../../lib/proxy/liveHazardsHandler';
import type { WeatherHazardReading } from '../types/domain';
import { rainMmToRisk } from './weather';

export type { LiveGdacsAlert };

export interface LiveHazardsFeed {
  fetchedAt: string;
  source: 'live' | 'partial' | 'unavailable';
  weatherReadings: WeatherHazardReading[] | null;
  riverDischargeM3s: number | null;
  gdacsEvents: LiveGdacsAlert[] | null;
  errors: string[];
  summaryText: string;
}

/** Fetches current Open-Meteo rainfall, GloFAS discharge, and GDACS alerts via /api/live-hazards. */
export async function fetchLiveHazardsFeed(params: {
  points: Array<{ id: string; name: string; lat: number; lng: number }>;
  centerLat: number;
  centerLng: number;
  fetchImpl?: typeof fetch;
}): Promise<LiveHazardsFeed> {
  const { points, centerLat, centerLng, fetchImpl } = params;
  const doFetch = fetchImpl ?? fetch;

  try {
    const res = await doFetch('/api/live-hazards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points, centerLat, centerLng }),
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      const reason = errBody.error ?? `HTTP ${res.status}`;
      return {
        fetchedAt: new Date().toISOString(),
        source: 'unavailable',
        weatherReadings: null,
        riverDischargeM3s: null,
        gdacsEvents: null,
        errors: [`/api/live-hazards: ${reason}`],
        summaryText: `Live feeds unavailable (${reason}).`,
      };
    }

    const data = (await res.json()) as LiveHazardsApiResponse;
    const weatherReadings: WeatherHazardReading[] | null = data.rain
      ? data.rain.map((r) => ({
          pointId: r.id,
          pointName: r.name,
          lat: r.lat,
          lng: r.lng,
          precipitationMm: r.mmPerHour,
          risk: rainMmToRisk(r.mmPerHour),
        }))
      : null;

    const rainText = weatherReadings
      ? `rain peak ${weatherReadings.reduce((m, r) => Math.max(m, r.precipitationMm), 0).toFixed(1)} mm/h`
      : 'rain unavailable';
    const dischargeText =
      data.dischargeM3s !== null
        ? `GloFAS ${data.dischargeM3s.toFixed(1)} m3/s`
        : 'GloFAS unavailable';
    const gdacsText =
      data.gdacs !== null ? `${data.gdacs.length} GDACS alerts` : 'GDACS unavailable';

    const okCount =
      (weatherReadings !== null ? 1 : 0) +
      (data.dischargeM3s !== null ? 1 : 0) +
      (data.gdacs !== null ? 1 : 0);

    return {
      fetchedAt: data.fetchedAt,
      source: okCount === 3 ? 'live' : okCount > 0 ? 'partial' : 'unavailable',
      weatherReadings,
      riverDischargeM3s: data.dischargeM3s,
      gdacsEvents: data.gdacs,
      errors: data.errors ?? [],
      summaryText: `Live: ${rainText}, ${dischargeText}, ${gdacsText}.`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'network error';
    return {
      fetchedAt: new Date().toISOString(),
      source: 'unavailable',
      weatherReadings: null,
      riverDischargeM3s: null,
      gdacsEvents: null,
      errors: [`/api/live-hazards: ${reason}`],
      summaryText: `Live feeds unavailable (${reason}).`,
    };
  }
}
