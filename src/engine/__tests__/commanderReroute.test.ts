import { describe, expect, it } from 'vitest';
import type { CommanderRequest, LngLat, RouteOption } from '../../types/domain';
import {
  createInitialSimulationState,
  resolveCommanderRequest,
  tickCommanderQueue,
} from '../simulator';
import type { AssignedTruckPlan, CandidateTrip } from '../sim/candidateEval';
import { finalizeTruckDispatch } from '../sim/dispatchGate';

const ALT_TO_SUP_GEOM: LngLat[] = [
  [80.62, 16.5],
  [80.63, 16.51],
];
const ALT_TO_SITE_GEOM: LngLat[] = [
  [80.63, 16.51],
  [80.64, 16.52],
];
const PRIMARY_TO_SUP_GEOM: LngLat[] = [
  [80.68, 16.49],
  [80.67, 16.5],
];
const PRIMARY_TO_SITE_GEOM: LngLat[] = [
  [80.67, 16.5],
  [80.64, 16.52],
];

function buildSampleDispatchRequest(withRerouteGeometry: boolean): {
  state: ReturnType<typeof createInitialSimulationState>;
  req: CommanderRequest;
} {
  const state = createInitialSimulationState();
  const supPrimary = state.suppliers[0];
  const supAlt = state.suppliers[1];
  const truck = state.trucks[0];
  const site = state.sites[0];

  const ordPrimary = {
    id: 'ord_primary',
    siteId: site.id,
    siteName: site.name,
    siteTier: site.tier,
    item: 'Water' as const,
    quantity: 40,
    fulfilledQuantity: 0,
    reservedQuantity: 40,
    createdAtSimSec: 0,
    reservedAtSimSec: 10,
    pickedUpAtSimSec: null,
    deliveredAtSimSec: null,
    status: 'reserved' as const,
    assignedTruckId: truck.id,
    assignedSupplierId: supPrimary.id,
  };
  const ordAlt = {
    id: 'ord_alt',
    siteId: site.id,
    siteName: site.name,
    siteTier: site.tier,
    item: 'Water' as const,
    quantity: 30,
    fulfilledQuantity: 0,
    reservedQuantity: 0,
    createdAtSimSec: 0,
    reservedAtSimSec: null,
    pickedUpAtSimSec: null,
    deliveredAtSimSec: null,
    status: 'created' as const,
    assignedTruckId: null,
    assignedSupplierId: null,
  };
  state.orders = [ordPrimary, ordAlt];
  supPrimary.stock.Water -= 40;
  supPrimary.reserved.Water += 40;

  truck.status = 'holding';
  truck.resumeStatus = 'en_route_supplier';
  truck.assignedSupplierId = supPrimary.id;
  truck.stops = [
    {
      orderId: ordPrimary.id,
      siteId: site.id,
      item: 'Water',
      quantity: 40,
      routeKey: `${supPrimary.id}->${site.id}`,
      etaMinutes: 12,
    },
  ];

  const req: CommanderRequest = {
    id: 'cmd_test_1',
    createdAtSimSec: 10,
    remainingWallSec: 20,
    truckId: truck.id,
    truckName: truck.name,
    reason: 'Route crosses high-risk rainfall zone',
    mode: 'dispatch',
    confidence: {
      margin: 0.5,
      hazardClearance: 0.2,
      dataFreshness: 1,
      stockCertainty: 1,
      total: 0.62,
    },
    primaryOption: {
      orderId: ordPrimary.id,
      siteId: site.id,
      siteName: site.name,
      siteTier: site.tier,
      supplierId: supPrimary.id,
      supplierName: supPrimary.name,
      item: 'Water',
      quantity: 40,
      etaMinutes: 12,
      siteValue: 0.9,
      cost: 15,
      riskPenaltyMinutes: 18,
      reasonTag: 'high-risk',
    },
    rerouteOption: {
      orderId: ordAlt.id,
      siteId: site.id,
      siteName: site.name,
      siteTier: site.tier,
      supplierId: supAlt.id,
      supplierName: supAlt.name,
      item: 'Water',
      quantity: 30,
      etaMinutes: 15,
      siteValue: 0.9,
      cost: 16,
      riskPenaltyMinutes: 0,
      reasonTag: 'safe-reroute',
    },
    rerouteGeometry: withRerouteGeometry ? ALT_TO_SITE_GEOM : undefined,
    rerouteDurationSec: withRerouteGeometry ? 900 : undefined,
    rerouteVariantIndex: withRerouteGeometry ? 1 : undefined,
    rerouteToSupplierGeometry: withRerouteGeometry ? ALT_TO_SUP_GEOM : undefined,
    rerouteToSupplierDurationSec: withRerouteGeometry ? 420 : undefined,
    rerouteToSupplierVariantIndex: withRerouteGeometry ? 2 : undefined,
    primaryGeometry: PRIMARY_TO_SITE_GEOM,
    primaryDurationSec: 720,
    primaryVariantIndex: 0,
    toSupplierGeometry: PRIMARY_TO_SUP_GEOM,
    toSupplierDurationSec: 300,
    toSupplierVariantIndex: 0,
    additionalStops: [],
    safestAction: withRerouteGeometry ? 'reroute' : 'reject',
    advisoryText: 'High-risk route detected.',
  };
  state.commanderQueue = [req];
  return { state, req };
}

