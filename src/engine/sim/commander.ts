import { InTickMessageBus } from '../../agents/bus';
import { DECISIONS_MAX_ENTRIES } from '../../config/weights';
import type {
  CommanderRequest,
  CommanderResolution,
  DecisionCard,
  RegionalSupplier,
  ReliefOrder,
  SimulationState,
  Truck,
} from '../../types/domain';
import { makePairKey } from '../routeLookup';
import { explainSafestAction } from './commanderExplain';
import { cloneSupplier, cloneTruck } from './state';

function releaseTruckStops(
  truck: Truck,
  sup: RegionalSupplier | undefined,
  orders: ReliefOrder[],
  rejectedCooldowns: string[],
  addCooldownForEachStop: boolean
): void {
  for (const stop of truck.stops) {
    if (addCooldownForEachStop) {
      const cdKey = `${truck.id}:${stop.orderId}`;
      if (!rejectedCooldowns.includes(cdKey)) rejectedCooldowns.push(cdKey);
    }
    if (sup) {
      const releaseQty = Math.min(stop.quantity, sup.reserved[stop.item]);
      sup.reserved[stop.item] -= releaseQty;
      sup.stock[stop.item] += releaseQty;
    }
    const ord = orders.find((o) => o.id === stop.orderId);
    if (ord) {
      ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
      if (ord.status !== 'blocked') {
        ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'created';
      }
      if (addCooldownForEachStop && ord.reservedQuantity === 0) {
        ord.assignedTruckId = null;
        ord.assignedSupplierId = null;
      }
    }
  }
  truck.stops = [];
  truck.assignedSupplierId = null;
  truck.activeLeg = null;
  truck.status = 'idle';
  truck.resumeStatus = undefined;
}

function applyRerouteSupplierSwitch(params: {
  req: CommanderRequest;
  truck: Truck;
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  rejectedCooldowns: string[];
}): {
  chosen: CommanderRequest['primaryOption'];
  toSupGeom: CommanderRequest['primaryGeometry'];
  toSupDur: number;
  toSupVar: number;
} | null {
  const { req, truck, suppliers, orders, rejectedCooldowns } = params;
  const alt = req.rerouteOption;
  if (!alt || !req.rerouteGeometry?.length || !req.rerouteToSupplierGeometry?.length) {
    return null;
  }
  const primarySup = suppliers.find((s) => s.id === req.primaryOption.supplierId);
  releaseTruckStops(truck, primarySup, orders, rejectedCooldowns, false);

  const altSup = suppliers.find((s) => s.id === alt.supplierId);
  const altOrd = orders.find((o) => o.id === alt.orderId);
  if (!altSup || !altOrd) return null;

  const remainingNeed = Math.max(
    0,
    altOrd.quantity - altOrd.fulfilledQuantity - altOrd.reservedQuantity
  );
  const reserveQty = Math.min(alt.quantity, altSup.stock[alt.item], remainingNeed, truck.capacity);
  if (reserveQty <= 0) return null;

  altSup.stock[alt.item] -= reserveQty;
  altSup.reserved[alt.item] += reserveQty;
  altOrd.reservedQuantity += reserveQty;
  altOrd.status = altOrd.fulfilledQuantity === 0 ? 'reserved' : 'partially_delivered';
  altOrd.assignedTruckId = truck.id;
  altOrd.assignedSupplierId = altSup.id;

  const toSiteDurSec = req.rerouteDurationSec ?? alt.etaMinutes * 60;
  truck.stops = [
    {
      orderId: altOrd.id,
      siteId: altOrd.siteId,
      item: altOrd.item,
      quantity: reserveQty,
      routeKey: makePairKey(altSup.id, altOrd.siteId),
      etaMinutes: Number((toSiteDurSec / 60).toFixed(1)),
    },
  ];
  return {
    chosen: { ...alt, quantity: reserveQty },
    toSupGeom: req.rerouteToSupplierGeometry,
    toSupDur:
      req.rerouteToSupplierDurationSec ?? req.toSupplierDurationSec ?? req.primaryDurationSec,
    toSupVar: req.rerouteToSupplierVariantIndex ?? 0,
  };
}

