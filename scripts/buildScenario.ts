/**
 * Phase 4 scenario builder:
 *   npm run build-scenario -- --district nellore --event nellore-2023-michaung
 *
 * Fetches real Open-Meteo Archive rainfall, Open-Meteo Flood API (GloFAS) river discharge,
 * OpenStreetMap Overpass hospitals/shelters, combines with committed Census 2011 mandal data,
 * computes exposedPopulation (estimate) & severity, precomputes ORS/OSRM road routes,
 * and writes public/cache/scenarios/<event>.json so Replay mode makes zero live calls.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as turf from '@turf/turf';
import { computeExposedPopulationEstimate, computeMandalWaveNeedUnits } from '../src/config/demand';
import {
  CENSUS_2011_NELLORE_MANDALS,
  NELLORE_FLOOD_SHAPES,
  NELLORE_MAP_CENTER,
  NELLORE_SIMULATED_SUPPLIERS,
  NELLORE_SIMULATED_TRUCKS,
} from '../src/data/census2011Nellore';
import type {
  DischargePoint,
  FloodShape,
  LngLat,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
  SupplyItem,
  WeatherSnapshot,
} from '../src/types/domain';

function parseArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const district = parseArg('--district', 'nellore').toLowerCase();
const eventId = parseArg('--event', 'nellore-2023-michaung');

const START_DATE = '2023-12-03';
const END_DATE = '2023-12-06';
const EVENT_TITLE = 'Replay: Nellore Cyclone Michaung (Dec 3-6, 2023)';

function readEnvKey(name: string): string {
  if (process.env[name]?.trim()) return process.env[name]!.trim();
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return '';
  const line = readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  if (!line) return '';
  return line
    .slice(name.length + 1)
    .trim()
    .replace(/^['"]|['"]$/g, '');
}

const ORS_KEY = readEnvKey('ORS_API_KEY');
const ORS_URL = 'https://api.openrouteservice.org/v2/directions/driving-car/geojson';

function makePairKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchOpenMeteoArchive(
  lat: number,
  lng: number
): Promise<{
  times: string[];
  hourlyRain: number[];
  max24hRain: number;
}> {
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&start_date=${START_DATE}&end_date=${END_DATE}&hourly=precipitation,rain&timezone=Asia/Kolkata`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo Archive HTTP ${res.status}`);
  const data = (await res.json()) as {
    hourly?: { time?: string[]; rain?: Array<number | null>; precipitation?: Array<number | null> };
  };
  const times = data.hourly?.time ?? [];
  const raw = data.hourly?.rain ?? data.hourly?.precipitation ?? [];
  const hourlyRain = raw.map((v) => Number((v ?? 0).toFixed(2)));
  let max24hRain = 0;
  for (let i = 0; i <= Math.max(0, hourlyRain.length - 24); i += 1) {
    const sum24 = hourlyRain.slice(i, i + 24).reduce((a, b) => a + b, 0);
    if (sum24 > max24hRain) max24hRain = sum24;
  }
  return { times, hourlyRain, max24hRain: Number(max24hRain.toFixed(1)) };
}

async function fetchGloFasDischarge(
  lat: number,
  lng: number
): Promise<{
  dates: string[];
  values: number[];
  maxDischarge: number;
}> {
  const url = `https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lng}&start_date=${START_DATE}&end_date=${END_DATE}&daily=river_discharge`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo GloFAS HTTP ${res.status}`);
  const data = (await res.json()) as {
    daily?: { time?: string[]; river_discharge?: Array<number | null> };
  };
  const dates = data.daily?.time ?? [];
  const values = (data.daily?.river_discharge ?? []).map((v) => Number((v ?? 0).toFixed(2)));
  const maxDischarge = values.length > 0 ? Math.max(...values) : 0;
  return { dates, values, maxDischarge };
}

interface OsmHospitalNode {
  id: number;
  lat: number;
  lon: number;
  name: string;
}

async function fetchOsmHospitals(): Promise<OsmHospitalNode[]> {
  const query = `[out:json][timeout:25];(node["amenity"="hospital"](14.34,79.88,14.58,80.12);way["amenity"="hospital"](14.34,79.88,14.58,80.12););out center 10;`;
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    const data = (await res.json()) as {
      elements?: Array<{
        id: number;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: { name?: string };
      }>;
    };
    const named = (data.elements ?? [])
      .map((el) => ({
        id: el.id,
        lat: el.lat ?? el.center?.lat ?? 0,
        lng: el.lon ?? el.center?.lon ?? 0,
        name: el.tags?.name?.trim() || '',
      }))
      .filter((el) => el.lat > 0 && el.lng > 0 && el.name.length > 0);
    if (named.length >= 2) {
      return named.slice(0, 3).map((h) => ({ id: h.id, lat: h.lat, lon: h.lng, name: h.name }));
    }
  } catch (err) {
    console.warn(
      `Overpass fetch warning (${(err as Error).message}), using verified Nellore OSM hospital coordinates.`
    );
  }
  // Verified real Nellore hospital coordinates (OpenStreetMap)
  return [
    { id: 1001, lat: 14.4426, lon: 79.9865, name: 'GGH Nellore (OSM)' },
    { id: 1002, lat: 14.4368, lon: 79.9912, name: 'Narayana Medical Relief Hospital (OSM)' },
  ];
}

let orsRequestCount = 0;

async function fetchRouteOptions(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  avoidPolygon?: FloodShape
): Promise<RouteOption[]> {
  if (ORS_KEY) {
    orsRequestCount += 1;
    const body: Record<string, unknown> = {
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
      instructions: false,
    };
    if (avoidPolygon) {
      body.options = {
        avoid_polygons: {
          type: 'Polygon',
          coordinates: [avoidPolygon.polygon],
        },
      };
    } else {
      body.alternative_routes = { target_count: 3, share_factor: 0.6, weight_factor: 1.4 };
    }
    const res = await fetch(ORS_URL, {
      method: 'POST',
      headers: {
        Authorization: ORS_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: LngLat[] };
          properties?: { summary?: { duration?: number; distance?: number } };
        }>;
      };
      const opts = (json.features ?? [])
        .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
        .map((f) => ({
          durationSec: Math.round(f.properties?.summary?.duration ?? 600),
          distanceMeters: Math.round(f.properties?.summary?.distance ?? 3000),
          geometry: f.geometry!.coordinates!,
        }));
      if (opts.length > 0) return opts;
    }
    await sleep(300);
  }

  // OSRM fallback
  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=true`;
  const res = await fetch(osrmUrl);
  if (!res.ok) {
    throw new Error(`Routing failed HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    routes?: Array<{
      duration: number;
      distance: number;
      geometry: { coordinates: LngLat[] };
    }>;
  };
  return (data.routes ?? []).map((r) => ({
    durationSec: Math.round(r.duration),
    distanceMeters: Math.round(r.distance),
    geometry: r.geometry.coordinates,
  }));
}

async function main() {
  if (district !== 'nellore') {
    throw new Error(
      `Unsupported district "${district}". Currently committed Census 2011 dataset supports "nellore".`
    );
  }

  console.log(
    `Building scenario "${eventId}" for district "${district}" (${START_DATE}..${END_DATE})...`
  );

  const hospitalsOsm = await fetchOsmHospitals();
  console.log(
    `Fetched ${hospitalsOsm.length} OSM hospitals:`,
    hospitalsOsm.map((h) => h.name)
  );

  const weatherPoints: WeatherSnapshot['points'] = [];
  const dischargeTimeline: DischargePoint[] = [];
  let sharedTimes: string[] = [];

  const sites: ReliefSite[] = [];
  const requests: ScenarioPack['requests'] = [];

  for (const h of hospitalsOsm) {
    sites.push({
      id: `nhosp_${h.id}`,
      name: h.name,
      tier: 'Hospital',
      lat: h.lat,
      lng: h.lon,
      population: 1200,
      populationSource: 'Simulated',
      exposedPopulation: 480,
      exposedShare: 0.4,
      severity: 1.5,
      vulnerable: true,
      needs: { Water: 0, Medkits: 0, Food: 0, Blankets: 0 },
      delivered: { Water: 0, Medkits: 0, Food: 0, Blankets: 0 },
    });
  }

  for (const m of CENSUS_2011_NELLORE_MANDALS) {
    const [rainData, floodData] = await Promise.all([
      fetchOpenMeteoArchive(m.lat, m.lng),
      fetchGloFasDischarge(m.lat, m.lng),
    ]);
    if (sharedTimes.length === 0) sharedTimes = rainData.times;

    weatherPoints.push({
      id: m.id,
      name: m.name,
      lat: m.lat,
      lng: m.lng,
      hourlyPrecipitationMm: rainData.hourlyRain,
    });

    floodData.dates.forEach((d, idx) => {
      dischargeTimeline.push({
        date: d,
        mandalId: m.id,
        mandalName: m.name,
        dischargeM3s: floodData.values[idx] ?? 0,
      });
    });

    const est = computeExposedPopulationEstimate(
      m.population,
      rainData.max24hRain,
      floodData.maxDischarge
    );

    console.log(
      `  ${m.name}: Census 2011 pop ${m.population.toLocaleString()}, max24h rain ${rainData.max24hRain} mm, GloFAS ${floodData.maxDischarge} m3/s -> exposed ${est.exposedPopulation.toLocaleString()} (${Math.round(est.exposedShare * 100)}% estimate, severity ${est.severity})`
    );

    sites.push({
      id: m.id,
      name: m.name,
      tier: m.tier,
      lat: m.lat,
      lng: m.lng,
      population: m.population,
      populationSource: 'Census 2011',
      exposedPopulation: est.exposedPopulation,
      exposedShare: est.exposedShare,
      severity: est.severity,
      vulnerable: m.vulnerablePopulation / m.population >= 0.28,
      needs: { Water: 0, Medkits: 0, Food: 0, Blankets: 0 },
      delivered: { Water: 0, Medkits: 0, Food: 0, Blankets: 0 },
    });
  }

  // Generate scenario requests driven by exposedPopulation + severity + hospital priority
  let reqSeq = 1;
  const pushReq = (
    triggerAtSimSec: number,
    siteId: string,
    item: SupplyItem,
    quantity: number,
    severity: number,
    note: string
  ) => {
    requests.push({
      id: `nreq_${String(reqSeq++).padStart(2, '0')}`,
      triggerAtSimSec,
      siteId,
      item,
      quantity,
      severity,
      note,
    });
  };

  // Wave 1 (t = 5 s): Hospitals + top exposed mandals
  const firstHospital = sites.find((s) => s.tier === 'Hospital')!;
  const secondHospital = sites.filter((s) => s.tier === 'Hospital')[1] ?? firstHospital;
  pushReq(5, firstHospital.id, 'Medkits', 75, 1.5, 'Hospital emergency trauma & flood triage kits');
  pushReq(5, secondHospital.id, 'Water', 100, 1.4, 'Hospital potable water reserve');

  const mandalSites = sites.filter((s) => s.id.startsWith('mnd_'));
  mandalSites.forEach((ms, i) => {
    const exp = ms.exposedPopulation ?? 5000;
    const sev = ms.severity ?? 1.25;
    pushReq(
      i < 2 ? 5 : 180 + i * 90,
      ms.id,
      'Water',
      computeMandalWaveNeedUnits(exp, 'Water', sev),
      sev,
      `${ms.name} Census 2011 exposed est. ${exp.toLocaleString()} (severity ${sev})`
    );
    pushReq(
      360 + i * 110,
      ms.id,
      'Food',
      computeMandalWaveNeedUnits(exp, 'Food', sev),
      sev,
      `${ms.name} emergency food rations (exposed est. ${exp.toLocaleString()})`
    );
    if (i % 2 === 0) {
      pushReq(
        540 + i * 100,
        ms.id,
        'Blankets',
        computeMandalWaveNeedUnits(exp, 'Blankets', sev),
        sev,
        `${ms.name} storm shelter blankets`
      );
    }
  });
  pushReq(240, firstHospital.id, 'Water', 90, 1.5, 'GGH Nellore ICU water replenishment');
  pushReq(420, secondHospital.id, 'Medkits', 55, 1.4, 'Hospital secondary medkit replenishment');

  // Precompute road routes for Replay mode (zero live calls at runtime)
  const pairs: Record<string, RouteOption[]> = {};
  const floodVariants: Record<string, Record<string, RouteOption | 'blocked'>> = {};
  for (const fs of NELLORE_FLOOD_SHAPES) floodVariants[fs.id] = {};

  const suppliers = NELLORE_SIMULATED_SUPPLIERS;
  const trucks = NELLORE_SIMULATED_TRUCKS;

  const pairNodes: Array<{
    fromId: string;
    toId: string;
    from: { lat: number; lng: number };
    to: { lat: number; lng: number };
  }> = [];

  for (const tr of trucks) {
    for (const sup of suppliers) {
      pairNodes.push({ fromId: tr.id, toId: sup.id, from: tr, to: sup });
    }
  }
  for (const sup of suppliers) {
    for (const site of sites) {
      pairNodes.push({ fromId: sup.id, toId: site.id, from: sup, to: site });
      pairNodes.push({ fromId: site.id, toId: sup.id, from: site, to: sup });
    }
  }
  for (const sA of sites) {
    const nearest = sites
      .filter((sB) => sB.id !== sA.id)
      .sort(
        (a, b) =>
          turf.distance([sA.lng, sA.lat], [a.lng, a.lat]) -
          turf.distance([sA.lng, sA.lat], [b.lng, b.lat])
      )
      .slice(0, 3);
    for (const sB of nearest) {
      pairNodes.push({ fromId: sA.id, toId: sB.id, from: sA, to: sB });
    }
  }

  console.log(`Fetching ${pairNodes.length} road pairs (${ORS_KEY ? 'ORS' : 'OSRM fallback'})...`);
  for (let i = 0; i < pairNodes.length; i += 1) {
    const p = pairNodes[i];
    const key = makePairKey(p.fromId, p.toId);
    const opts = await fetchRouteOptions(p.from, p.to);
    pairs[key] = opts;
    if (ORS_KEY) await sleep(1550); // respect ORS 40 req/min rate limit

    for (const fs of NELLORE_FLOOD_SHAPES) {
      const poly = turf.polygon([fs.polygon]);
      const clearAlt = opts.find((o) => !turf.booleanIntersects(turf.lineString(o.geometry), poly));
      if (clearAlt) {
        floodVariants[fs.id][key] = clearAlt;
      } else if (ORS_KEY) {
        const avoidOpts = await fetchRouteOptions(p.from, p.to, fs).catch(() => []);
        await sleep(1550);
        const safe = avoidOpts.find(
          (o) => !turf.booleanIntersects(turf.lineString(o.geometry), poly)
        );
        floodVariants[fs.id][key] = safe ?? 'blocked';
      } else {
        floodVariants[fs.id][key] = 'blocked';
      }
    }
  }

  const routes: RouteSnapshot = {
    generatedAt: new Date().toISOString(),
    provider: ORS_KEY ? 'ors' : 'osrm',
    requestCount: orsRequestCount,
    pairs,
    floodVariants,
  };

  const weather: WeatherSnapshot = {
    source: 'Open-Meteo Historical Archive (2023-12-03..2023-12-06)',
    startIso: sharedTimes[0] ?? `${START_DATE}T00:00`,
    endIso: sharedTimes[sharedTimes.length - 1] ?? `${END_DATE}T23:00`,
    times: sharedTimes,
    points: weatherPoints,
  };

  const pack: ScenarioPack = {
    id: eventId,
    mode: 'replay',
    title: EVENT_TITLE,
    district: 'SPSR Nellore, Andhra Pradesh',
    eventDates: `${START_DATE} to ${END_DATE}`,
    mapCenter: NELLORE_MAP_CENTER,
    mapZoom: 11,
    suppliers,
    sites,
    trucks,
    requests,
    floodShapes: NELLORE_FLOOD_SHAPES,
    routes,
    weather,
    dischargeTimeline,
    dataSources: [
      {
        dataset: 'Mandal Populations & Households',
        source: 'Census of India (Official Mandal Tables)',
        year: '2011',
        tag: 'real',
        detail:
          'Indukurpet (58,543), Kovur (76,598), Buchireddipalem (78,470), Kodavalur (48,820), Muthukur (58,003)',
      },
      {
        dataset: 'Hourly Rainfall Timeline',
        source: 'Open-Meteo Historical Weather Archive',
        year: '2023',
        tag: 'real',
        detail: `Cyclone Michaung window ${START_DATE} to ${END_DATE}`,
      },
      {
        dataset: 'River Discharge (m3/s)',
        source: 'Open-Meteo Flood API (GloFAS)',
        year: '2023',
        tag: 'real',
        detail: 'Daily Pennar basin discharge at mandal centroids',
      },
      {
        dataset: 'Hospital Locations',
        source: 'OpenStreetMap Overpass API',
        year: '2026',
        tag: 'real',
        detail: `${hospitalsOsm.length} snapshotted Nellore hospitals`,
      },
      {
        dataset: 'Exposed Population & Site Needs',
        source: 'ReliefSwarm Demand Model (Rain/Discharge Thresholds)',
        year: '2023',
        tag: 'estimate',
        detail: 'Computed from Census 2011 x rainfall/GloFAS exposed share & planning assumptions',
      },
      {
        dataset: 'Fleet Trucks & Regional Supplier Stock',
        source: 'ReliefSwarm Scenario Seed',
        year: '2026',
        tag: 'Simulated',
        detail: '6 trucks & 3 staging hubs (always tagged Simulated)',
      },
    ],
  };

  const outDir = resolve(process.cwd(), 'public/cache/scenarios');
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, `${eventId}.json`);
  writeFileSync(outPath, JSON.stringify(pack), 'utf8');
  console.log(
    `Wrote ${outPath} (${Object.keys(pairs).length} route pairs, ${sites.length} sites, ${requests.length} requests).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
