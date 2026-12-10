import * as turf from '@turf/turf';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import { INITIAL_SITES, INITIAL_SUPPLIERS, INITIAL_TRUCKS } from '../../data/vijayawada';
import type {
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
} from '../../types/domain';
import { computeSiteValue } from '../cost';
import { makePairKey } from '../routeLookup';
import {
  pickBaselineRoute,
  stepBaselineTrucks,
  type BaselineMutableState,
  type BaselineTruck,
} from './baselineMovement';
import { computeRunMetrics } from './metrics';
import type { SingleRunResult } from './types';
import type { GeneratedVariation } from './variations';

function findBestBaselineChoice(
  state: BaselineMutableState,
  availableTrucks: BaselineTruck[],
  ord: ReliefOrder,
  site: ReliefSite,
  remNeed: number
) {
  let best: {
    truckIdx: number;
    truck: BaselineTruck;
    sup: RegionalSupplier;
    routeToSup: RouteOption;
    qty: number;
    etaSec: number;
  } | null = null;
  const avoid = state.policy === 'normal_dispatch';
  for (let ti = 0; ti < availableTrucks.length; ti += 1) {
    const tr = availableTrucks[ti];
    if (tr.abortedCooldown?.has(ord.id)) continue;
    for (const sup of state.suppliers) {
      const avail = sup.stock[ord.item];
      if (avail <= 0) continue;
      const toSup = pickBaselineRoute(
        state.snapshot,
        state.activeFloods,
        tr.currentLocationId,
        sup.id,
        { lat: tr.lat, lng: tr.lng },
        { lat: sup.lat, lng: sup.lng },
        avoid
      );
      const toSite = pickBaselineRoute(
        state.snapshot,
        state.activeFloods,
        sup.id,
        site.id,
        { lat: sup.lat, lng: sup.lng },
        { lat: site.lat, lng: site.lng },
        avoid
      );
      if (!toSup || !toSite) continue;
      const etaSec = toSup.durationSec + toSite.durationSec;
      if (!best || etaSec < best.etaSec) {
        best = {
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
  return best;
}

function dispatchBaselineOrders(state: BaselineMutableState, t: number): void {
  const { trucks, orders, sites, policy } = state;
  const idleTrucks = trucks.filter((tr) => tr.status === 'idle');
  const openOrders = orders.filter(
    (o) =>
      o.status !== 'delivered' &&
      o.status !== 'blocked' &&
      o.quantity - o.fulfilledQuantity - o.reservedQuantity > 0
  );
  if (idleTrucks.length === 0 || openOrders.length === 0) return;

  const sortedOrders = [...openOrders].sort((a, b) => {
    if (policy === 'normal_dispatch') return a.createdAtSimSec - b.createdAtSimSec;
    const siteA = sites.find((s) => s.id === a.siteId)!;
    const siteB = sites.find((s) => s.id === b.siteId)!;
    return (
      computeSiteValue(siteB.tier, siteB.vulnerable, b.item, (t - b.createdAtSimSec) / 60) -
      computeSiteValue(siteA.tier, siteA.vulnerable, a.item, (t - a.createdAtSimSec) / 60)
    );
  });

  const availableTrucks = [...idleTrucks];
  for (const ord of sortedOrders) {
    if (availableTrucks.length === 0) break;
    const site = sites.find((s) => s.id === ord.siteId)!;
    const remNeed = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if (remNeed <= 0) continue;
    const best = findBestBaselineChoice(state, availableTrucks, ord, site, remNeed);
    if (!best || best.qty <= 0) continue;

    availableTrucks.splice(best.truckIdx, 1);
    best.sup.stock[ord.item] -= best.qty;
    best.sup.reserved[ord.item] += best.qty;
    ord.reservedQuantity += best.qty;
    if (ord.fulfilledQuantity === 0) ord.status = 'reserved';
    ord.assignedTruckId = best.truck.id;
    ord.assignedSupplierId = best.sup.id;
    best.truck.status = 'en_route_supplier';
    best.truck.assignedSupplierId = best.sup.id;
    best.truck.legPenaltyApplied = false;
    best.truck.stops = [
      {
        orderId: ord.id,
        siteId: site.id,
        item: ord.item,
        quantity: best.qty,
        routeKey: makePairKey(best.sup.id, site.id),
        etaMinutes: Number((best.routeToSup.durationSec / 60).toFixed(1)),
      },
    ];
    best.truck.activeLeg = {
      kind: 'to_supplier',
      fromLabel: best.truck.name,
      toLabel: best.sup.name,
      targetId: best.sup.id,
      routeKey: makePairKey(best.truck.currentLocationId, best.sup.id),
      variantIndex: 0,
      geometry: best.routeToSup.geometry,
      totalDurationSec: best.routeToSup.durationSec,
      elapsedSec: 0,
      etaMinutes: Number((best.routeToSup.durationSec / 60).toFixed(1)),
    };
    state.totalDispatches += 1;
  }
}

function triggerBaselineDueRequests(
  state: BaselineMutableState,
  variation: GeneratedVariation,
  triggered: Set<string>,
  t: number
): void {
  for (const req of variation.requests) {
    if (req.triggerAtSimSec > t || triggered.has(req.id)) continue;
    triggered.add(req.id);
    const site = state.sites.find((s) => s.id === req.siteId);
    if (!site) continue;
    site.needs[req.item] += req.quantity;
    state.orders.push({
      id: `ord_${String(state.orders.length + 1).padStart(2, '0')}`,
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

/** Runs Baseline A (Normal Dispatch) or Baseline B (Greedy Priority) on a seeded variation. */
export function runBaselineVariation(
  policy: 'normal_dispatch' | 'greedy_priority',
  variation: GeneratedVariation,
  snapshot: RouteSnapshot,
  scenario?: ScenarioPack
): SingleRunResult {
  const floodShapes = scenario ? scenario.floodShapes : SAVED_FLOOD_SHAPES;
  const state: BaselineMutableState = {
    policy,
    snapshot,
    suppliers: (scenario ? scenario.suppliers : INITIAL_SUPPLIERS).map((s) => ({
      ...s,
      stock: { ...s.stock },
      reserved: { ...s.reserved },
      initialStock: { ...s.initialStock },
    })),
    sites: (scenario ? scenario.sites : INITIAL_SITES).map((s) => ({
      ...s,
      needs: { ...s.needs },
      delivered: { ...s.delivered },
    })),
    trucks: (scenario ? scenario.trucks : INITIAL_TRUCKS).map((t) => ({
      ...t,
      cargo: { ...t.cargo },
      stops: [],
      abortedCooldown: new Set<string>(),
    })),
    orders: [],
    activeFloods: [],
    wastedTrips: 0,
    floodDelayMinutes: 0,
    trucksCaughtInFlood: 0,
    totalDispatches: 0,
  };
  const triggered = new Set<string>();
  let shapeIdx = variation.startShapeIndex;
  let windowStartSec = variation.floodTimeSec;

  for (let t = 10; t <= 5400; t += 10) {
    triggerBaselineDueRequests(state, variation, triggered, t);
    if (state.activeFloods.length === 0 && t >= variation.floodTimeSec && floodShapes.length > 0) {
      const candidateShape = floodShapes[shapeIdx % floodShapes.length];
      const poly = turf.polygon([candidateShape.polygon]);
      const hits = state.trucks.some(
        (tr) =>
          (tr.status === 'en_route_supplier' || tr.status === 'en_route_site') &&
          tr.activeLeg &&
          turf.booleanIntersects(turf.lineString(tr.activeLeg.geometry), poly)
      );
      if (hits) {
        state.activeFloods.push({
          id: `bench_fl_${candidateShape.id}_${t}`,
          name: candidateShape.name,
          source: 'saved',
          shapeId: candidateShape.id,
          polygon: candidateShape.polygon,
          createdAtSimSec: t,
        });
      } else if (t - windowStartSec >= 600) {
        shapeIdx = (shapeIdx + 1) % floodShapes.length;
        windowStartSec = t;
      }
    }
    stepBaselineTrucks(state, t, 10);
    dispatchBaselineOrders(state, t);
  }

  return computeRunMetrics(
    state.orders,
    0,
    state.wastedTrips,
    state.floodDelayMinutes,
    state.trucksCaughtInFlood,
    state.totalDispatches,
    state.totalDispatches
  );
}
