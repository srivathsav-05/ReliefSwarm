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

function buildUnavailableFeed(reason: string): LiveHazardsFeed {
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

function formatSummary(
  weatherReadings: WeatherHazardReading[] | null,
  dischargeM3s: number | null,
  gdacs: LiveGdacsAlert[] | null
): string {
  const rainText = weatherReadings
    ? `rain peak ${weatherReadings.reduce((m, r) => Math.max(m, r.precipitationMm), 0).toFixed(1)} mm/h`
    : 'rain unavailable';
  const dischargeText =
    dischargeM3s !== null ? `GloFAS ${dischargeM3s.toFixed(1)} m3/s` : 'GloFAS unavailable';
  const gdacsText = gdacs !== null ? `${gdacs.length} GDACS alerts` : 'GDACS unavailable';
  return `Live: ${rainText}, ${dischargeText}, ${gdacsText}.`;
}

/** Fetches current Open-Meteo rainfall, GloFAS discharge, and GDACS alerts via /api/live-hazards. */
export async function fetchLiveHazardsFeed(params: {
  points: Array<{ id: string; name: string; lat: number; lng: number }>;
  centerLat: number;
  centerLng: number;
  forceFresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<LiveHazardsFeed> {
  const { points, centerLat, centerLng, forceFresh = false, fetchImpl } = params;
  const doFetch = fetchImpl ?? fetch;

  try {
    const res = forceFresh
      ? await doFetch('/api/live-hazards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ points, centerLat, centerLng }),
          signal: AbortSignal.timeout(12000),
        })
      : await doFetch('/api/live-hazards', {
          method: 'GET',
          signal: AbortSignal.timeout(12000),
        });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return buildUnavailableFeed(errBody.error ?? `HTTP ${res.status}`);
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

    const okCount =
      Number(weatherReadings !== null) +
      Number(data.dischargeM3s !== null) +
      Number(data.gdacs !== null);
    return {
      fetchedAt: data.fetchedAt,
      source: okCount === 3 ? 'live' : okCount > 0 ? 'partial' : 'unavailable',
      weatherReadings,
      riverDischargeM3s: data.dischargeM3s,
      gdacsEvents: data.gdacs,
      errors: data.errors ?? [],
      summaryText: formatSummary(weatherReadings, data.dischargeM3s, data.gdacs),
    };
  } catch (err) {
    return buildUnavailableFeed(err instanceof Error ? err.message : 'network error');
  }
}
