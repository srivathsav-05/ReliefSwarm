import * as turf from '@turf/turf';
import { LOADING_DURATION_SIM_SEC } from '../../config/weights';
import type {
  ActiveFlood,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  Truck,
} from '../../types/domain';
import { makePairKey } from '../routeLookup';
import { evaluateRouteHazards } from '../weather';

export type BaselineTruck = Truck & {
  legPenaltyApplied?: boolean;
  abortedCooldown?: Set<string>;
};

export interface BaselineMutableState {
  policy: 'normal_dispatch' | 'greedy_priority';
  snapshot: RouteSnapshot;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  trucks: BaselineTruck[];
  orders: ReliefOrder[];
  activeFloods: ActiveFlood[];
  wastedTrips: number;
  floodDelayMinutes: number;
  trucksCaughtInFlood: number;
  totalDispatches: number;
}

/** Selects a cached route option for Baseline A/B policies without changing original benchmark semantics. */
export function pickBaselineRoute(
  snapshot: RouteSnapshot,
  activeFloods: ActiveFlood[],
  fromId: string,
  toId: string,
  fromCoords: { lat: number; lng: number },
  toCoords: { lat: number; lng: number },
  avoidKnownBlocked: boolean
): RouteOption | null {
  if (fromId === toId) {
    return {
      durationSec: 15,
      distanceMeters: 0,
      geometry: [
        [fromCoords.lng, fromCoords.lat],
        [toCoords.lng, toCoords.lat],
      ],
    };
  }
  const key = makePairKey(fromId, toId);
  const opts = snapshot.pairs[key];
  if (!opts || opts.length === 0) return null;
  if (!avoidKnownBlocked || activeFloods.length === 0) return opts[0];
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
}

function advanceLoadingTruck(state: BaselineMutableState, truck: BaselineTruck): void {
  const { suppliers, sites, orders, activeFloods, snapshot, policy } = state;
  truck.loadingRemainingSec -= 10;
  if (truck.loadingRemainingSec > 0) return;
  const sup = suppliers.find((s) => s.id === truck.assignedSupplierId)!;
  const stop = truck.stops[0];
  const site = stop ? sites.find((s) => s.id === stop.siteId) : undefined;
  if (!stop || !sup || !site) {
    truck.status = 'idle';
    return;
  }
  const loadQty = Math.min(stop.quantity, sup.reserved[stop.item]);
  sup.reserved[stop.item] -= loadQty;
  truck.cargo[stop.item] += loadQty;
  const ord = orders.find((o) => o.id === stop.orderId);
  if (ord && ord.status === 'reserved') ord.status = 'picked_up';

  const routeOpt = pickBaselineRoute(
    snapshot,
    activeFloods,
    sup.id,
    site.id,
    { lat: sup.lat, lng: sup.lng },
    { lat: site.lat, lng: site.lng },
    policy === 'normal_dispatch'
  );
  if (!routeOpt) {
    sup.stock[stop.item] += loadQty;
    truck.cargo[stop.item] = 0;
    if (ord) {
      ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
      ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'blocked';
    }
    truck.abortedCooldown?.add(stop.orderId);
    truck.stops = [];
    truck.status = 'idle';
    state.wastedTrips += 1;
    return;
  }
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

function handleEnRouteSiteHazard(state: BaselineMutableState, truck: BaselineTruck): boolean {
  if (!truck.activeLeg || state.activeFloods.length === 0 || truck.legPenaltyApplied) return false;
  if (truck.activeLeg.elapsedSec < truck.activeLeg.totalDurationSec * 0.55) return false;

  const site = state.sites.find((s) => s.id === truck.activeLeg!.targetId);
  const siteInside =
    site &&
    state.activeFloods.some((fl) =>
      turf.booleanPointInPolygon(turf.point([site.lng, site.lat]), turf.polygon([fl.polygon]))
    );
  if (siteInside) {
    const stop = truck.stops.shift();
    if (stop) {
      truck.cargo[stop.item] = 0;
      const ord = state.orders.find((o) => o.id === stop.orderId);
      if (ord) {
        ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
        ord.status = 'blocked';
      }
    }
    truck.status = 'idle';
    truck.activeLeg = null;
    state.trucksCaughtInFlood += 1;
    state.floodDelayMinutes += 18;
    state.wastedTrips += 1;
    return true;
  }
  if (evaluateRouteHazards(truck.activeLeg.geometry, state.activeFloods, []).intersectsFlood) {
    truck.legPenaltyApplied = true;
    truck.activeLeg.totalDurationSec += 18 * 60;
    state.floodDelayMinutes += 18;
    state.trucksCaughtInFlood += 1;
    state.wastedTrips += 1;
  }
  return false;
}

function advanceEnRouteSiteTruck(
  state: BaselineMutableState,
  truck: BaselineTruck,
  t: number,
  dt: number
): void {
  if (!truck.activeLeg) return;
  truck.activeLeg.elapsedSec += dt;
  if (handleEnRouteSiteHazard(state, truck)) return;
  if (truck.activeLeg.elapsedSec < truck.activeLeg.totalDurationSec) return;

  const stop = truck.stops.shift();
  const site = stop ? state.sites.find((s) => s.id === stop.siteId) : undefined;
  if (stop && site) {
    truck.lat = site.lat;
    truck.lng = site.lng;
    truck.currentLocationId = site.id;
    const qty = Math.min(stop.quantity, truck.cargo[stop.item]);
    truck.cargo[stop.item] = 0;
    site.delivered[stop.item] += qty;
    const ord = state.orders.find((o) => o.id === stop.orderId);
    if (ord) {
      ord.fulfilledQuantity += qty;
      ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
      ord.status = ord.fulfilledQuantity >= ord.quantity ? 'delivered' : 'partially_delivered';
      if (ord.status === 'delivered') ord.deliveredAtSimSec = t;
    }
  }
  truck.status = 'idle';
  truck.activeLeg = null;
  truck.legPenaltyApplied = false;
}

/** Advances all trucks in a Baseline A/B benchmark run by dt simulation seconds. */
export function stepBaselineTrucks(state: BaselineMutableState, t: number, dt: number): void {
  const { trucks, suppliers, activeFloods } = state;
  for (const truck of trucks) {
    if (truck.status === 'en_route_supplier' && truck.activeLeg) {
      truck.activeLeg.elapsedSec += dt;
      if (
        activeFloods.length > 0 &&
        !truck.legPenaltyApplied &&
        truck.activeLeg.elapsedSec >= truck.activeLeg.totalDurationSec * 0.55 &&
        evaluateRouteHazards(truck.activeLeg.geometry, activeFloods, []).intersectsFlood
      ) {
        truck.legPenaltyApplied = true;
        truck.activeLeg.totalDurationSec += 18 * 60;
        state.floodDelayMinutes += 18;
        state.trucksCaughtInFlood += 1;
        state.wastedTrips += 1;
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
      advanceLoadingTruck(state, truck);
    } else if (truck.status === 'en_route_site' && truck.activeLeg) {
      advanceEnRouteSiteTruck(state, truck, t, dt);
    }
  }
}