describe('Commander dispatch reroute', () => {
  it('(a) clicking Reroute changes supplier, geometry, and reservations to the alternate', () => {
    const { state, req } = buildSampleDispatchRequest(true);
    const primarySupId = req.primaryOption.supplierId;
    const altSupId = req.rerouteOption!.supplierId;
    const initPrimaryStock = state.suppliers.find((s) => s.id === primarySupId)!.stock.Water;
    const initAltStock = state.suppliers.find((s) => s.id === altSupId)!.stock.Water;

    const next = resolveCommanderRequest(state, req.id, 'reroute', false);
    const truck = next.trucks[0];
    const supPrimary = next.suppliers.find((s) => s.id === primarySupId)!;
    const supAlt = next.suppliers.find((s) => s.id === altSupId)!;

    expect(truck.status).toBe('en_route_supplier');
    expect(truck.assignedSupplierId).toBe(altSupId);
    expect(truck.activeLeg?.targetId).toBe(altSupId);
    expect(truck.activeLeg?.geometry).toEqual(ALT_TO_SUP_GEOM);
    expect(truck.activeLeg?.variantIndex).toBe(2);
    expect(truck.stops[0].orderId).toBe('ord_alt');
    expect(truck.stops[0].routeKey).toBe(`${altSupId}->${req.primaryOption.siteId}`);
    expect(supPrimary.reserved.Water).toBe(0);
    expect(supPrimary.stock.Water).toBe(initPrimaryStock + 40);
    expect(supAlt.reserved.Water).toBe(30);
    expect(supAlt.stock.Water).toBe(initAltStock - 30);
  });

  it('(b) timeout on a high-risk request with no safe alternate rejects and never dispatches the risky route', () => {
    const state = createInitialSimulationState();
    const sup = state.suppliers[0];
    const site = state.sites[0];
    const truck = state.trucks[0];
    const riskyOpt: RouteOption = {
      durationSec: 600,
      distanceMeters: 4000,
      geometry: PRIMARY_TO_SITE_GEOM,
    };
    const toSupOpt: RouteOption = {
      durationSec: 300,
      distanceMeters: 2000,
      geometry: PRIMARY_TO_SUP_GEOM,
    };

    const primaryCandidate: CandidateTrip = {
      truckIndex: 0,
      orderIndex: 0,
      supplier: sup,
      alt: {
        orderId: 'ord_risky',
        siteId: site.id,
        siteName: site.name,
        siteTier: site.tier,
        supplierId: sup.id,
        supplierName: sup.name,
        item: 'Water',
        quantity: 20,
        etaMinutes: 10,
        siteValue: 0.9,
        cost: 28,
        riskPenaltyMinutes: 18,
        reasonTag: 'high-risk',
      },
      deliverableQty: 20,
      plannedQty: 20,
      toSupplierRoute: { option: toSupOpt, variantIndex: 0 },
      toSiteRoute: { option: riskyOpt, variantIndex: 0 },
      hazardClearance: 0.2,
      crossesHighRiskZone: true,
    };

    const plan: AssignedTruckPlan = {
      truck,
      supplier: sup,
      primaryCandidate,
      allOptions: [primaryCandidate],
      remainingCap: truck.capacity - 20,
      lastSiteId: site.id,
      additionalStops: [],
    };
    state.orders = [
      {
        id: 'ord_risky',
        siteId: site.id,
        siteName: site.name,
        siteTier: site.tier,
        item: 'Water',
        quantity: 20,
        fulfilledQuantity: 0,
        reservedQuantity: 20,
        createdAtSimSec: 0,
        reservedAtSimSec: 10,
        pickedUpAtSimSec: null,
        deliveredAtSimSec: null,
        status: 'reserved',
        assignedTruckId: truck.id,
        assignedSupplierId: sup.id,
      },
    ];
    truck.stops = [
      {
        orderId: 'ord_risky',
        siteId: site.id,
        item: 'Water',
        quantity: 20,
        routeKey: `${sup.id}->${site.id}`,
        etaMinutes: 10,
      },
    ];
    sup.stock.Water -= 20;
    sup.reserved.Water += 20;

    finalizeTruckDispatch({
      item: plan,
      claimedOrderIndices: new Set([0]),
      nextSimTime: 10,
      lastWeatherPollSimSec: 0,
      activeFloods: [],
      weatherReadings: [],
      commanderQueue: state.commanderQueue,
      geminiCache: null,
      decisionCounter: 0,
      newDecisions: state.decisions,
      emitAgentEvent: () => undefined,
    });

    expect(state.commanderQueue).toHaveLength(1);
    expect(state.commanderQueue[0].safestAction).toBe('reject');

    const afterTimeout = tickCommanderQueue(state, 25);
    expect(afterTimeout.commanderQueue).toHaveLength(0);
    expect(afterTimeout.trucks[0].status).toBe('idle');
    expect(afterTimeout.trucks[0].activeLeg).toBeNull();
    expect(afterTimeout.totalDispatches).toBe(0);
  });

  it('(c) reroute with missing geometry falls back to reject, not primary', () => {
    const { state, req } = buildSampleDispatchRequest(false);
    expect(req.safestAction).toBe('reject');

    const next = resolveCommanderRequest(state, req.id, 'reroute', false);
    expect(next.trucks[0].status).toBe('idle');
    expect(next.trucks[0].activeLeg).toBeNull();
    expect(next.totalDispatches).toBe(0);
    expect(next.suppliers.find((s) => s.id === req.primaryOption.supplierId)!.reserved.Water).toBe(
      0
    );
  });
});
