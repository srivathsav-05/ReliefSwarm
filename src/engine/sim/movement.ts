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

function findStopDestination(
  stop: Truck['stops'][number] | undefined,
  orders: ReliefOrder[],
  sites: ReliefSite[],
  suppliers: RegionalSupplier[]
): { id: string; name: string; lat: number; lng: number; isTransfer: boolean } | undefined {
  if (!stop) return undefined;
  const ord = orders.find((o) => o.id === stop.orderId);
  if (ord?.orderKind === 'supplier_transfer') {
    const sup = suppliers.find((s) => s.id === stop.siteId);
    return sup
      ? { id: sup.id, name: sup.name, lat: sup.lat, lng: sup.lng, isTransfer: true }
      : undefined;
  }
  const site = sites.find((s) => s.id === stop.siteId);
  return site
    ? { id: site.id, name: site.name, lat: site.lat, lng: site.lng, isTransfer: false }
    : undefined;
}

function selectStopLeg(
  snapshot: RouteSnapshot | null,
  from: { id: string; lat: number; lng: number },
  to: { id: string; lat: number; lng: number; isTransfer: boolean },
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
) {
  return (
    selectSafeRouteOption(
      snapshot,
      from.id,
      to.id,
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
      activeFloods,
      weatherReadings
    ) ??
    (to.isTransfer
      ? selectSafeRouteOption(
          null,
          from.id,
          to.id,
          { lat: from.lat, lng: from.lng },
          { lat: to.lat, lng: to.lng },
          activeFloods,
          weatherReadings
        )
      : null)
  );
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
  const site = sup ? findStopDestination(firstStop, orders, sites, suppliers) : undefined;
  const leg =
    sup && site ? selectStopLeg(snapshot, sup, site, activeFloods, weatherReadings) : null;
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

function applyDeliverySettlement(params: {
  truck: Truck;
  currentStop: Truck['stops'][number];
  deliveredDest: NonNullable<ReturnType<typeof findStopDestination>>;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  nextSimTime: number;
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}) {
  const {
    truck,
    currentStop,
    deliveredDest,
    suppliers,
    sites,
    orders,
    nextSimTime,
    emitAgentEvent,
  } = params;
  truck.lat = deliveredDest.lat;
  truck.lng = deliveredDest.lng;
  truck.currentLocationId = deliveredDest.id;
  const deliveredQty = Math.min(currentStop.quantity, truck.cargo[currentStop.item]);
  truck.cargo[currentStop.item] = Math.max(0, truck.cargo[currentStop.item] - deliveredQty);
  if (deliveredDest.isTransfer) {
    const destSup = suppliers.find((s) => s.id === deliveredDest.id);
    if (destSup) destSup.stock[currentStop.item] += deliveredQty;
  } else {
    const deliveredSite = sites.find((s) => s.id === deliveredDest.id);
    if (deliveredSite) {
      deliveredSite.delivered[currentStop.item] += deliveredQty;
      deliveredSite.needs[currentStop.item] = Math.max(
        0,
        deliveredSite.needs[currentStop.item] - deliveredQty
      );
    }
  }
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
  emitAgentEvent(
    'dispatcher',
    'Dispatcher',
    deliveredDest.isTransfer
      ? `${truck.name} completed transfer of ${deliveredQty} ${currentStop.item} to ${deliveredDest.name}.`
      : `${truck.name} delivered ${deliveredQty} ${currentStop.item} to ${deliveredDest.name}.`
  );
}

function settleSiteDelivery(params: {
  truck: Truck;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const {
    truck,
    suppliers,
    sites,
    orders,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
    emitAgentEvent,
  } = params;
  const currentStop = truck.stops.shift();
  const deliveredDest = findStopDestination(currentStop, orders, sites, suppliers);
  if (currentStop && deliveredDest) {
    applyDeliverySettlement({
      truck,
      currentStop,
      deliveredDest,
      suppliers,
      sites,
      orders,
      nextSimTime,
      emitAgentEvent,
    });
  }

  const nextStop = truck.stops[0];
  const nextSite = deliveredDest
    ? findStopDestination(nextStop, orders, sites, suppliers)
    : undefined;
  const leg =
    deliveredDest && nextSite
      ? selectStopLeg(snapshot, deliveredDest, nextSite, activeFloods, weatherReadings)
      : null;
  if (deliveredDest && nextSite && leg) {
    truck.status = 'en_route_site';
    truck.activeLeg = {
      kind: 'to_site',
      fromLabel: deliveredDest.name,
      toLabel: nextSite.name,
      targetId: nextSite.id,
      routeKey: makePairKey(deliveredDest.id, nextSite.id),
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
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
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
    emitAgentEvent,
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
          suppliers,
          sites,
          orders,
          nextSimTime,
          snapshot,
          activeFloods,
          weatherReadings,
          emitAgentEvent,
        });
      }
    }
  }
  return trucksCaughtDelta;
}
