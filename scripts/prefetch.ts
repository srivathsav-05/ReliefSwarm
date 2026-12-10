import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as turf from '@turf/turf';
import { INITIAL_SITES, INITIAL_SUPPLIERS, INITIAL_TRUCKS } from '../src/data/vijayawada.ts';
import type { LngLat, RouteOption, RouteSnapshot } from '../src/types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.resolve(__dirname, '../public/cache/routes.json');

const ORS_KEY = process.env.ORS_API_KEY?.trim() || '';
const ORS_URL = 'https://api.openrouteservice.org/v2/directions/driving-car/geojson';
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

// ~30 requests/min for ORS (2050 ms spacing), polite 350 ms spacing for OSRM fallback
const ORS_DELAY_MS = 2050;
const OSRM_DELAY_MS = 350;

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
  counter: { count: number }
): Promise<RouteOption[]> {
  const coords: LngLat[] = [
    [from.lng, from.lat],
    [to.lng, to.lat],
  ];

  const attempt = async (withAlternatives: boolean): Promise<Response> => {
    counter.count += 1;
    const body: Record<string, unknown> = { coordinates: coords };
    if (withAlternatives) {
      body.alternative_routes = {
        target_count: 3,
        share_factor: 0.6,
        weight_factor: 1.4,
      };
    }
    const res = await fetch(ORS_URL, {
      method: 'POST',
      headers: {
        Authorization: ORS_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return res;
  };

  let res = await attempt(true);
  if (!res.ok) {
    // Fallback to single route if alternative_routes fails for short/constrained pairs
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
  const distKm = turf.distance(
    turf.point([from.lng, from.lat]),
    turf.point([to.lng, to.lat]),
    { units: 'kilometers' }
  );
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

async function main() {
  const jobs = buildPairJobs();
  const provider: 'ors' | 'osrm' = ORS_KEY ? 'ors' : 'osrm';
  const delayMs = provider === 'ors' ? ORS_DELAY_MS : OSRM_DELAY_MS;
  const counter = { count: 0 };

  console.log(
    `[prefetch] Provider: ${provider.toUpperCase()} (${jobs.length} pairs).`
  );
  if (provider === 'osrm') {
    console.log(
      '[prefetch] Notice: ORS_API_KEY not set. Using OSRM fallback (flood-avoidance variants skipped in Phase 1).'
    );
  }

  const pairs: Record<string, RouteOption[]> = {};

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
      console.log(`[prefetch] Progress: ${i + 1}/${jobs.length} pairs (${counter.count} requests)`);
    }

    if (i + 1 < jobs.length) {
      await sleep(delayMs);
    }
  }

  const snapshot: RouteSnapshot = {
    generatedAt: new Date().toISOString(),
    provider,
    requestCount: counter.count,
    pairs,
  };

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(snapshot), 'utf8');

  console.log(`[prefetch] Wrote ${OUTPUT_PATH}`);
  console.log(`[prefetch] Total routing API requests: ${counter.count}`);
}

main().catch((err) => {
  console.error('[prefetch] Fatal error:', err);
  process.exit(1);
});
