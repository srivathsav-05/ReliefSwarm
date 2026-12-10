import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { HAZARD_CLEARANCE_METERS } from '../config/weights';
import type { ActiveFlood, LngLat, WeatherHazardReading, WeatherSnapshot } from '../types/domain';

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const floodGeomCache = new WeakMap<
  LngLat[],
  {
    poly: Feature<Polygon>;
    buffer300: Feature<Polygon | MultiPolygon> | null;
    ringLine: ReturnType<typeof turf.lineString>;
    bboxPadded: BBox;
  }
>();

const routeFloodEvalCache = new WeakMap<
  LngLat[],
  Map<
    string,
    { intersectsFlood: boolean; intersectingFloodIds: string[]; minDistanceMeters: number }
  >
>();

const routeWeatherEvalCache = new WeakMap<LngLat[], Map<string, number>>();

function computeBBox(coords: LngLat[], padDeg = 0): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < coords.length; i += 1) {
    const x = coords[i][0];
    const y = coords[i][1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {
    minX: minX - padDeg,
    minY: minY - padDeg,
    maxX: maxX + padDeg,
    maxY: maxY + padDeg,
  };
}

function bboxesOverlap(a: BBox, b: BBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function getCachedFloodGeom(flood: ActiveFlood) {
  let cached = floodGeomCache.get(flood.polygon);
  if (!cached) {
    const poly = turf.polygon([flood.polygon]);
    const buffer300 = turf.buffer(poly, HAZARD_CLEARANCE_METERS / 1000, {
      units: 'kilometers',
    }) as Feature<Polygon | MultiPolygon> | null;
    const ringLine = turf.lineString(flood.polygon);
    // 0.004 deg ~ 440 m padding covers 300 m clearance conservatively
    const bboxPadded = computeBBox(flood.polygon, 0.004);
    cached = { poly, buffer300, ringLine, bboxPadded };
    floodGeomCache.set(flood.polygon, cached);
  }
  return cached;
}

/** Maps hourly rainfall intensity (mm/h) to normalized weather risk in [0, 1]. */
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

/** Returns rainfall hazard readings for all weather sample points at simTimeSec. */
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

/** Fetches current Open-Meteo rainfall readings for all sample points when online. */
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

function evaluateFloodProximity(
  geometry: LngLat[],
  activeFloods: ActiveFlood[]
): { intersectingFloodIds: string[]; minDistanceMeters: number } {
  if (activeFloods.length === 0) {
    return { intersectingFloodIds: [], minDistanceMeters: HAZARD_CLEARANCE_METERS };
  }
  const floodKey = activeFloods.map((f) => f.id).join('|');
  let perGeomFloodMap = routeFloodEvalCache.get(geometry);
  const cachedFloodEval = perGeomFloodMap?.get(floodKey);
  if (cachedFloodEval) {
    return {
      intersectingFloodIds: cachedFloodEval.intersectingFloodIds,
      minDistanceMeters: cachedFloodEval.minDistanceMeters,
    };
  }
  const intersectingFloodIds: string[] = [];
  let minDistanceMeters = HAZARD_CLEARANCE_METERS;
  const lineBbox = computeBBox(geometry, 0);
  let line: ReturnType<typeof turf.lineString> | null = null;
  for (const flood of activeFloods) {
    const fg = getCachedFloodGeom(flood);
    if (!bboxesOverlap(lineBbox, fg.bboxPadded)) continue;
    if (!line) line = turf.lineString(geometry);
    if (turf.booleanIntersects(line, fg.poly)) {
      intersectingFloodIds.push(flood.id);
      minDistanceMeters = 0;
      continue;
    }
    if (fg.buffer300 && turf.booleanIntersects(line, fg.buffer300)) {
      let localMinKm = HAZARD_CLEARANCE_METERS / 1000;
      for (const coord of geometry) {
        const dKm = turf.pointToLineDistance(turf.point(coord), fg.ringLine, {
          units: 'kilometers',
        });
        if (dKm < localMinKm) localMinKm = dKm;
      }
      for (const ringCoord of flood.polygon) {
        const dKm = turf.pointToLineDistance(turf.point(ringCoord), line, {
          units: 'kilometers',
        });
        if (dKm < localMinKm) localMinKm = dKm;
      }
      minDistanceMeters = Math.min(minDistanceMeters, Math.round(localMinKm * 1000));
    }
  }
  if (!perGeomFloodMap) {
    perGeomFloodMap = new Map();
    routeFloodEvalCache.set(geometry, perGeomFloodMap);
  }
  perGeomFloodMap.set(floodKey, {
    intersectsFlood: intersectingFloodIds.length > 0,
    intersectingFloodIds,
    minDistanceMeters,
  });
  return { intersectingFloodIds, minDistanceMeters };
}

function evaluateWeatherProximity(
  geometry: LngLat[],
  weatherReadings: WeatherHazardReading[]
): number {
  if (weatherReadings.length === 0) return 0;
  const wxKey = weatherReadings.map((w) => w.risk).join(',');
  let perGeomWxMap = routeWeatherEvalCache.get(geometry);
  const cachedWx = perGeomWxMap?.get(wxKey);
  if (cachedWx !== undefined) return cachedWx;

  let weatherRisk = 0;
  const line = turf.lineString(geometry);
  const lineBbox = computeBBox(geometry, 0);
  for (const wx of weatherReadings) {
    if (
      wx.lng < lineBbox.minX - 0.022 ||
      wx.lng > lineBbox.maxX + 0.022 ||
      wx.lat < lineBbox.minY - 0.022 ||
      wx.lat > lineBbox.maxY + 0.022
    ) {
      continue;
    }
    const distKm = turf.pointToLineDistance(turf.point([wx.lng, wx.lat]), line, {
      units: 'kilometers',
    });
    if (distKm <= 2.0 && wx.risk > weatherRisk) weatherRisk = wx.risk;
  }
  if (!perGeomWxMap) {
    perGeomWxMap = new Map();
    routeWeatherEvalCache.set(geometry, perGeomWxMap);
  }
  perGeomWxMap.set(wxKey, weatherRisk);
  return weatherRisk;
}

/** Evaluates active flood intersections, clearance distance, and rainfall risk along a route. */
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

  const { intersectingFloodIds, minDistanceMeters } = evaluateFloodProximity(
    geometry,
    activeFloods
  );
  const weatherRisk = evaluateWeatherProximity(geometry, weatherReadings);
  const intersectsFlood = intersectingFloodIds.length > 0;
  const hazardClearance = intersectsFlood
    ? 0
    : Math.min(1, Math.max(0, minDistanceMeters / HAZARD_CLEARANCE_METERS));
  const crossesHighRiskZone = intersectsFlood || weatherRisk >= 0.75;
  const proximityPenaltyMin =
    !intersectsFlood && minDistanceMeters < HAZARD_CLEARANCE_METERS
      ? (1 - hazardClearance) * 15
      : 0;
  const riskPenaltyMinutes = Number((proximityPenaltyMin + weatherRisk * 12).toFixed(1));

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
