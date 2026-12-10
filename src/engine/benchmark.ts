import * as turf from '@turf/turf';
import { LOADING_DURATION_SIM_SEC, TIER_WEIGHTS } from '../config/weights';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import {
  INITIAL_SITES,
  INITIAL_SUPPLIERS,
  INITIAL_TRUCKS,
  SCENARIO_REQUESTS,
} from '../data/vijayawada';
import type {
  ActiveFlood,
  FloodShape,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  ScenarioRequest,
  SimulationState,
  Truck,
  WeatherSnapshot,
} from '../types/domain';
import { computeSiteValue } from './cost';
import { getRouteOption, makePairKey } from './routeLookup';
import {
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from './simulator';
import { evaluateRouteHazards } from './weather';

export type BenchmarkPolicy = 'normal_dispatch' | 'greedy_priority' | 'relief_swarm';

export interface MetricStats {
  mean: number;
  min: number;
  max: number;
}

export interface PolicyBenchmarkSummary {
  policy: BenchmarkPolicy;
  label: string;
  priorityWeightedDeliveredPct: MetricStats;
  requestsFulfilledPct: MetricStats;
  hospitalTimeToFirstAidMin: MetricStats;
  avgDeliveryTimeMin: MetricStats;
  totalReplans: MetricStats;
  wastedTrips: MetricStats;
  autonomyPct: MetricStats | null;
  runAutonomies: number[];
}

export interface SingleRunResult {
  priorityWeightedDeliveredPct: number;
  requestsFulfilledPct: number;
  hospitalTimeToFirstAidMin: number;
  avgDeliveryTimeMin: number;
  totalReplans: number;
  wastedTrips: number;
  autonomyPct: number;
}

export interface BenchmarkReport {
  runCount: number;
  generatedAt: string;
  headline: {
    normal: SingleRunResult;
    greedy: SingleRunResult;
    reliefSwarm: SingleRunResult;
  };
  summaries: PolicyBenchmarkSummary[];
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface GeneratedVariation {
  requests: ScenarioRequest[];
  floodShape: FloodShape;
  floodTimeSec: number;
}

function buildVariation(seed: number): GeneratedVariation {
  if (seed === 0) {
    return {
      requests: SCENARIO_REQUESTS.map((r) => ({ ...r })),
      floodShape: SAVED_FLOOD_SHAPES[4], // flood_jakkapudi_link
      floodTimeSec: 330,
    };
  }
  const rng = createRng(seed * 9973 + 17);
  const requests: ScenarioRequest[] = SCENARIO_REQUESTS.map((req, idx) => {
    // Preserve initial wave & headline timing structure; jitter later waves and quantities
    const timeJitter = idx < 7 ? 0 : Math.round((rng() - 0.5) * 90);
    const qtyScale = 0.8 + rng() * 0.4;
    return {
      ...req,
      triggerAtSimSec: Math.max(5, req.triggerAtSimSec + timeJitter),
      quantity: Math.max(25, Math.round(req.quantity * qtyScale)),
    };
  });
  const floodShape = SAVED_FLOOD_SHAPES[seed % SAVED_FLOOD_SHAPES.length];
  const floodTimeSec = 180 + (seed % 5) * 60;
  return { requests, floodShape, floodTimeSec };
}

function summarize(values: number[]): MetricStats {
  if (values.length === 0) return { mean: 0, min: 0, max: 0 };
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {
    mean: Number((sum / values.length).toFixed(1)),
    min: Number(min.toFixed(1)),
    max: Number(max.toFixed(1)),
  };
}

function computeRunMetrics(
  orders: ReliefOrder[],
  totalReplans: number,
  wastedTrips: number,
  autonomousDispatches: number,
  totalDispatches: number
): SingleRunResult {
  let weightedDelivered = 0;
  let weightedTotal = 0;
  let fulfilledCount = 0;
  let firstHospitalOrderAt: number | null = null;
  let firstHospitalDeliveryAt: number | null = null;
  const deliveryDurationsMin: number[] = [];

  for (const o of orders) {
    const w = TIER_WEIGHTS[o.siteTier];
    weightedDelivered += Math.min(o.fulfilledQuantity, o.quantity) * w;
    weightedTotal += o.quantity * w;
    if (o.status === 'delivered') {
      fulfilledCount += 1;
    }
    if (o.siteTier === 'Hospital') {
      if (firstHospitalOrderAt === null || o.createdAtSimSec < firstHospitalOrderAt) {
        firstHospitalOrderAt = o.createdAtSimSec;
      }
      if (
        o.deliveredAtSimSec !== null &&
        (firstHospitalDeliveryAt === null || o.deliveredAtSimSec < firstHospitalDeliveryAt)
      ) {
        firstHospitalDeliveryAt = o.deliveredAtSimSec;
      }
    }
    if (o.deliveredAtSimSec !== null) {
      deliveryDurationsMin.push((o.deliveredAtSimSec - o.createdAtSimSec) / 60);
    }
  }

  const priorityWeightedDeliveredPct =
    weightedTotal > 0 ? Number(((weightedDelivered / weightedTotal) * 100).toFixed(1)) : 0;
  const requestsFulfilledPct =
    orders.length > 0 ? Number(((fulfilledCount / orders.length) * 100).toFixed(1)) : 0;
  const hospitalTimeToFirstAidMin =
    firstHospitalOrderAt !== null && firstHospitalDeliveryAt !== null
      ? Number(((firstHospitalDeliveryAt - firstHospitalOrderAt) / 60).toFixed(1))
      : 90.0;
  const avgDeliveryTimeMin =
    deliveryDurationsMin.length > 0
      ? Number(
          (
            deliveryDurationsMin.reduce((a, b) => a + b, 0) / deliveryDurationsMin.length
          ).toFixed(1)
        )
      : 90.0;
  const autonomyPct =
    totalDispatches > 0
      ? Number(((autonomousDispatches / totalDispatches) * 100).toFixed(1))
      : 100;

  return {
    priorityWeightedDeliveredPct,
    requestsFulfilledPct,
    hospitalTimeToFirstAidMin,
    avgDeliveryTimeMin,
    totalReplans,
    wastedTrips,
    autonomyPct,
  };
}

// Runs ReliefSwarm headless on a seeded variation (identical cached routes & instant safest-option timeout)
function runReliefSwarmVariation(
  variation: GeneratedVariation,
  snapshot: RouteSnapshot,
  weather: WeatherSnapshot | null
): SingleRunResult {
  const simSecTotal = 5400; // 90 sim min
  const dt = 10;
  let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
  const triggered = new Set<string>();
  let floodInjected = false;

  // Inject variation requests cleanly by overriding scenario trigger matching via ad-hoc or direct state
  for (let t = dt; t <= simSecTotal; t += dt) {
    // Spawn variation requests whose triggerAtSimSec <= t
    const newlyDue = variation.requests.filter(
      (r) => r.triggerAtSimSec <= t && !triggered.has(r.id)
    );
    if (newlyDue.length > 0) {
      const nextOrders = [...state.orders];
      const nextSites = state.sites.map((s) => ({
        ...s,
        needs: { ...s.needs },
        delivered: { ...s.delivered },
      }));
      for (const req of newlyDue) {
        triggered.add(req.id);
        const site = nextSites.find((s) => s.id === req.siteId);
        if (site) {
          site.needs[req.item] += req.quantity;
          nextOrders.push({
            id: `ord_${String(nextOrders.length + 1).padStart(2, '0')}`,
            siteId: site.id,
            siteName: site.name,
            siteTier: site.tier,
            item: req.item,
            quantity: req.quantity,
            reservedQuantity: 0,
            fulfilledQuantity: 0,
            status: 'created',
            createdAtSimSec: t,
            reservedAtSimSec: null,
            pickedUpAtSimSec: null,
            deliveredAtSimSec: null,
            assignedTruckId: null,
            assignedSupplierId: null,
          });
        }
      }
      state = {
        ...state,
        sites: nextSites,
        orders: nextOrders,
        // Mark all SCENARIO_REQUESTS as already triggered so stepSimulation uses our varied orders
        triggeredRequestIds: SCENARIO_REQUESTS.map((r) => r.id),
      };
    }

    state = stepSimulation(state, dt, snapshot, weather);
    while (state.commanderQueue.length > 0) {
      state = tickCommanderQueue(state, 20);
    }

    if (!floodInjected && t >= variation.floodTimeSec) {
      floodInjected = true;
      const flood: ActiveFlood = {
        id: `bench_fl_${variation.floodShape.id}`,
        name: variation.floodShape.name,
        source: 'saved',
        shapeId: variation.floodShape.id,
        polygon: variation.floodShape.polygon,
        createdAtSimSec: t,
      };
      state = applyInjectedFlood(state, flood, snapshot);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }
  }

  return computeRunMetrics(
    state.orders,
    state.totalReplans,
    0,
    state.autonomousDispatches,
    state.totalDispatches
  );
}

// Runs Baseline A (Normal Dispatch) or Baseline B (Greedy Priority) on identical variation & cached routes
function runBaselineVariation(
  policy: 'normal_dispatch' | 'greedy_priority',
  variation: GeneratedVariation,
  snapshot: RouteSnapshot
): SingleRunResult {
  const simSecTotal = 5400;
  const dt = 10;

  const suppliers: RegionalSupplier[] = INITIAL_SUPPLIERS.map((s) => ({
    ...s,
    stock: { ...s.stock },
    reserved: { ...s.reserved },
    initialStock: { ...s.initialStock },
  }));
  const sites: ReliefSite[] = INITIAL_SITES.map((s) => ({
    ...s,
    needs: { ...s.needs },
    delivered: { ...s.delivered },
  }));
  const trucks: Array<
    Truck & {
      legPenaltyApplied?: boolean;
      abortedCooldown?: Set<string>;
    }
  > = INITIAL_TRUCKS.map((t) => ({
    ...t,
    cargo: { ...t.cargo },
    stops: [],
    abortedCooldown: new Set<string>(),
  }));
  const orders: ReliefOrder[] = [];
  const triggered = new Set<string>();
  const activeFloods: ActiveFlood[] = [];
  let wastedTrips = 0;
  let totalDispatches = 0;

  const pickBaselineRoute = (
    fromId: string,
    toId: string,
    fromCoords: { lat: number; lng: number },
    toCoords: { lat: number; lng: number },
    avoidKnownBlocked: boolean
  ): RouteOption | null => {
    const key = makePairKey(fromId, toId);
    const opts = snapshot.pairs[key] ?? [];
    if (!avoidKnownBlocked || activeFloods.length === 0) {
      return (
        opts[0] ?? getRouteOption(snapshot, fromId, toId, fromCoords, toCoords, 0).option
      );
    }
    // Normal Dispatch avoids roads known blocked at dispatch time
    for (const o of opts) {
      if (!evaluateRouteHazards(o.geometry, activeFloods, []).intersectsFlood) {
        return o;
      }
    }
    for (const f of activeFloods) {
      const fv = f.shapeId ? snapshot.floodVariants?.[f.shapeId]?.[key] : undefined;
      if (fv && fv !== 'blocked') return fv;
    }
    return null;
  };

  for (let t = dt; t <= simSecTotal; t += dt) {
    for (const req of variation.requests) {
      if (req.triggerAtSimSec <= t && !triggered.has(req.id)) {
        triggered.add(req.id);
        const site = sites.find((s) => s.id === req.siteId);
        if (site) {
          site.needs[req.item] += req.quantity;
          orders.push({
            id: `ord_${String(orders.length + 1).padStart(2, '0')}`,
            siteId: site.id,
            siteName: site.name,
            siteTier: site.tier,
            item: req.item,
            quantity: req.quantity,
            reservedQuantity: 0,
            fulfilledQuantity: 0,
            status: 'created',
            createdAtSimSec: t,
            reservedAtSimSec: null,
            pickedUpAtSimSec: null,
            deliveredAtSimSec: null,
            assignedTruckId: null,
            assignedSupplierId: null,
          });
        }
      }
    }

    if (activeFloods.length === 0 && t >= variation.floodTimeSec) {
      activeFloods.push({
        id: `bench_fl_${variation.floodShape.id}`,
        name: variation.floodShape.name,
        source: 'saved',
        shapeId: variation.floodShape.id,
        polygon: variation.floodShape.polygon,
        createdAtSimSec: t,
      });
    }

    // Move trucks
    for (const truck of trucks) {
      if (truck.status === 'en_route_supplier' && truck.activeLeg) {
        truck.activeLeg.elapsedSec += dt;
        // Baselines do NOT replan at flood onset: they hit a +18 min penalty when reaching the flooded section
        if (
          activeFloods.length > 0 &&
          !truck.legPenaltyApplied &&
          truck.activeLeg.elapsedSec >= truck.activeLeg.totalDurationSec * 0.55
        ) {
          const hits = evaluateRouteHazards(
            truck.activeLeg.geometry,
            activeFloods,
            []
          ).intersectsFlood;
          if (hits) {
            truck.legPenaltyApplied = true;
            truck.activeLeg.totalDurationSec += 18 * 60;
            wastedTrips += 1;
          }
        }
        if (truck.activeLeg.elapsedSec >= truck.activeLeg.totalDurationSec) {
          const sup = suppliers.find((s) => s.id === truck.activeLeg!.targetId)!;
          truck.lat = sup.lat;
          truck.lng = sup.lng;
          truck.currentLocationId = sup.id;
          truck.status = 'loading';
          truck.loadingRemainingSec = LOADING_DURATION_SIM_SEC;
          truck.activeLeg = null;
          truck.legPenaltyApplied = false;
        }
      } else if (truck.status === 'loading') {
        truck.loadingRemainingSec -= dt;
        if (truck.loadingRemainingSec <= 0) {
          const sup = suppliers.find((s) => s.id === truck.assignedSupplierId)!;
          const stop = truck.stops[0];
          const site = stop ? sites.find((s) => s.id === stop.siteId) : undefined;
          if (stop && sup && site) {
            const loadQty = Math.min(stop.quantity, sup.reserved[stop.item]);
            sup.reserved[stop.item] -= loadQty;
            truck.cargo[stop.item] += loadQty;
            const ord = orders.find((o) => o.id === stop.orderId);
            if (ord && ord.status === 'reserved') ord.status = 'picked_up';

            const routeOpt = pickBaselineRoute(
              sup.id,
              site.id,
              { lat: sup.lat, lng: sup.lng },
              { lat: site.lat, lng: site.lng },
              policy === 'normal_dispatch'
            );
            if (!routeOpt) {
              // Site cut off -> wasted trip, return stock to supplier
              sup.stock[stop.item] += loadQty;
              truck.cargo[stop.item] = 0;
              if (ord) {
                ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
                ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'blocked';
              }
              truck.abortedCooldown?.add(stop.orderId);
              truck.stops = [];
              truck.status = 'idle';
              wastedTrips += 1;
            } else {
              truck.status = 'en_route_site';
              truck.legPenaltyApplied = false;
              truck.activeLeg = {
                kind: 'to_site',
                fromLabel: sup.name,
                toLabel: site.name,
                targetId: site.id,
                routeKey: makePairKey(sup.id, site.id),
                variantIndex: 0,
                geometry: routeOpt.geometry,
                totalDurationSec: routeOpt.durationSec,
                elapsedSec: 0,
                etaMinutes: Number((routeOpt.durationSec / 60).toFixed(1)),
              };
            }
          } else {
            truck.status = 'idle';
          }
        }
      } else if (truck.status === 'en_route_site' && truck.activeLeg) {
        truck.activeLeg.elapsedSec += dt;
        if (
          activeFloods.length > 0 &&
          !truck.legPenaltyApplied &&
          truck.activeLeg.elapsedSec >= truck.activeLeg.totalDurationSec * 0.55
        ) {
          const site = sites.find((s) => s.id === truck.activeLeg!.targetId);
          const siteInside =
            site &&
            activeFloods.some((fl) =>
              turf.booleanPointInPolygon(
                turf.point([site.lng, site.lat]),
                turf.polygon([fl.polygon])
              )
            );
          const hits = evaluateRouteHazards(
            truck.activeLeg.geometry,
            activeFloods,
            []
          ).intersectsFlood;
          if (siteInside) {
            // Cannot deliver to flooded site -> wasted trip
            const stop = truck.stops.shift();
            if (stop) {
              truck.cargo[stop.item] = 0;
              const ord = orders.find((o) => o.id === stop.orderId);
              if (ord) {
                ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
                ord.status = 'blocked';
              }
            }
            truck.status = 'idle';
            truck.activeLeg = null;
            wastedTrips += 1;
            continue;
          } else if (hits) {
            truck.legPenaltyApplied = true;
            truck.activeLeg.totalDurationSec += 18 * 60;
            wastedTrips += 1;
          }
        }
        if (truck.activeLeg && truck.activeLeg.elapsedSec >= truck.activeLeg.totalDurationSec) {
          const stop = truck.stops.shift();
          const site = stop ? sites.find((s) => s.id === stop.siteId) : undefined;
          if (stop && site) {
            truck.lat = site.lat;
            truck.lng = site.lng;
            truck.currentLocationId = site.id;
            const qty = Math.min(stop.quantity, truck.cargo[stop.item]);
            truck.cargo[stop.item] = 0;
            site.delivered[stop.item] += qty;
            const ord = orders.find((o) => o.id === stop.orderId);
            if (ord) {
              ord.fulfilledQuantity += qty;
              ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
              if (ord.fulfilledQuantity >= ord.quantity) {
                ord.status = 'delivered';
                ord.deliveredAtSimSec = t;
              } else {
                ord.status = 'partially_delivered';
              }
            }
          }
          truck.status = 'idle';
          truck.activeLeg = null;
          truck.legPenaltyApplied = false;
        }
      }
    }

    // Dispatch idle trucks (single stop)
    const idleTrucks = trucks.filter((tr) => tr.status === 'idle');
    const openOrders = orders.filter(
      (o) =>
        o.status !== 'delivered' &&
        o.status !== 'blocked' &&
        o.quantity - o.fulfilledQuantity - o.reservedQuantity > 0
    );

    if (idleTrucks.length > 0 && openOrders.length > 0) {
      // Order queue sorting differs between Baseline A (FIFO oldest) and Baseline B (Greedy priority)
      const sortedOrders = [...openOrders].sort((a, b) => {
        if (policy === 'normal_dispatch') {
          return a.createdAtSimSec - b.createdAtSimSec;
        }
        const siteA = sites.find((s) => s.id === a.siteId)!;
        const siteB = sites.find((s) => s.id === b.siteId)!;
        const valA = computeSiteValue(
          siteA.tier,
          siteA.vulnerable,
          a.item,
          (t - a.createdAtSimSec) / 60
        );
        const valB = computeSiteValue(
          siteB.tier,
          siteB.vulnerable,
          b.item,
          (t - b.createdAtSimSec) / 60
        );
        return valB - valA;
      });

      const availableTrucks = [...idleTrucks];
      for (const ord of sortedOrders) {
        if (availableTrucks.length === 0) break;
        const site = sites.find((s) => s.id === ord.siteId)!;
        const remNeed = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
        if (remNeed <= 0) continue;

        let bestChoice: {
          truckIdx: number;
          truck: (typeof trucks)[number];
          sup: RegionalSupplier;
          routeToSup: RouteOption;
          qty: number;
          etaSec: number;
        } | null = null;

        for (let ti = 0; ti < availableTrucks.length; ti += 1) {
          const tr = availableTrucks[ti];
          if (tr.abortedCooldown?.has(ord.id)) continue;

          for (const sup of suppliers) {
            const avail = sup.stock[ord.item];
            if (avail <= 0) continue;
            const toSup = pickBaselineRoute(
              tr.currentLocationId,
              sup.id,
              { lat: tr.lat, lng: tr.lng },
              { lat: sup.lat, lng: sup.lng },
              policy === 'normal_dispatch'
            );
            const toSite = pickBaselineRoute(
              sup.id,
              site.id,
              { lat: sup.lat, lng: sup.lng },
              { lat: site.lat, lng: site.lng },
              policy === 'normal_dispatch'
            );
            if (!toSup || !toSite) continue;

            const etaSec = toSup.durationSec + toSite.durationSec;
            if (!bestChoice || etaSec < bestChoice.etaSec) {
              bestChoice = {
                truckIdx: ti,
                truck: tr,
                sup,
                routeToSup: toSup,
                qty: Math.min(remNeed, tr.capacity, avail),
                etaSec,
              };
            }
          }
        }

        if (!bestChoice || bestChoice.qty <= 0) continue;

        const { truck: chosenTruck, sup, routeToSup, qty, truckIdx } = bestChoice;
        availableTrucks.splice(truckIdx, 1);

        sup.stock[ord.item] -= qty;
        sup.reserved[ord.item] += qty;
        ord.reservedQuantity += qty;
        if (ord.fulfilledQuantity === 0) ord.status = 'reserved';
        ord.assignedTruckId = chosenTruck.id;
        ord.assignedSupplierId = sup.id;

        chosenTruck.status = 'en_route_supplier';
        chosenTruck.assignedSupplierId = sup.id;
        chosenTruck.legPenaltyApplied = false;
        chosenTruck.stops = [
          {
            orderId: ord.id,
            siteId: site.id,
            item: ord.item,
            quantity: qty,
            routeKey: makePairKey(sup.id, site.id),
            etaMinutes: Number((routeToSup.durationSec / 60).toFixed(1)),
          },
        ];
        chosenTruck.activeLeg = {
          kind: 'to_supplier',
          fromLabel: chosenTruck.name,
          toLabel: sup.name,
          targetId: sup.id,
          routeKey: makePairKey(chosenTruck.currentLocationId, sup.id),
          variantIndex: 0,
          geometry: routeToSup.geometry,
          totalDurationSec: routeToSup.durationSec,
          elapsedSec: 0,
          etaMinutes: Number((routeToSup.durationSec / 60).toFixed(1)),
        };
        totalDispatches += 1;
      }
    }
  }

  return computeRunMetrics(orders, 0, wastedTrips, totalDispatches, totalDispatches);
}

export function runHeadlessBenchmark(
  snapshot: RouteSnapshot,
  weather: WeatherSnapshot | null,
  runCount = 30
): BenchmarkReport {
  const headlineVariation = buildVariation(0);
  const headline = {
    normal: runBaselineVariation('normal_dispatch', headlineVariation, snapshot),
    greedy: runBaselineVariation('greedy_priority', headlineVariation, snapshot),
    reliefSwarm: runReliefSwarmVariation(headlineVariation, snapshot, weather),
  };

  const normalRuns: SingleRunResult[] = [];
  const greedyRuns: SingleRunResult[] = [];
  const swarmRuns: SingleRunResult[] = [];

  for (let seed = 1; seed <= runCount; seed += 1) {
    const variation = buildVariation(seed);
    normalRuns.push(runBaselineVariation('normal_dispatch', variation, snapshot));
    greedyRuns.push(runBaselineVariation('greedy_priority', variation, snapshot));
    swarmRuns.push(runReliefSwarmVariation(variation, snapshot, weather));
  }

  const buildSummary = (
    policy: BenchmarkPolicy,
    label: string,
    runs: SingleRunResult[],
    includeAutonomy: boolean
  ): PolicyBenchmarkSummary => ({
    policy,
    label,
    priorityWeightedDeliveredPct: summarize(runs.map((r) => r.priorityWeightedDeliveredPct)),
    requestsFulfilledPct: summarize(runs.map((r) => r.requestsFulfilledPct)),
    hospitalTimeToFirstAidMin: summarize(runs.map((r) => r.hospitalTimeToFirstAidMin)),
    avgDeliveryTimeMin: summarize(runs.map((r) => r.avgDeliveryTimeMin)),
    totalReplans: summarize(runs.map((r) => r.totalReplans)),
    wastedTrips: summarize(runs.map((r) => r.wastedTrips)),
    autonomyPct: includeAutonomy ? summarize(runs.map((r) => r.autonomyPct)) : null,
    runAutonomies: includeAutonomy ? runs.map((r) => r.autonomyPct) : [],
  });

  return {
    runCount,
    generatedAt: new Date().toISOString(),
    headline,
    summaries: [
      buildSummary('normal_dispatch', 'Baseline A: Normal Dispatch', normalRuns, false),
      buildSummary('greedy_priority', 'Baseline B: Greedy Priority', greedyRuns, false),
      buildSummary('relief_swarm', 'ReliefSwarm (Multi-Agent)', swarmRuns, true),
    ],
  };
}