function recordResolvedDecision(params: {
  req: CommanderRequest;
  truck: Truck;
  chosen: CommanderRequest['primaryOption'];
  additionalStops: CommanderRequest['additionalStops'];
  useReroute: boolean;
  action: CommanderResolution;
  isTimeout: boolean;
  simTimeSec: number;
  newDecisions: DecisionCard[];
}): void {
  const {
    req,
    truck,
    chosen,
    additionalStops,
    useReroute,
    action,
    isTimeout,
    simTimeSec,
    newDecisions,
  } = params;
  newDecisions.unshift({
    id: `dec_${newDecisions.length + 1}`,
    simTimeSec,
    truckId: truck.id,
    truckName: truck.name,
    chosen,
    additionalStops: additionalStops.map((s) => ({
      siteName: s.siteName,
      item: s.item,
      quantity: s.quantity,
      etaMinutes: s.etaMinutes,
    })),
    alternatives: req.rerouteOption && !useReroute ? [req.rerouteOption] : [],
    confidence: req.confidence,
    autonomous: false,
    whyText: isTimeout
      ? `Auto-applied after 20 s timeout (${action}): ${truck.name} to ${chosen.siteName} (${chosen.quantity} ${chosen.item}, ETA ${chosen.etaMinutes.toFixed(1)} min).`
      : `Commander ${action}: ${truck.name} to ${chosen.siteName} (${chosen.quantity} ${chosen.item}, ETA ${chosen.etaMinutes.toFixed(1)} min).`,
  });
}

function resolveDispatchLegTarget(params: {
  req: CommanderRequest;
  truck: Truck;
  action: CommanderResolution;
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  rejectedCooldowns: string[];
}) {
  const { req, truck, action, suppliers, orders, rejectedCooldowns } = params;
  if (action === 'reroute') {
    const switched = applyRerouteSupplierSwitch({
      req,
      truck,
      suppliers,
      orders,
      rejectedCooldowns,
    });
    if (!switched) return null;
    return {
      ...switched,
      additionalStops: [] as CommanderRequest['additionalStops'],
      useReroute: true,
    };
  }
  return {
    chosen: req.primaryOption,
    toSupGeom: req.toSupplierGeometry ?? req.primaryGeometry,
    toSupDur: req.toSupplierDurationSec ?? req.primaryDurationSec,
    toSupVar: req.toSupplierVariantIndex ?? 0,
    additionalStops: req.additionalStops,
    useReroute: false,
  };
}

function handleDispatchModeResolution(params: {
  req: CommanderRequest;
  truck: Truck;
  action: CommanderResolution;
  isTimeout: boolean;
  simTimeSec: number;
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  rejectedCooldowns: string[];
  newDecisions: DecisionCard[];
}): number {
  const {
    req,
    truck,
    action,
    isTimeout,
    simTimeSec,
    suppliers,
    orders,
    rejectedCooldowns,
    newDecisions,
  } = params;
  const resolved =
    action === 'reject'
      ? null
      : resolveDispatchLegTarget({ req, truck, action, suppliers, orders, rejectedCooldowns });
  if (!resolved) {
    const sup = suppliers.find((s) => s.id === req.primaryOption.supplierId);
    releaseTruckStops(truck, sup, orders, rejectedCooldowns, true);
    return 0;
  }
  const { chosen, toSupGeom, toSupDur, toSupVar, additionalStops, useReroute } = resolved;
  const sup = suppliers.find((s) => s.id === chosen.supplierId);
  truck.status = 'en_route_supplier';
  truck.resumeStatus = undefined;
  truck.assignedSupplierId = chosen.supplierId;
  truck.activeLeg = {
    kind: 'to_supplier',
    fromLabel: truck.currentLocationId === truck.id ? truck.name : 'Current site',
    toLabel: sup?.name ?? chosen.supplierName,
    targetId: chosen.supplierId,
    routeKey: makePairKey(truck.currentLocationId, chosen.supplierId),
    variantIndex: toSupVar,
    geometry: toSupGeom,
    totalDurationSec: toSupDur,
    elapsedSec: 0,
    etaMinutes: Number((toSupDur / 60).toFixed(1)),
  };
  recordResolvedDecision({
    req,
    truck,
    chosen,
    additionalStops,
    useReroute,
    action,
    isTimeout,
    simTimeSec,
    newDecisions,
  });
  return 1;
}

