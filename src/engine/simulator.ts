import {
  AUTONOMY_CONFIDENCE_THRESHOLD,
  LOADING_DURATION_SIM_SEC,
} from '../config/weights';
import {
  INITIAL_SITES,
  INITIAL_SUPPLIERS,
  INITIAL_TRUCKS,
  SCENARIO_REQUESTS,
} from '../data/vijayawada';
import type {
  AgentFeedEntry,
  DecisionAlternative,
  DecisionCard,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  SimulationState,
  StockMap,
  Truck,
} from '../types/domain';
import { computeConfidence, computeSiteValue, computeTripCost } from './cost';
import { solveHungarian } from './hungarian';
import {
  getRouteOption,
  hasCachedRoute,
  interpolateAlongGeometry,
  makePairKey,
} from './routeLookup';

function cloneStock(stock: StockMap): StockMap {
  return { ...stock };
}

function cloneSupplier(sup: RegionalSupplier): RegionalSupplier {
  return {
    ...sup,
    stock: cloneStock(sup.stock),
    reserved: cloneStock(sup.reserved),
    initialStock: cloneStock(sup.initialStock),
  };
}

function cloneSite(site: ReliefSite): ReliefSite {
  return {
    ...site,
    needs: cloneStock(site.needs),
    delivered: cloneStock(site.delivered),
  };
}

function cloneTruck(truck: Truck): Truck {
  return {
    ...truck,
    cargo: cloneStock(truck.cargo),
    stops: truck.stops.map((s) => ({ ...s })),
    activeLeg: truck.activeLeg
      ? {
          ...truck.activeLeg,
          geometry: truck.activeLeg.geometry.map((pt) => [pt[0], pt[1]]),
        }
      : null,
  };
}

