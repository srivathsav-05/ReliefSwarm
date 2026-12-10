import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as turf from '@turf/turf';
import { computeDemandQuantity } from '../src/config/demand.ts';
import { SAVED_FLOOD_SHAPES } from '../src/data/floodShapes.ts';
import { INITIAL_SITES, INITIAL_SUPPLIERS, INITIAL_TRUCKS } from '../src/data/vijayawada.ts';
import { validateGeminiIntakePayload, validateWhySentence } from '../src/engine/geminiClient.ts';
import type {
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  RouteSnapshot,
  WeatherSamplePoint,
  WeatherSnapshot,
} from '../src/types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ROUTES_OUTPUT_PATH = path.resolve(ROOT_DIR, 'public/cache/routes.json');
const WEATHER_OUTPUT_PATH = path.resolve(ROOT_DIR, 'public/cache/weather_2024-08-31.json');
const GEMINI_OUTPUT_PATH = path.resolve(ROOT_DIR, 'public/cache/gemini.json');

function loadDotEnv() {
  const envPath = path.resolve(ROOT_DIR, '.env');
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const ORS_KEY = process.env.ORS_API_KEY?.trim() || '';
const GEMINI_KEY = process.env.GEMINI_API_KEY?.trim() || '';
const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

// ~34 requests/min for ORS (1750 ms spacing, safely under 40/min), polite 350 ms spacing for OSRM fallback
const ORS_DELAY_MS = 1750;
const OSRM_DELAY_MS = 350;

const WEATHER_SAMPLE_POINTS: Array<{ id: string; name: string; lat: number; lng: number }> = [
  { id: 'wx_central', name: 'GGH / Central Vijayawada', lat: 16.5128, lng: 80.6295 },
  { id: 'wx_singhnagar', name: 'Ajit Singh Nagar / Budameru', lat: 16.5418, lng: 80.6462 },
  { id: 'wx_nunna', name: 'Nunna / Northeast', lat: 16.5648, lng: 80.6842 },
  { id: 'wx_gollapudi', name: 'Gollapudi / West', lat: 16.5355, lng: 80.5855 },
  { id: 'wx_autonagar', name: 'Auto Nagar / Southeast', lat: 16.4985, lng: 80.678 },
  { id: 'wx_gannavaram', name: 'Gannavaram / East', lat: 16.5375, lng: 80.739 },
];

interface Waypoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

interface PairJob {
  key: string;
  from: Waypoint;
  to: Waypoint;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildPairKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

function buildWaypointLookup(): Map<string, Waypoint> {
  const map = new Map<string, Waypoint>();
  for (const t of INITIAL_TRUCKS) {
    map.set(t.id, { id: t.id, name: t.name, lat: t.startLat, lng: t.startLng });
  }
  for (const s of INITIAL_SUPPLIERS) {
    map.set(s.id, { id: s.id, name: s.name, lat: s.lat, lng: s.lng });
  }
  for (const site of INITIAL_SITES) {
    map.set(site.id, { id: site.id, name: site.name, lat: site.lat, lng: site.lng });
  }
  return map;
}

function buildPairJobs(): PairJob[] {
  const jobs: PairJob[] = [];
  const seen = new Set<string>();

  const addJob = (from: Waypoint, to: Waypoint) => {
    const key = buildPairKey(from.id, to.id);
    if (seen.has(key) || from.id === to.id) return;
    seen.add(key);
    jobs.push({ key, from, to });
  };

  // 1. truck -> supplier
  for (const truck of INITIAL_TRUCKS) {
    for (const sup of INITIAL_SUPPLIERS) {
      addJob(
        { id: truck.id, name: truck.name, lat: truck.startLat, lng: truck.startLng },
        { id: sup.id, name: sup.name, lat: sup.lat, lng: sup.lng }
      );
    }
  }

  // 2. supplier -> site & 3. site -> supplier
  for (const sup of INITIAL_SUPPLIERS) {
    for (const site of INITIAL_SITES) {
      addJob(
        { id: sup.id, name: sup.name, lat: sup.lat, lng: sup.lng },
        { id: site.id, name: site.name, lat: site.lat, lng: site.lng }
      );
      addJob(
        { id: site.id, name: site.name, lat: site.lat, lng: site.lng },
        { id: sup.id, name: sup.name, lat: sup.lat, lng: sup.lng }
      );
    }
  }

  // 4. site -> site for each site's nearest 4 neighbours
  for (const siteA of INITIAL_SITES) {
    const ptA = turf.point([siteA.lng, siteA.lat]);
    const nearest = INITIAL_SITES.filter((s) => s.id !== siteA.id)
      .map((siteB) => ({
        site: siteB,
        distKm: turf.distance(ptA, turf.point([siteB.lng, siteB.lat]), { units: 'kilometers' }),
      }))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 4);

    for (const { site: siteB } of nearest) {
      addJob(
        { id: siteA.id, name: siteA.name, lat: siteA.lat, lng: siteA.lng },
        { id: siteB.id, name: siteB.name, lat: siteB.lat, lng: siteB.lng }
      );
    }
  }

  return jobs;
}

async function fetchOrsRoutes(
  from: Waypoint,
  to: Waypoint,
  counter: { count: number },
  avoidPolygonRing?: LngLat[]
): Promise<RouteOption[]> {
  const coords: LngLat[] = [
    [from.lng, from.lat],
    [to.lng, to.lat],
  ];

  const attempt = async (withAlternatives: boolean): Promise<Response> => {
    counter.count += 1;
    const body: Record<string, unknown> = { coordinates: coords };
    if (avoidPolygonRing) {
      body.options = {
        avoid_polygons: {
          type: 'Polygon',
          coordinates: [avoidPolygonRing],
        },
      };
    } else if (withAlternatives) {
      body.alternative_routes = {
        target_count: 3,
        share_factor: 0.6,
        weight_factor: 1.4,
      };
    }
    return fetch(ORS_URL, {
      method: 'POST',
      headers: {
        Authorization: ORS_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  };

  let res = await attempt(!avoidPolygonRing);
  if (!res.ok && !avoidPolygonRing) {
    await sleep(ORS_DELAY_MS);
    res = await attempt(false);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`ORS HTTP ${res.status}: ${text}`);
  }

  const data = (await res.json()) as {
    features?: Array<{
      geometry?: { coordinates?: LngLat[] };
      properties?: { summary?: { duration?: number; distance?: number } };
    }>;
  };

  const features = data.features ?? [];
  return features
    .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
    .slice(0, 3)
    .map((f) => ({
      durationSec: Math.max(30, Math.round(f.properties?.summary?.duration ?? 180)),
      distanceMeters: Math.max(50, Math.round(f.properties?.summary?.distance ?? 500)),
      geometry: f.geometry!.coordinates!,
    }));
}

async function fetchOsrmRoutes(
  from: Waypoint,
  to: Waypoint,
  counter: { count: number }
): Promise<RouteOption[]> {
  counter.count += 1;
  const url = `${OSRM_BASE}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=3`;
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OSRM HTTP ${res.status}: ${text}`);
  }
  const data = (await res.json()) as {
    code?: string;
    routes?: Array<{
      duration?: number;
      distance?: number;
      geometry?: { coordinates?: LngLat[] };
    }>;
  };
  if (data.code !== 'Ok' || !data.routes?.length) {
    throw new Error(`OSRM error: ${data.code ?? 'empty'}`);
  }

  return data.routes
    .filter((r) => r.geometry?.coordinates && r.geometry.coordinates.length >= 2)
    .slice(0, 3)
    .map((r) => ({
      durationSec: Math.max(30, Math.round(r.duration ?? 180)),
      distanceMeters: Math.max(50, Math.round(r.distance ?? 500)),
      geometry: r.geometry!.coordinates!,
    }));
}

function fallbackDirectRoute(from: Waypoint, to: Waypoint): RouteOption[] {
  const distKm = turf.distance(turf.point([from.lng, from.lat]), turf.point([to.lng, to.lat]), {
    units: 'kilometers',
  });
  const roadDistMeters = Math.max(150, Math.round(distKm * 1000 * 1.25));
  const durationSec = Math.max(60, Math.round((roadDistMeters / 1000 / 32) * 3600));
  return [
    {
      durationSec,
      distanceMeters: roadDistMeters,
      geometry: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
    },
  ];
}

function routeIntersectsPolygon(geometry: LngLat[], ring: LngLat[]): boolean {
  const line = turf.lineString(geometry);
  const poly = turf.polygon([ring]);
  return turf.booleanIntersects(line, poly);
}

async function prefetchWeather2024(): Promise<void> {
  console.log('[prefetch] Fetching Open-Meteo 2024-08-31..2024-09-02 rainfall archive...');
  const points: WeatherSamplePoint[] = [];
  let times: string[] = [];

  for (const pt of WEATHER_SAMPLE_POINTS) {
    const url =
      `https://archive-api.open-meteo.com/v1/archive` +
      `?latitude=${pt.lat}&longitude=${pt.lng}` +
      `&start_date=2024-08-31&end_date=2024-09-02` +
      `&hourly=precipitation&timezone=Asia%2FKolkata`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo archive HTTP ${res.status} for ${pt.id}`);
    }
    const data = (await res.json()) as {
      hourly?: { time?: string[]; precipitation?: Array<number | null> };
    };
    const rawTimes = data.hourly?.time ?? [];
    const rawPrecip = data.hourly?.precipitation ?? [];

    // Window: 2024-08-31T00:00 through 2024-09-02T00:00 IST (49 hourly entries)
    const endIdx = rawTimes.indexOf('2024-09-02T00:00');
    const sliceLen = endIdx >= 0 ? endIdx + 1 : Math.min(49, rawTimes.length);
    if (times.length === 0) {
      times = rawTimes.slice(0, sliceLen);
    }
    const hourlyPrecipitationMm = rawPrecip
      .slice(0, sliceLen)
      .map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0));

    points.push({
      id: pt.id,
      name: pt.name,
      lat: pt.lat,
      lng: pt.lng,
      hourlyPrecipitationMm,
    });
  }

  const snapshot: WeatherSnapshot = {
    source: 'Rainfall: Open-Meteo archive, 31 Aug - 2 Sep 2024',
    startIso: '2024-08-31T00:00+05:30',
    endIso: '2024-09-02T00:00+05:30',
    times,
    points,
  };

  await mkdir(path.dirname(WEATHER_OUTPUT_PATH), { recursive: true });
  await writeFile(WEATHER_OUTPUT_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  console.log(
    `[prefetch] Wrote ${WEATHER_OUTPUT_PATH} (${points.length} sample points, ${times.length} hours)`
  );
}

async function callGeminiFlash(prompt: string): Promise<string | null> {
  if (!GEMINI_KEY) return null;
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_KEY)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
      }),
    });
    if (!res.ok) {
      continue;
    }
    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (text) return text;
  }
  return null;
}

async function prefetchGeminiCache(): Promise<void> {
  const samplePeople = 300;
  const sampleUrgent = true;
  const sampleQty = computeDemandQuantity('Water', samplePeople, sampleUrgent);

  const gghWhyFallback =
    'GGH Vijayawada (Hospital, priority 0.60, ETA 16.5 min) outranked Benz Circle Staging Depot (Depot, priority 0.04, ETA 4.5 min).';

  const cache: GeminiCacheSnapshot = {
    generatedAt: new Date().toISOString(),
    model: 'gemini-2.5-flash',
    parsedOrders: {
      'singh nagar shelter, 300 people, urgent water': {
        siteId: 'site_singhnagar',
        siteName: 'Ajit Singh Nagar Relief Camp',
        item: 'Water',
        peopleCount: samplePeople,
        quantity: sampleQty,
        urgent: sampleUrgent,
        note: 'Singh Nagar shelter, 300 people, urgent water',
        source: 'cache',
      },
    },
    decisionWhys: {
      'site_ggh:Medkits': gghWhyFallback,
      'site_siddhartha:Medkits':
        'Siddhartha Medical Relief Ward (Hospital, priority 0.60) received priority medkit allocation.',
    },
    advisories: {
      low_confidence:
        'Multiple sites have similar scores or partial trip coverage. Review hazard clearance and ETA before releasing this truck.',
      high_risk:
        'Route passes within 300 m of an active flood or heavy-rain zone. Prefer the detour route if available.',
    },
  };

  if (GEMINI_KEY) {
    console.log('[prefetch] Caching Gemini Flash demo outputs with strict validation...');
    try {
      const parsedText = await callGeminiFlash(
        'Extract ONLY JSON {"site": string, "item": "Water"|"Medkits"|"Food"|"Blankets", "people": integer, "urgent": boolean} from: "Singh Nagar shelter, 300 people, urgent water". Do not compute or include quantity.'
      );
      if (parsedText) {
        const match = parsedText.match(/\{[\s\S]*\}/);
        if (match) {
          const validated = validateGeminiIntakePayload(JSON.parse(match[0]), INITIAL_SITES);
          if (validated) {
            cache.parsedOrders['singh nagar shelter, 300 people, urgent water'] = {
              siteId: validated.site.id,
              siteName: validated.site.name,
              item: validated.item,
              peopleCount: validated.people,
              quantity: computeDemandQuantity(validated.item, validated.people, validated.urgent),
              urgent: validated.urgent,
              note: 'Parsed via Gemini Flash (cached)',
              source: 'cache',
            };
          }
        }
      }

      const inputNums = [85, 16.5, 0.6, -19.5, 35, 4.5, 0.04, 2.1];
      const whyText = await callGeminiFlash(
        'Write one concise plain-English sentence explaining why the dispatcher selected GGH Vijayawada (Hospital, ETA 16.5 min, priority 0.60, 85 Medkits) over Benz Circle Staging Depot (Depot, ETA 4.5 min, priority 0.04, 35 Medkits). Use ONLY these numbers and the words "ETA" and "priority". Never use the word "cost". No em dashes.'
      );
      if (whyText && validateWhySentence(whyText, inputNums)) {
        cache.decisionWhys['site_ggh:Medkits'] = whyText.trim();
      } else {
        console.log(
          '[prefetch] Gemini why output failed strict number/word check; using verified template.'
        );
      }
    } catch (err) {
      console.warn(
        '[prefetch] Gemini cache call warning:',
        err instanceof Error ? err.message : String(err)
      );
    }
  } else {
    console.log('[prefetch] GEMINI_API_KEY not set; writing deterministic Gemini cache.');
  }

  await mkdir(path.dirname(GEMINI_OUTPUT_PATH), { recursive: true });
  await writeFile(GEMINI_OUTPUT_PATH, JSON.stringify(cache, null, 2), 'utf8');
  console.log(`[prefetch] Wrote ${GEMINI_OUTPUT_PATH}`);
}

async function main() {
  const filterIdx = process.argv.indexOf('--filter');
  const filterSubstr = filterIdx >= 0 ? (process.argv[filterIdx + 1] ?? '').trim() : '';
  const shapeIdx = process.argv.indexOf('--shape');
  const shapeOnlyId = shapeIdx >= 0 ? (process.argv[shapeIdx + 1] ?? '').trim() : '';
  const geminiOnly = process.argv.includes('--gemini-only');

  if (geminiOnly) {
    await prefetchGeminiCache();
    return;
  }

  const allJobs = buildPairJobs();
  const jobs = shapeOnlyId
    ? []
    : filterSubstr
      ? allJobs.filter((j) => j.key.includes(filterSubstr))
      : allJobs;
  const waypoints = buildWaypointLookup();
  const provider: 'ors' | 'osrm' = ORS_KEY ? 'ors' : 'osrm';
  const delayMs = provider === 'ors' ? ORS_DELAY_MS : OSRM_DELAY_MS;
  const counter = { count: 0 };

  const existing: RouteSnapshot | null =
    (filterSubstr || shapeOnlyId) && existsSync(ROUTES_OUTPUT_PATH)
      ? (JSON.parse(readFileSync(ROUTES_OUTPUT_PATH, 'utf8')) as RouteSnapshot)
      : null;

  console.log(
    `[prefetch] Provider: ${provider.toUpperCase()} (${jobs.length} base pairs${filterSubstr ? `, filter="${filterSubstr}"` : ''}${shapeOnlyId ? `, shape="${shapeOnlyId}"` : ''}).`
  );
  if (provider === 'osrm') {
    console.log(
      '[prefetch] Warning: ORS_API_KEY not set. Using OSRM fallback and skipping floodVariants.'
    );
  }

  const pairs: Record<string, RouteOption[]> = existing ? { ...existing.pairs } : {};

  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    try {
      const options =
        provider === 'ors'
          ? await fetchOrsRoutes(job.from, job.to, counter)
          : await fetchOsrmRoutes(job.from, job.to, counter);
      pairs[job.key] = options.length > 0 ? options : fallbackDirectRoute(job.from, job.to);
    } catch (err) {
      console.warn(
        `[prefetch] Warning for ${job.key}: ${err instanceof Error ? err.message : String(err)}. Using geometric fallback.`
      );
      pairs[job.key] = fallbackDirectRoute(job.from, job.to);
    }

    if ((i + 1) % 20 === 0 || i + 1 === jobs.length) {
      console.log(
        `[prefetch] Base progress: ${i + 1}/${jobs.length} pairs (${counter.count} requests)`
      );
    }

    if (i + 1 < jobs.length) {
      await sleep(delayMs);
    }
  }

  const floodVariants: Record<
    string,
    Record<string, RouteOption | 'blocked'>
  > = existing?.floodVariants ? { ...existing.floodVariants } : {};

  const shapesToProcess = shapeOnlyId
    ? SAVED_FLOOD_SHAPES.filter((s) => s.id === shapeOnlyId)
    : SAVED_FLOOD_SHAPES;

  if (provider === 'ors') {
    for (const shape of shapesToProcess) {
      floodVariants[shape.id] =
        filterSubstr && floodVariants[shape.id] ? { ...floodVariants[shape.id] } : {};
      const intersectingKeys: string[] = [];

      const jobsForFlood = shapeOnlyId ? allJobs : jobs;
      for (const job of jobsForFlood) {
        const options = pairs[job.key] ?? [];
        const anyIntersects = options.some((opt) =>
          routeIntersectsPolygon(opt.geometry, shape.polygon)
        );
        if (anyIntersects) {
          intersectingKeys.push(job.key);
        }
      }

      console.log(
        `[prefetch] Flood shape "${shape.name}" (${shape.id}) intersects ${intersectingKeys.length} route pairs.`
      );

      for (const pairKey of intersectingKeys) {
        const [fromId, toId] = pairKey.split('->');
        const fromWp = waypoints.get(fromId);
        const toWp = waypoints.get(toId);
        if (!fromWp || !toWp) continue;

        try {
          const altList = await fetchOrsRoutes(fromWp, toWp, counter, shape.polygon);
          const safeRoute = altList.find(
            (opt) => !routeIntersectsPolygon(opt.geometry, shape.polygon)
          );
          floodVariants[shape.id][pairKey] = safeRoute ?? 'blocked';
        } catch (err) {
          console.warn(
            `[prefetch] Flood variant ${shape.id}/${pairKey} blocked/error: ${err instanceof Error ? err.message : String(err)}`
          );
          floodVariants[shape.id][pairKey] = 'blocked';
        }

        await sleep(ORS_DELAY_MS);
      }
    }
  }

  const cumulativeRequests = (existing?.requestCount ?? 0) + counter.count;
  const snapshot: RouteSnapshot = {
    generatedAt: new Date().toISOString(),
    provider,
    requestCount: cumulativeRequests,
    pairs,
    ...(provider === 'ors' ? { floodVariants } : {}),
  };

  await mkdir(path.dirname(ROUTES_OUTPUT_PATH), { recursive: true });
  await writeFile(ROUTES_OUTPUT_PATH, JSON.stringify(snapshot), 'utf8');

  console.log(`[prefetch] Wrote ${ROUTES_OUTPUT_PATH}`);
  console.log(
    `[prefetch] Run requests: ${counter.count} | Cumulative snapshot requests: ${cumulativeRequests} (limit < 1,500)`
  );

  if (!filterSubstr && !shapeOnlyId) {
    await prefetchWeather2024();
    await prefetchGeminiCache();
  }
}

main().catch((err) => {
  console.error('[prefetch] Fatal error:', err);
  process.exit(1);
});
