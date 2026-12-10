import { DECISIONS_MAX_ENTRIES, FEED_MAX_ENTRIES } from '../../config/weights';
import type { AgentFeedEntry, CommanderResolution, SimulationState } from '../../types/domain';
import { makePairKey } from '../routeLookup';
import { cloneSupplier, cloneTruck } from './state';

/** Resolves a queued Human Commander escalation request (approve, reroute, or reject). */
export function resolveCommanderRequest(
  prevState: SimulationState,
  requestId: string,
  action: CommanderResolution,
  isTimeout = false
): SimulationState {
  const reqIdx = prevState.commanderQueue.findIndex((c) => c.id === requestId);
  if (reqIdx < 0) return prevState;

  const req = prevState.commanderQueue[reqIdx];
  const commanderQueue = prevState.commanderQueue.filter((c) => c.id !== requestId);
  const trucks = prevState.trucks.map(cloneTruck);
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const orders = prevState.orders.map((o) => ({ ...o }));
  const rejectedCooldowns = [...prevState.rejectedCooldowns];
  const truck = trucks.find((t) => t.id === req.truckId);

  let totalDispatches = prevState.totalDispatches;
  let totalReplans = prevState.totalReplans;
  let floodDelayMinutes = prevState.floodDelayMinutes;
  const newDecisions = [...prevState.decisions];
  const newFeed = [...prevState.feed];

  const addFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    newFeed.unshift({
      id: `feed_cmd_${newFeed.length + 1}_${Math.round(prevState.simTimeSec)}`,
      simTimeSec: prevState.simTimeSec,
      agent,
      agentLabel,
      message,
    });
  };

  if (isTimeout) {
    addFeed(
      'dispatcher',
      'Dispatcher',
      `Auto-applied after 20 s timeout (${action}) for ${req.truckName}.`
    );
  } else {
    addFeed(
      'dispatcher',
      'Dispatcher',
      `Human Commander selected ${action.toUpperCase()} for ${req.truckName}.`
    );
  }

  if (truck) {
    if (req.mode === 'dispatch') {
      if (action === 'reject') {
        const sup = suppliers.find((s) => s.id === req.primaryOption.supplierId);
        for (const stop of truck.stops) {
          const cdKey = `${truck.id}:${stop.orderId}`;
          if (!rejectedCooldowns.includes(cdKey)) {
            rejectedCooldowns.push(cdKey);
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
            if (ord.reservedQuantity === 0) {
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
      } else {
        const useReroute = action === 'reroute' && req.rerouteOption && req.rerouteGeometry;
        const chosen = useReroute ? req.rerouteOption! : req.primaryOption;
        const toSupGeom = req.toSupplierGeometry ?? req.primaryGeometry;
        const toSupDur = req.toSupplierDurationSec ?? req.primaryDurationSec;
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
          variantIndex: req.toSupplierVariantIndex ?? 0,
          geometry: toSupGeom,
          totalDurationSec: toSupDur,
          elapsedSec: 0,
          etaMinutes: Number((toSupDur / 60).toFixed(1)),
        };

        totalDispatches += 1;

        newDecisions.unshift({
          id: `dec_${newDecisions.length + 1}`,
          simTimeSec: prevState.simTimeSec,
          truckId: truck.id,
          truckName: truck.name,
          chosen,
          additionalStops: req.additionalStops.map((s) => ({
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
    } else {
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
        totalReplans += 1;
        floodDelayMinutes = Number(
          (floodDelayMinutes + Math.max(0, nextDurSec / 60 - origRemMin)).toFixed(1)
        );
      } else if (action === 'approve') {
        truck.status = truck.resumeStatus ?? 'en_route_site';
        truck.resumeStatus = undefined;
      } else {
        const cdKey = `${truck.id}:${req.primaryOption.orderId}`;
        if (!rejectedCooldowns.includes(cdKey)) {
          rejectedCooldowns.push(cdKey);
        }
        if (truck.resumeStatus === 'en_route_supplier') {
          const sup = suppliers.find((s) => s.id === truck.assignedSupplierId);
          for (const stop of truck.stops) {
            if (sup) {
              const rel = Math.min(stop.quantity, sup.reserved[stop.item]);
              sup.reserved[stop.item] -= rel;
              sup.stock[stop.item] += rel;
            }
            const ord = orders.find((o) => o.id === stop.orderId);
            if (ord) {
              ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
              if (ord.status !== 'blocked') {
                ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'created';
              }
            }
          }
          truck.stops = [];
          truck.assignedSupplierId = null;
        }
        truck.activeLeg = null;
        truck.status = 'idle';
        truck.resumeStatus = undefined;
      }
    }
  }

  return {
    ...prevState,
    commanderQueue,
    rejectedCooldowns,
    trucks,
    suppliers,
    orders,
    decisions: newDecisions.slice(0, DECISIONS_MAX_ENTRIES),
    feed: newFeed.slice(0, FEED_MAX_ENTRIES),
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

  const nextQueue = prevState.commanderQueue.map((item, idx) =>
    idx === 0 ? { ...item, remainingWallSec: Number(nextRemaining.toFixed(2)) } : item
  );

  return {
    ...prevState,
    commanderQueue: nextQueue,
  };
}