function handleRerouteModeResolution(params: {
  req: CommanderRequest;
  truck: Truck;
  action: CommanderResolution;
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  rejectedCooldowns: string[];
}): { replanDelta: number; delayDeltaMin: number } {
  const { req, truck, action, suppliers, orders, rejectedCooldowns } = params;
  if (action === 'reroute' && req.rerouteOption && req.rerouteGeometry && truck.activeLeg) {
    const origRemMin = Math.max(
      0,
      (truck.activeLeg.totalDurationSec - truck.activeLeg.elapsedSec) / 60
    );
    const nextDurSec = req.rerouteDurationSec ?? truck.activeLeg.totalDurationSec;
    truck.activeLeg = {
      ...truck.activeLeg,
      geometry: req.rerouteGeometry,
      totalDurationSec: nextDurSec,
      variantIndex: req.rerouteVariantIndex ?? 99,
      elapsedSec: 0,
      etaMinutes: Number((nextDurSec / 60).toFixed(1)),
    };
    truck.status = truck.resumeStatus ?? 'en_route_site';
    truck.resumeStatus = undefined;
    return { replanDelta: 1, delayDeltaMin: Math.max(0, nextDurSec / 60 - origRemMin) };
  }
  if (action === 'approve') {
    truck.status = truck.resumeStatus ?? 'en_route_site';
    truck.resumeStatus = undefined;
    return { replanDelta: 0, delayDeltaMin: 0 };
  }
  const cdKey = `${truck.id}:${req.primaryOption.orderId}`;
  if (!rejectedCooldowns.includes(cdKey)) rejectedCooldowns.push(cdKey);
  if (truck.resumeStatus === 'en_route_supplier') {
    const sup = suppliers.find((s) => s.id === truck.assignedSupplierId);
    releaseTruckStops(truck, sup, orders, rejectedCooldowns, false);
  } else {
    truck.activeLeg = null;
    truck.status = 'idle';
    truck.resumeStatus = undefined;
  }
  return { replanDelta: 0, delayDeltaMin: 0 };
}

/** Resolves a queued Human Commander escalation request (approve, reroute, or reject). */
export function resolveCommanderRequest(
  prevState: SimulationState,
  requestId: string,
  action: CommanderResolution,
  isTimeout = false
): SimulationState {
  const req = prevState.commanderQueue.find((c) => c.id === requestId);
  if (!req) return prevState;

  const commanderQueue = prevState.commanderQueue.filter((c) => c.id !== requestId);
  const trucks = prevState.trucks.map(cloneTruck);
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const orders = prevState.orders.map((o) => ({ ...o }));
  const rejectedCooldowns = [...prevState.rejectedCooldowns];
  const truck = trucks.find((t) => t.id === req.truckId);
  const newDecisions = [...prevState.decisions];
  const bus = new InTickMessageBus();
  bus.publishEvent(
    'dispatcher',
    'Dispatcher',
    prevState.simTimeSec,
    isTimeout
      ? `Auto-applied after 20 s timeout (${action}) for ${req.truckName}: ${explainSafestAction(req)}.`
      : `Human Commander selected ${action.toUpperCase()} for ${req.truckName}.`
  );

  let totalDispatches = prevState.totalDispatches;
  let totalReplans = prevState.totalReplans;
  let floodDelayMinutes = prevState.floodDelayMinutes;

  if (truck && req.mode === 'dispatch') {
    totalDispatches += handleDispatchModeResolution({
      req,
      truck,
      action,
      isTimeout,
      simTimeSec: prevState.simTimeSec,
      suppliers,
      orders,
      rejectedCooldowns,
      newDecisions,
    });
  } else if (truck) {
    const res = handleRerouteModeResolution({
      req,
      truck,
      action,
      suppliers,
      orders,
      rejectedCooldowns,
    });
    totalReplans += res.replanDelta;
    floodDelayMinutes = Number((floodDelayMinutes + res.delayDeltaMin).toFixed(1));
  }

  return {
    ...prevState,
    commanderQueue,
    rejectedCooldowns,
    trucks,
    suppliers,
    orders,
    decisions: newDecisions.slice(0, DECISIONS_MAX_ENTRIES),
    feed: bus.toPrependedFeed(prevState.feed),
    totalDispatches,
    totalReplans,
    floodDelayMinutes,
  };
}

/** Ticks the head Human Commander request countdown and auto-applies its safest action at 0 s. */
export function tickCommanderQueue(prevState: SimulationState, dtWallSec: number): SimulationState {
  if (prevState.commanderQueue.length === 0) return prevState;
  const head = prevState.commanderQueue[0];
  const nextRemaining = Math.max(0, head.remainingWallSec - dtWallSec);
  if (nextRemaining <= 0) {
    return resolveCommanderRequest(prevState, head.id, head.safestAction, true);
  }
  return {
    ...prevState,
    commanderQueue: prevState.commanderQueue.map((item, idx) =>
      idx === 0 ? { ...item, remainingWallSec: nextRemaining } : item
    ),
  };
}
