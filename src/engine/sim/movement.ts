import { LOADING_DURATION_SIM_SEC } from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  Truck,
  WeatherHazardReading,
} from '../../types/domain';
import { interpolateAlongGeometry, makePairKey } from '../routeLookup';
import { isPointInAnyFlood, selectSafeRouteOption } from './routing';

function stepEnRouteSupplier(
  truck: Truck,
  suppliers: RegionalSupplier[],
  dtSimSeconds: number,
  activeFloods: ActiveFlood[]
): number {
  if (!truck.activeLeg) return 0;
  const wasInside = isPointInAnyFlood(truck.lat, truck.lng, activeFloods);
  truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
  const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
  const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
  truck.lat = pos.lat;
  truck.lng = pos.lng;
  const caught = !wasInside && isPointInAnyFlood(truck.lat, truck.lng, activeFloods) ? 1 : 0;

  if (progress >= 1) {
    const sup = suppliers.find((s) => s.id === truck.activeLeg!.targetId);
    if (sup) {
      truck.lat = sup.lat;
      truck.lng = sup.lng;
      truck.currentLocationId = sup.id;
    }
    truck.status = 'loading';
    truck.loadingRemainingSec = LOADING_DURATION_SIM_SEC;
    truck.activeLeg = null;
  }
  return caught;
}

function stepLoadingTruck(params: {
  truck: Truck;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  dtSimSeconds: number;
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
}): void {
  const {
    truck,
    suppliers,
    sites,
    orders,
    dtSimSeconds,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
  } = params;
  truck.loadingRemainingSec -= dtSimSeconds;
  if (truck.loadingRemainingSec > 0) return;

  const sup = suppliers.find((s) => s.id === truck.assignedSupplierId);
  if (sup) {
    for (const stop of truck.stops) {
      const ord = orders.find((o) => o.id === stop.orderId);
      const loadQty = Math.min(stop.quantity, sup.reserved[stop.item]);
      sup.reserved[stop.item] = Math.max(0, sup.reserved[stop.item] - loadQty);
      truck.cargo[stop.item] += loadQty;
      if (ord && ord.status === 'reserved') {
        ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'picked_up';
        ord.pickedUpAtSimSec = nextSimTime;
      }
    }
  }

  const firstStop = truck.stops[0];
  const site = firstStop && sup ? sites.find((s) => s.id === firstStop.siteId) : undefined;
  const leg =
    sup && site
      ? selectSafeRouteOption(
          snapshot,
          sup.id,
          site.id,
          { lat: sup.lat, lng: sup.lng },
          { lat: site.lat, lng: site.lng },
          activeFloods,
          weatherReadings
        )
      : null;
  if (sup && site && leg) {
    truck.status = 'en_route_site';
    truck.activeLeg = {
      kind: 'to_site',
      fromLabel: sup.name,
      toLabel: site.name,
      targetId: site.id,
      routeKey: makePairKey(sup.id, site.id),
      variantIndex: leg.variantIndex,
      geometry: leg.option.geometry,
      totalDurationSec: leg.option.durationSec,
      elapsedSec: 0,
      etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
    };
    return;
  }
  truck.status = 'idle';
}

function settleSiteDelivery(params: {
  truck: Truck;
  sites: ReliefSite[];
  orders: ReliefOrder[];
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const { truck, sites, orders, nextSimTime, snapshot, activeFloods, weatherReadings, pushFeed } =
    params;
  const currentStop = truck.stops.shift();
  const deliveredSite = currentStop ? sites.find((s) => s.id === currentStop.siteId) : undefined;
  if (currentStop && deliveredSite) {
    truck.lat = deliveredSite.lat;
    truck.lng = deliveredSite.lng;
    truck.currentLocationId = deliveredSite.id;
    const deliveredQty = Math.min(currentStop.quantity, truck.cargo[currentStop.item]);
    truck.cargo[currentStop.item] = Math.max(0, truck.cargo[currentStop.item] - deliveredQty);
    deliveredSite.delivered[currentStop.item] += deliveredQty;
    deliveredSite.needs[currentStop.item] = Math.max(
      0,
      deliveredSite.needs[currentStop.item] - deliveredQty
    );
    truck.deliveriesCompleted += 1;

    const ord = orders.find((o) => o.id === currentStop.orderId);
    if (ord) {
      ord.fulfilledQuantity += deliveredQty;
      ord.reservedQuantity = Math.max(0, ord.reservedQuantity - currentStop.quantity);
      if (ord.fulfilledQuantity >= ord.quantity) {
        ord.status = 'delivered';
        ord.deliveredAtSimSec = nextSimTime;
      } else if (ord.status !== 'blocked') {
        ord.status = 'partially_delivered';
      }
    }
    pushFeed(
      'dispatcher',
      'Dispatcher',
      `${truck.name} delivered ${deliveredQty} ${currentStop.item} to ${deliveredSite.name}.`
    );
  }

  const nextStop = truck.stops[0];
  const nextSite =
    nextStop && deliveredSite ? sites.find((s) => s.id === nextStop.siteId) : undefined;
  const leg =
    deliveredSite && nextSite
      ? selectSafeRouteOption(
          snapshot,
          deliveredSite.id,
          nextSite.id,
          { lat: deliveredSite.lat, lng: deliveredSite.lng },
          { lat: nextSite.lat, lng: nextSite.lng },
          activeFloods,
          weatherReadings
        )
      : null;
  if (deliveredSite && nextSite && leg) {
    truck.status = 'en_route_site';
    truck.activeLeg = {
      kind: 'to_site',
      fromLabel: deliveredSite.name,
      toLabel: nextSite.name,
      targetId: nextSite.id,
      routeKey: makePairKey(deliveredSite.id, nextSite.id),
      variantIndex: leg.variantIndex,
      geometry: leg.option.geometry,
      totalDurationSec: leg.option.durationSec,
      elapsedSec: 0,
      etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
    };
    return;
  }
  truck.status = 'idle';
  truck.assignedSupplierId = null;
  truck.activeLeg = null;
}

/** Advances moving and loading trucks along their cached road geometries and settles deliveries. */
export function advanceTrucks(params: {
  trucks: Truck[];
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  dtSimSeconds: number;
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): number {
  const {
    trucks,
    suppliers,
    sites,
    orders,
    dtSimSeconds,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
    pushFeed,
  } = params;
  let trucksCaughtDelta = 0;

  for (const truck of trucks) {
    if (truck.status === 'holding') continue;
    if (truck.status === 'en_route_supplier' && truck.activeLeg) {
      trucksCaughtDelta += stepEnRouteSupplier(truck, suppliers, dtSimSeconds, activeFloods);
    } else if (truck.status === 'loading') {
      stepLoadingTruck({
        truck,
        suppliers,
        sites,
        orders,
        dtSimSeconds,
        nextSimTime,
        snapshot,
        activeFloods,
        weatherReadings,
      });
    } else if (truck.status === 'en_route_site' && truck.activeLeg) {
      const wasInside = isPointInAnyFlood(truck.lat, truck.lng, activeFloods);
      truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
      const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
      const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
      truck.lat = pos.lat;
      truck.lng = pos.lng;
      if (!wasInside && isPointInAnyFlood(truck.lat, truck.lng, activeFloods)) {
        trucksCaughtDelta += 1;
      }
      if (progress >= 1) {
        settleSiteDelivery({
          truck,
          sites,
          orders,
          nextSimTime,
          snapshot,
          activeFloods,
          weatherReadings,
          pushFeed,
        });
      }
    }
  }
  return trucksCaughtDelta;
}
