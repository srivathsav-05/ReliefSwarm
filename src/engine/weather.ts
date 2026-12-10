import * as turf from '@turf/turf';
import { HAZARD_CLEARANCE_METERS } from '../config/weights';
import type {
  ActiveFlood,
  LngLat,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../types/domain';

export function rainMmToRisk(mmPerHour: number): number {
  if (mmPerHour <= 0) return 0;
  if (mmPerHour < 2) {
    return Number((0.15 * (mmPerHour / 2)).toFixed(3));
  }
  if (mmPerHour <= 10) {
    return Number((0.2 + 0.5 * ((mmPerHour - 2) / 8)).toFixed(3));
  }
  return Number(Math.min(1, 0.75 + 0.25 * Math.min(1, (mmPerHour - 10) / 15)).toFixed(3));
}

export function getWeatherReadingsAtSimTime(
  snapshot: WeatherSnapshot | null,
  simTimeSec: number
): WeatherHazardReading[] {
  if (!snapshot || snapshot.points.length === 0) return [];
  const hourIndex = Math.max(0, Math.floor(simTimeSec / 3600));
  return snapshot.points.map((pt) => {
    const idx = Math.min(hourIndex, Math.max(0, pt.hourlyPrecipitationMm.length - 1));
    const precipitationMm = pt.hourlyPrecipitationMm[idx] ?? 0;
    return {
      pointId: pt.id,
      pointName: pt.name,
      lat: pt.lat,
      lng: pt.lng,
      precipitationMm,
      risk: rainMmToRisk(precipitationMm),
    };
  });
}

export async function fetchLiveWeatherReadings(
  samplePoints: Array<{ id: string; name: string; lat: number; lng: number }>
): Promise<WeatherHazardReading[]> {
  const results: WeatherHazardReading[] = [];
  for (const pt of samplePoints) {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${pt.lat}&longitude=${pt.lng}` +
      `&current=precipitation&timezone=Asia%2FKolkata`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo live HTTP ${res.status}`);
    }
    const data = (await res.json()) as { current?: { precipitation?: number } };
    const precipitationMm =
      typeof data.current?.precipitation === 'number' && Number.isFinite(data.current.precipitation)
        ? data.current.precipitation
        : 0;
    results.push({
      pointId: pt.id,
      pointName: pt.name,
      lat: pt.lat,
      lng: pt.lng,
      precipitationMm,
      risk: rainMmToRisk(precipitationMm),
    });
  }
  return results;
}

export interface RouteHazardAssessment {
  intersectsFlood: boolean;
  intersectingFloodIds: string[];
  minDistanceMeters: number;
  hazardClearance: number;
  weatherRisk: number;
  crossesHighRiskZone: boolean;
  riskPenaltyMinutes: number;
}

export function evaluateRouteHazards(
  geometry: LngLat[],
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
): RouteHazardAssessment {
  if (geometry.length < 2) {
    return {
      intersectsFlood: false,
      intersectingFloodIds: [],
      minDistanceMeters: HAZARD_CLEARANCE_METERS,
      hazardClearance: 1,
      weatherRisk: 0,
      crossesHighRiskZone: false,
      riskPenaltyMinutes: 0,
    };
  }

  const line = turf.lineString(geometry);
  const intersectingFloodIds: string[] = [];
  let minDistanceMeters = HAZARD_CLEARANCE_METERS;

  for (const flood of activeFloods) {
    const poly = turf.polygon([flood.polygon]);
    if (turf.booleanIntersects(line, poly)) {
      intersectingFloodIds.push(flood.id);
      minDistanceMeters = 0;
      continue;
    }

    const buffer300 = turf.buffer(poly, HAZARD_CLEARANCE_METERS / 1000, { units: 'kilometers' });
    if (buffer300 && turf.booleanIntersects(line, buffer300)) {
      // Estimate closest vertex/ring distance in meters inside the 300 m buffer
      const ringLine = turf.lineString(flood.polygon);
      let localMinKm = HAZARD_CLEARANCE_METERS / 1000;
      for (const coord of geometry) {
        const dKm = turf.pointToLineDistance(turf.point(coord), ringLine, { units: 'kilometers' });
        if (dKm < localMinKm) localMinKm = dKm;
      }
      for (const ringCoord of flood.polygon) {
        const dKm = turf.pointToLineDistance(turf.point(ringCoord), line, { units: 'kilometers' });
        if (dKm < localMinKm) localMinKm = dKm;
      }
      minDistanceMeters = Math.min(minDistanceMeters, Math.round(localMinKm * 1000));
    }
  }

  let weatherRisk = 0;
  for (const wx of weatherReadings) {
    const distKm = turf.pointToLineDistance(turf.point([wx.lng, wx.lat]), line, {
      units: 'kilometers',
    });
    if (distKm <= 2.0 && wx.risk > weatherRisk) {
      weatherRisk = wx.risk;
    }
  }

  const intersectsFlood = intersectingFloodIds.length > 0;
  const hazardClearance = intersectsFlood
    ? 0
    : Math.min(1, Math.max(0, minDistanceMeters / HAZARD_CLEARANCE_METERS));
  const crossesHighRiskZone = intersectsFlood || weatherRisk >= 0.75;
  const riskPenaltyMinutes = Number(
    ((intersectsFlood ? 30 : 0) + weatherRisk * 12).toFixed(1)
  );

  return {
    intersectsFlood,
    intersectingFloodIds,
    minDistanceMeters,
    hazardClearance,
    weatherRisk,
    crossesHighRiskZone,
    riskPenaltyMinutes,
  };
}