export function formatSimTime(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createInitialSimulationState(): SimulationState {
  return {
    runState: 'idle',
    simTimeSec: 0,
    speedMultiplier: 1,
    suppliers: INITIAL_SUPPLIERS.map(cloneSupplier),
    sites: INITIAL_SITES.map(cloneSite),
    trucks: INITIAL_TRUCKS.map(cloneTruck),
    orders: [],
    triggeredRequestIds: [],
    decisions: [],
    feed: [],
    lastUpdateSimSec: 0,
    autonomousDispatches: 0,
    totalDispatches: 0,
  };
}

function totalCargo(cargo: StockMap): number {
  return cargo.Water + cargo.Medkits + cargo.Food + cargo.Blankets;
}

function findNodeCoords(
  nodeId: string,
  suppliers: RegionalSupplier[],
  sites: ReliefSite[],
  truck: Truck
): { lat: number; lng: number } {
  const sup = suppliers.find((s) => s.id === nodeId);
  if (sup) return { lat: sup.lat, lng: sup.lng };
  const site = sites.find((s) => s.id === nodeId);
  if (site) return { lat: site.lat, lng: site.lng };
  return { lat: truck.lat, lng: truck.lng };
}

interface CandidateTrip {
  truckIndex: number;
  orderIndex: number;
  supplier: RegionalSupplier;
  alt: DecisionAlternative;
  deliverableQty: number;
  plannedQty: number;
  toSupplierDurationSec: number;
  toSiteDurationSec: number;
}

function evaluateTruckOrderOption(
  truck: Truck,
  order: ReliefOrder,
  site: ReliefSite,
  suppliers: RegionalSupplier[],
  simTimeSec: number,
  snapshot: RouteSnapshot | null
): {
  bestSupplier: RegionalSupplier;
  alt: DecisionAlternative;
  deliverableQty: number;
  plannedQty: number;
  toSupplierDurationSec: number;
  toSiteDurationSec: number;
} | null {
  const remainingNeed = order.quantity - order.fulfilledQuantity - order.reservedQuantity;
  if (remainingNeed <= 0) return null;

  const plannedQty = Math.min(remainingNeed, truck.capacity);
  const waitingMinutes = Math.max(0, (simTimeSec - order.createdAtSimSec) / 60);
  const siteValue = computeSiteValue(site.tier, site.vulnerable, order.item, waitingMinutes);
  const truckCoords = findNodeCoords(truck.currentLocationId, suppliers, [site], truck);

  let best: {
    bestSupplier: RegionalSupplier;
    alt: DecisionAlternative;
    deliverableQty: number;
    plannedQty: number;
    toSupplierDurationSec: number;
    toSiteDurationSec: number;
  } | null = null;

  for (const sup of suppliers) {
    const avail = sup.stock[order.item];
    if (avail <= 0) continue;

    const deliverableQty = Math.min(remainingNeed, truck.capacity, avail);
    if (deliverableQty <= 0) continue;

    const legToSup = getRouteOption(
      snapshot,
      truck.currentLocationId,
      sup.id,
      truckCoords,
      { lat: sup.lat, lng: sup.lng },
      0
    );
    const legToSite = getRouteOption(
      snapshot,
      sup.id,
      site.id,
      { lat: sup.lat, lng: sup.lng },
      { lat: site.lat, lng: site.lng },
      0
    );

    const etaMinutes =
      (legToSup.option.durationSec + LOADING_DURATION_SIM_SEC + legToSite.option.durationSec) / 60;
    const riskPenaltyMinutes = 0; // Phase 1: baseline safe roads before hazard injection
    const cost = computeTripCost(etaMinutes, riskPenaltyMinutes, siteValue);

    const alt: DecisionAlternative = {
      orderId: order.id,
      siteId: site.id,
      siteName: site.name,
      siteTier: site.tier,
      supplierId: sup.id,
      supplierName: sup.name,
      item: order.item,
      quantity: deliverableQty,
      etaMinutes: Number(etaMinutes.toFixed(1)),
      riskPenaltyMinutes,
      siteValue: Number(siteValue.toFixed(3)),
      cost: Number(cost.toFixed(2)),
      reasonTag: `${site.tier} priority`,
    };

    if (!best || alt.cost < best.alt.cost) {
      best = {
        bestSupplier: sup,
        alt,
        deliverableQty,
        plannedQty,
        toSupplierDurationSec: legToSup.option.durationSec,
        toSiteDurationSec: legToSite.option.durationSec,
      };
    }
  }

  return best;
}

function buildDecisionWhyText(
  truck: Truck,
  chosen: DecisionAlternative,
  rejected: DecisionAlternative[],
  additionalStopsCount: number
): string {
  const stopSuffix =
    additionalStopsCount > 0 ? ` Added ${additionalStopsCount} follow-on stop(s) on same load.` : '';
  if (rejected.length === 0) {
    return `${truck.name} assigned to ${chosen.siteName} (${chosen.siteTier}) for ${chosen.quantity} ${chosen.item} from ${chosen.supplierName}: ETA ${chosen.etaMinutes.toFixed(1)} min, siteValue ${chosen.siteValue.toFixed(2)}, cost ${chosen.cost.toFixed(1)}.${stopSuffix}`;
  }
  const topRejected = rejected[0];
  return `${chosen.siteName} (${chosen.siteTier}, value ${chosen.siteValue.toFixed(2)}, ETA ${chosen.etaMinutes.toFixed(1)} min, cost ${chosen.cost.toFixed(1)}) outranked ${topRejected.siteName} (${topRejected.siteTier}, value ${topRejected.siteValue.toFixed(2)}, ETA ${topRejected.etaMinutes.toFixed(1)} min, cost ${topRejected.cost.toFixed(1)}).${stopSuffix}`;
}

export function stepSimulation(
  prevState: SimulationState,
  dtSimSeconds: number,
  snapshot: RouteSnapshot | null
): SimulationState {
  if (prevState.runState !== 'running') {
    return prevState;
  }

  const nextSimTime = prevState.simTimeSec + dtSimSeconds;
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const sites = prevState.sites.map(cloneSite);
  const trucks = prevState.trucks.map(cloneTruck);
  const orders: ReliefOrder[] = prevState.orders.map((o) => ({ ...o }));
  const triggeredRequestIds = [...prevState.triggeredRequestIds];
  const newDecisions: DecisionCard[] = [];
  const newFeed: AgentFeedEntry[] = [];
  let feedCounter = prevState.feed.length;
  let decisionCounter = prevState.decisions.length;
  let autonomousDispatches = prevState.autonomousDispatches;
  let totalDispatches = prevState.totalDispatches;

  const pushFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    feedCounter += 1;
    newFeed.push({
      id: `feed_${feedCounter}_${Math.round(nextSimTime)}`,
      simTimeSec: nextSimTime,
      agent,
      agentLabel,
      message,
    });
  };

  // 1. Trigger scheduled scenario requests
  for (const req of SCENARIO_REQUESTS) {
    if (req.triggerAtSimSec <= nextSimTime && !triggeredRequestIds.includes(req.id)) {
      triggeredRequestIds.push(req.id);
      const site = sites.find((s) => s.id === req.siteId);
      if (site) {
        site.needs[req.item] += req.quantity;
        const orderId = `ord_${String(orders.length + 1).padStart(2, '0')}`;
        orders.push({
          id: orderId,
          siteId: site.id,
          siteName: site.name,
          siteTier: site.tier,
          item: req.item,
          quantity: req.quantity,
          reservedQuantity: 0,
          fulfilledQuantity: 0,
          status: 'created',
          createdAtSimSec: nextSimTime,
          reservedAtSimSec: null,
          pickedUpAtSimSec: null,
          deliveredAtSimSec: null,
          assignedTruckId: null,
          assignedSupplierId: null,
        });
        pushFeed(
          'triage',
          'Supply & Triage',
          `New order ${orderId}: ${site.name} (${site.tier}) requests ${req.quantity} ${req.item}.`
        );
      }
    }
  }

  // 2. Advance moving / loading trucks
  for (const truck of trucks) {
    if (truck.status === 'en_route_supplier' && truck.activeLeg) {
      truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
      const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
      const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
      truck.lat = pos.lat;
      truck.lng = pos.lng;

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
    } else if (truck.status === 'loading') {
      truck.loadingRemainingSec -= dtSimSeconds;
      if (truck.loadingRemainingSec <= 0) {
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
        if (firstStop && sup) {
          const site = sites.find((s) => s.id === firstStop.siteId);
          if (site) {
            const leg = getRouteOption(
              snapshot,
              sup.id,
              site.id,
              { lat: sup.lat, lng: sup.lng },
              { lat: site.lat, lng: site.lng },
              0
            );
            truck.status = 'en_route_site';
            truck.activeLeg = {
              kind: 'to_site',
              fromLabel: sup.name,
              toLabel: site.name,
              targetId: site.id,
              routeKey: makePairKey(sup.id, site.id),
              variantIndex: leg.usedVariantIndex,
              geometry: leg.option.geometry,
              totalDurationSec: leg.option.durationSec,
              elapsedSec: 0,
              etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
            };
          } else {
            truck.status = 'idle';
          }
        } else {
          truck.status = 'idle';
        }
      }
    } else if (truck.status === 'en_route_site' && truck.activeLeg) {
      truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
      const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
      const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
      truck.lat = pos.lat;
      truck.lng = pos.lng;

      if (progress >= 1) {
        const currentStop = truck.stops.shift();
        const deliveredSite = currentStop
          ? sites.find((s) => s.id === currentStop.siteId)
          : undefined;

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
            } else {
              ord.status = 'partially_delivered';
            }
          }

          pushFeed(
            'dispatcher',
            'Dispatcher',
            `${truck.name} delivered ${deliveredQty} ${currentStop.item} to ${deliveredSite.name}.`
          );
        }

        // Continue to next stop if multi-stop, else park idle at current site
        const nextStop = truck.stops[0];
        if (nextStop && deliveredSite) {
          const nextSite = sites.find((s) => s.id === nextStop.siteId);
          if (nextSite) {
            const leg = getRouteOption(
              snapshot,
              deliveredSite.id,
              nextSite.id,
              { lat: deliveredSite.lat, lng: deliveredSite.lng },
              { lat: nextSite.lat, lng: nextSite.lng },
              0
            );
            truck.status = 'en_route_site';
            truck.activeLeg = {
              kind: 'to_site',
              fromLabel: deliveredSite.name,
              toLabel: nextSite.name,
              targetId: nextSite.id,
              routeKey: makePairKey(deliveredSite.id, nextSite.id),
              variantIndex: leg.usedVariantIndex,
              geometry: leg.option.geometry,
              totalDurationSec: leg.option.durationSec,
              elapsedSec: 0,
              etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
            };
          } else {
            truck.status = 'idle';
            truck.assignedSupplierId = null;
            truck.activeLeg = null;
          }
        } else {
          truck.status = 'idle';
          truck.assignedSupplierId = null;
          truck.activeLeg = null;
        }
      }
    }
  }

  // 3. Decision Engine v1: Round 1 Hungarian matching + Round 2+ multi-stop assignment
  const idleTruckIndices: number[] = [];
  trucks.forEach((t, idx) => {
    if (t.status === 'idle' && totalCargo(t.cargo) === 0) {
      idleTruckIndices.push(idx);
    }
  });

  const openOrderIndices: number[] = [];
  orders.forEach((o, idx) => {
    const unreserved = o.quantity - o.fulfilledQuantity - o.reservedQuantity;
    if (
      (o.status === 'created' ||
        o.status === 'partially_delivered' ||
        o.status === 'reserved' ||
        o.status === 'picked_up') &&
      unreserved > 0
    ) {
      openOrderIndices.push(idx);
    }
  });

  if (idleTruckIndices.length > 0 && openOrderIndices.length > 0) {
    const candidateLookup = new Map<string, CandidateTrip>();
    const costMatrix: number[][] = [];
    const truckAllOptions = new Map<number, CandidateTrip[]>();

    for (let r = 0; r < idleTruckIndices.length; r += 1) {
      const truckIdx = idleTruckIndices[r];
      const truck = trucks[truckIdx];
      const rowCosts: number[] = [];
      const rowOptions: CandidateTrip[] = [];

      for (let c = 0; c < openOrderIndices.length; c += 1) {
        const orderIdx = openOrderIndices[c];
        const order = orders[orderIdx];
        const site = sites.find((s) => s.id === order.siteId);
        if (!site) {
          rowCosts.push(Infinity);
          continue;
        }

        const evalResult = evaluateTruckOrderOption(
          truck,
          order,
          site,
          suppliers,
          nextSimTime,
          snapshot
        );
        if (!evalResult) {
          rowCosts.push(Infinity);
          continue;
        }

        const candidate: CandidateTrip = {
          truckIndex: truckIdx,
          orderIndex: orderIdx,
          supplier: evalResult.bestSupplier,
          alt: evalResult.alt,
          deliverableQty: evalResult.deliverableQty,
          plannedQty: evalResult.plannedQty,
          toSupplierDurationSec: evalResult.toSupplierDurationSec,
          toSiteDurationSec: evalResult.toSiteDurationSec,
        };
        candidateLookup.set(`${r}:${c}`, candidate);
        rowOptions.push(candidate);
        rowCosts.push(evalResult.alt.cost);
      }

      rowOptions.sort((a, b) => a.alt.cost - b.alt.cost);
      truckAllOptions.set(r, rowOptions);
      costMatrix.push(rowCosts);
    }

    const matched = solveHungarian(costMatrix);
    const claimedOrderIndices = new Set<number>();
    const assignedTrucks: Array<{
      truck: Truck;
      supplier: RegionalSupplier;
      primaryCandidate: CandidateTrip;
      allOptions: CandidateTrip[];
      remainingCap: number;
      lastSiteId: string;
      additionalStops: DecisionCard['additionalStops'];
    }> = [];

    // Apply Round 1 Hungarian matches and reserve supplier stock immediately
    for (const m of matched) {
      const candidate = candidateLookup.get(`${m.row}:${m.col}`);
      if (!candidate) continue;

      const truck = trucks[candidate.truckIndex];
      const order = orders[candidate.orderIndex];
      const sup = candidate.supplier;
      const avail = sup.stock[order.item];
      const reserveQty = Math.min(
        order.quantity - order.fulfilledQuantity - order.reservedQuantity,
        truck.capacity,
        avail
      );
      if (reserveQty <= 0) continue;

      sup.stock[order.item] -= reserveQty;
      sup.reserved[order.item] += reserveQty;
      order.reservedQuantity += reserveQty;
      if (order.fulfilledQuantity === 0) {
        order.status = 'reserved';
      } else {
        order.status = 'partially_delivered';
      }
      order.assignedTruckId = truck.id;
      order.assignedSupplierId = sup.id;
      if (order.reservedAtSimSec === null) {
        order.reservedAtSimSec = nextSimTime;
      }
      claimedOrderIndices.add(candidate.orderIndex);

      const site = sites.find((s) => s.id === order.siteId)!;
      const legToSup = getRouteOption(
        snapshot,
        truck.currentLocationId,
        sup.id,
        { lat: truck.lat, lng: truck.lng },
        { lat: sup.lat, lng: sup.lng },
        0
      );

      truck.status = 'en_route_supplier';
      truck.assignedSupplierId = sup.id;
      truck.stops = [
        {
          orderId: order.id,
          siteId: site.id,
          item: order.item,
          quantity: reserveQty,
          routeKey: makePairKey(sup.id, site.id),
          etaMinutes: Number((candidate.toSiteDurationSec / 60).toFixed(1)),
        },
      ];
      truck.activeLeg = {
        kind: 'to_supplier',
        fromLabel: truck.currentLocationId === truck.id ? truck.name : 'Current site',
        toLabel: sup.name,
        targetId: sup.id,
        routeKey: makePairKey(truck.currentLocationId, sup.id),
        variantIndex: legToSup.usedVariantIndex,
        geometry: legToSup.option.geometry,
        totalDurationSec: legToSup.option.durationSec,
        elapsedSec: 0,
        etaMinutes: Number((legToSup.option.durationSec / 60).toFixed(1)),
      };

      assignedTrucks.push({
        truck,
        supplier: sup,
        primaryCandidate: candidate,
        allOptions: truckAllOptions.get(m.row) ?? [],
        remainingCap: truck.capacity - reserveQty,
        lastSiteId: site.id,
        additionalStops: [],
      });
    }

    // Round 2+: Add extra stops from same supplier while capacity >= 20 & stock remain
    for (const item of assignedTrucks) {
      let guard = 0;
      while (item.remainingCap >= 20 && guard < 2) {
        guard += 1;
        let bestExtra: {
          orderIdx: number;
          order: ReliefOrder;
          site: ReliefSite;
          qty: number;
          etaMin: number;
          cost: number;
        } | null = null;

        for (const orderIdx of openOrderIndices) {
          if (claimedOrderIndices.has(orderIdx)) continue;
          const ord = orders[orderIdx];
          const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
          if (unreserved < 20) continue;

          const avail = item.supplier.stock[ord.item];
          if (avail < 20) continue;

          // Only chain multi-stop orders whose site->site leg is in the cached neighbor table
          if (!hasCachedRoute(snapshot, item.lastSiteId, ord.siteId)) continue;

          const lastSite = sites.find((s) => s.id === item.lastSiteId);
          const nextSite = sites.find((s) => s.id === ord.siteId);
          if (!lastSite || !nextSite) continue;

          const leg = getRouteOption(
            snapshot,
            lastSite.id,
            nextSite.id,
            { lat: lastSite.lat, lng: lastSite.lng },
            { lat: nextSite.lat, lng: nextSite.lng },
            0
          );

          const etaMin = leg.option.durationSec / 60;
          const waitMin = Math.max(0, (nextSimTime - ord.createdAtSimSec) / 60);
          const sv = computeSiteValue(nextSite.tier, nextSite.vulnerable, ord.item, waitMin);
          const incrementalCost = computeTripCost(etaMin, 0, sv);

          if (incrementalCost < 0 && (!bestExtra || incrementalCost < bestExtra.cost)) {
            const qty = Math.min(unreserved, item.remainingCap, avail);
            if (qty >= 20) {
              bestExtra = {
                orderIdx,
                order: ord,
                site: nextSite,
                qty,
                etaMin: Number(etaMin.toFixed(1)),
                cost: incrementalCost,
              };
            }
          }
        }

        if (!bestExtra) break;

        item.supplier.stock[bestExtra.order.item] -= bestExtra.qty;
        item.supplier.reserved[bestExtra.order.item] += bestExtra.qty;
        bestExtra.order.reservedQuantity += bestExtra.qty;
        bestExtra.order.status =
          bestExtra.order.fulfilledQuantity > 0 ? 'partially_delivered' : 'reserved';
        bestExtra.order.assignedTruckId = item.truck.id;
        bestExtra.order.assignedSupplierId = item.supplier.id;
        if (bestExtra.order.reservedAtSimSec === null) {
          bestExtra.order.reservedAtSimSec = nextSimTime;
        }
        claimedOrderIndices.add(bestExtra.orderIdx);

        item.truck.stops.push({
          orderId: bestExtra.order.id,
          siteId: bestExtra.site.id,
          item: bestExtra.order.item,
          quantity: bestExtra.qty,
          routeKey: makePairKey(item.lastSiteId, bestExtra.site.id),
          etaMinutes: bestExtra.etaMin,
        });
        item.additionalStops.push({
          siteName: bestExtra.site.name,
          item: bestExtra.order.item,
          quantity: bestExtra.qty,
          etaMinutes: bestExtra.etaMin,
        });
        item.remainingCap -= bestExtra.qty;
        item.lastSiteId = bestExtra.site.id;
      }

      // Emit Decision Card + Agent Feed lines
      const chosenAlt = item.primaryCandidate.alt;
      const unclaimedAlternatives = item.allOptions
        .filter((opt) => !claimedOrderIndices.has(opt.orderIndex))
        .slice(0, 3)
        .map((opt) => opt.alt);
      const rejected =
        unclaimedAlternatives.length > 0
          ? unclaimedAlternatives
          : item.allOptions
              .filter((opt) => opt.alt.orderId !== chosenAlt.orderId)
              .slice(0, 3)
              .map((opt) => opt.alt);

      const secondBestCost =
        unclaimedAlternatives.length > 0 ? unclaimedAlternatives[0].cost : null;
      const plannedQty = item.primaryCandidate.plannedQty;
      const reservedQty = chosenAlt.quantity;
      const stockCertainty = plannedQty > 0 ? Math.min(1, reservedQty / plannedQty) : 1;

      const confidence = computeConfidence({
        bestCost: chosenAlt.cost,
        secondBestCost,
        hazardClearance: 1.0,
        dataFreshness: 1.0,
        stockCertainty,
      });

      const autonomous = confidence.total >= AUTONOMY_CONFIDENCE_THRESHOLD;
      totalDispatches += 1;
      if (autonomous) autonomousDispatches += 1;

      decisionCounter += 1;
      const whyText = buildDecisionWhyText(
        item.truck,
        chosenAlt,
        rejected,
        item.additionalStops.length
      );

      newDecisions.push({
        id: `dec_${decisionCounter}`,
        simTimeSec: nextSimTime,
        truckId: item.truck.id,
        truckName: item.truck.name,
        chosen: chosenAlt,
        additionalStops: item.additionalStops,
        alternatives: rejected,
        confidence,
        autonomous,
        whyText,
      });

      pushFeed(
        'triage',
        'Supply & Triage',
        `${item.truck.name} -> ${chosenAlt.siteName} (${chosenAlt.siteTier}, ${chosenAlt.quantity} ${chosenAlt.item} reserved at ${chosenAlt.supplierName}, siteValue ${chosenAlt.siteValue.toFixed(2)}).`
      );
      pushFeed(
        'route',
        'Route Safety',
        `No active hazards (Phase 1). Cached road route, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
      );
      pushFeed(
        'dispatcher',
        'Dispatcher',
        `Dispatched ${item.truck.name} (cost ${chosenAlt.cost.toFixed(1)}, confidence ${confidence.total.toFixed(2)}) -> ${autonomous ? 'auto-approved' : 'flagged'}.`
      );
    }
  }

  return {
    ...prevState,
    simTimeSec: nextSimTime,
    suppliers,
    sites,
    trucks,
    orders,
    triggeredRequestIds,
    decisions: [...newDecisions.reverse(), ...prevState.decisions].slice(0, 40),
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, 80),
    lastUpdateSimSec: nextSimTime,
    autonomousDispatches,
    totalDispatches,
  };
}
