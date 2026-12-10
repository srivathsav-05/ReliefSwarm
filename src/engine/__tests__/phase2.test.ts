import * as turf from '@turf/turf';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkAndRecordRateLimit, resetRateLimitersForTest } from '../../../lib/proxy/rateLimit';
import geminiCacheData from '../../../public/cache/gemini.json';
import routesSnapshotData from '../../../public/cache/routes.json';
import weatherSnapshotData from '../../../public/cache/weather_2024-08-31.json';
import { computeDemandQuantity } from '../../config/demand';
import { DEMO_FLOOD_SHAPE_ID, DEMO_FLOOD_TRIGGER_SIM_SEC } from '../../data/demoFlood';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import { INITIAL_SITES } from '../../data/vijayawada';
import type {
  ActiveFlood,
  GeminiCacheSnapshot,
  RouteSnapshot,
  SimulationState,
  WeatherSnapshot,
} from '../../types/domain';
import {
  parseOrderDeterministic,
  validateGeminiIntakePayload,
  validateWhySentence,
} from '../geminiClient';
import {
  addAdHocOrder,
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../simulator';
import { evaluateRouteHazards, rainMmToRisk } from '../weather';

describe('Phase 2 Weather & Hazard model', () => {
  it('maps mm/h rainfall to 0-1 risk across low, rising, and high bands', () => {
    expect(rainMmToRisk(0)).toBe(0);
    expect(rainMmToRisk(1)).toBeLessThan(0.2);
    expect(rainMmToRisk(6)).toBeGreaterThanOrEqual(0.2);
    expect(rainMmToRisk(6)).toBeLessThanOrEqual(0.75);
    expect(rainMmToRisk(15)).toBeGreaterThanOrEqual(0.75);
  });

  it('computes hazardClearance=0 and crossesHighRiskZone=true when route intersects flood', () => {
    const flood: ActiveFlood = {
      id: 'fl_test',
      name: SAVED_FLOOD_SHAPES[0].name,
      source: 'saved',
      shapeId: SAVED_FLOOD_SHAPES[0].id,
      polygon: SAVED_FLOOD_SHAPES[0].polygon,
      createdAtSimSec: 0,
    };
    const crossingGeom: Array<[number, number]> = [
      [80.635, 16.53],
      [80.648, 16.542],
    ];
    const assessment = evaluateRouteHazards(crossingGeom, [flood], []);
    expect(assessment.intersectsFlood).toBe(true);
    expect(assessment.hazardClearance).toBe(0);
    expect(assessment.crossesHighRiskZone).toBe(true);
  });
});

describe('Phase 2 Demand config & strict Gemini validation', () => {
  it('computes Water quantity = people * 0.15 can/person/day * 1.5 if urgent (300 -> 68 cans)', () => {
    expect(computeDemandQuantity('Water', 300, true)).toBe(68);
    expect(computeDemandQuantity('Water', 300, false)).toBe(45);

    const parsed = parseOrderDeterministic(
      'Singh Nagar shelter, 300 people, urgent water',
      INITIAL_SITES
    );
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.siteId).toBe('site_singhnagar');
    expect(parsed.item).toBe('Water');
    expect(parsed.peopleCount).toBe(300);
    expect(parsed.quantity).toBe(68);
    expect(parsed.urgent).toBe(true);

    const initial = createInitialSimulationState();
    const after = addAdHocOrder(initial, parsed);
    expect(after.orders).toHaveLength(1);
    expect(after.orders[0].quantity).toBe(68);
  });

  it('rejects invalid Gemini intake payloads and invalid why sentences', () => {
    expect(
      validateGeminiIntakePayload(
        { site: 'Atlantis Camp', item: 'Water', people: 300, urgent: true },
        INITIAL_SITES
      )
    ).toBeNull();
    expect(
      validateGeminiIntakePayload(
        { site: 'Singh Nagar', item: 'Fuel', people: 300, urgent: true },
        INITIAL_SITES
      )
    ).toBeNull();
    expect(
      validateGeminiIntakePayload(
        { site: 'Singh Nagar', item: 'Water', people: -5, urgent: true },
        INITIAL_SITES
      )
    ).toBeNull();

    expect(
      validateWhySentence(
        'GGH Vijayawada (priority 0.60, ETA 16.5 min) beat Benz Circle (priority 0.04, ETA 4.5 min).',
        [0.6, 16.5, 0.04, 4.5]
      )
    ).toBe(true);
    // Rejects invented numbers
    expect(
      validateWhySentence(
        'GGH Vijayawada (priority 0.60, ETA 99.0 min) beat Benz Circle.',
        [0.6, 16.5, 0.04, 4.5]
      )
    ).toBe(false);
    // Rejects plain word "cost"
    expect(
      validateWhySentence(
        'GGH Vijayawada had a higher delivery cost despite ETA 16.5 min.',
        [0.6, 16.5, 0.04, 4.5]
      )
    ).toBe(false);

    // Cached gemini.json passes validation too
    const geminiCache = geminiCacheData as unknown as GeminiCacheSnapshot;
    const cachedWhy = geminiCache.decisionWhys['site_ggh:Medkits'];
    expect(validateWhySentence(cachedWhy, [85, 16.5, 0.6, -19.5, 35, 4.5, 0.04, 2.1])).toBe(true);
  });
});

describe('Phase 2 Commander Queue & 20s timeout', () => {
  it('holds only the escalated truck, keeps other trucks moving, and auto-resolves after 20 s', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };

    state = stepSimulation(state, 5, snapshot, weather);
    state = stepSimulation(state, 15, snapshot, weather);

    if (state.commanderQueue.length === 0) {
      const moving = state.trucks.find((t) => t.activeLeg);
      expect(moving).toBeDefined();
      const midPt = moving!.activeLeg!.geometry[Math.floor(moving!.activeLeg!.geometry.length / 2)];
      const customFlood: ActiveFlood = {
        id: 'fl_custom',
        name: 'Test Flood',
        source: 'drawn',
        polygon: [
          [midPt[0] - 0.004, midPt[1] - 0.004],
          [midPt[0] + 0.004, midPt[1] - 0.004],
          [midPt[0] + 0.004, midPt[1] + 0.004],
          [midPt[0] - 0.004, midPt[1] + 0.004],
          [midPt[0] - 0.004, midPt[1] - 0.004],
        ],
        createdAtSimSec: state.simTimeSec,
      };
      state = applyInjectedFlood(state, customFlood, snapshot);
    }

    expect(state.commanderQueue.length).toBeGreaterThan(0);
    const heldTruckId = state.commanderQueue[0].truckId;
    const heldTruckBefore = state.trucks.find((t) => t.id === heldTruckId)!;
    expect(heldTruckBefore.status).toBe('holding');

    const otherTruckBefore = state.trucks.find(
      (t) =>
        t.id !== heldTruckId && (t.status === 'en_route_supplier' || t.status === 'en_route_site')
    );
    const prevLat = otherTruckBefore?.lat;
    const prevLng = otherTruckBefore?.lng;

    state = stepSimulation(state, 10, snapshot, weather);

    const heldTruckDuring = state.trucks.find((t) => t.id === heldTruckId)!;
    expect(heldTruckDuring.lat).toBe(heldTruckBefore.lat);
    expect(heldTruckDuring.lng).toBe(heldTruckBefore.lng);

    if (otherTruckBefore) {
      const otherTruckAfter = state.trucks.find((t) => t.id === otherTruckBefore.id)!;
      expect(otherTruckAfter.lat !== prevLat || otherTruckAfter.lng !== prevLng).toBe(true);
    }

    const initialQueueLen = state.commanderQueue.length;
    const prevAuto = state.autonomousDispatches;

    state = tickCommanderQueue(state, 20);
    expect(state.commanderQueue.length).toBe(initialQueueLen - 1);
    expect(state.autonomousDispatches).toBe(prevAuto);
    expect(state.feed.some((f) => f.message.includes('Auto-applied after 20 s timeout'))).toBe(
      true
    );
  });
});

describe('Phase 2 5-shape 2-hour flood safety & demoFlood', () => {
  it('replaces flood_krishna_bhavanipuram with >=10 intersecting routes and tracks cumulative requestCount', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const bhavCount = Object.keys(
      snapshot.floodVariants?.['flood_krishna_bhavanipuram'] ?? {}
    ).length;
    expect(bhavCount).toBeGreaterThanOrEqual(10);
    expect(snapshot.requestCount).toBeGreaterThanOrEqual(250);
  });

  it('demoFlood intersects a moving truck at DEMO_FLOOD_TRIGGER_SIM_SEC and produces a floodVariant reroute', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    const demoShape = SAVED_FLOOD_SHAPES.find((s) => s.id === DEMO_FLOOD_SHAPE_ID)!;

    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
    const steps = DEMO_FLOOD_TRIGGER_SIM_SEC / 10;
    for (let i = 0; i < steps; i += 1) {
      state = stepSimulation(state, 10, snapshot, weather);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    const flood: ActiveFlood = {
      id: `fl_${demoShape.id}`,
      name: demoShape.name,
      source: 'saved',
      shapeId: demoShape.id,
      polygon: demoShape.polygon,
      createdAtSimSec: state.simTimeSec,
    };
    const after = applyInjectedFlood(state, flood, snapshot);
    expect(after.totalReplans).toBeGreaterThan(state.totalReplans);
  });

  it('injects each of the 5 saved flood shapes at 30 s, runs 2 sim hours without Commander loop or trucks entering floods', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    const summaryRows: Array<Record<string, unknown>> = [];

    for (const shape of SAVED_FLOOD_SHAPES) {
      const floodPoly = turf.polygon([shape.polygon]);
      let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };

      // Run 720 steps of 10 s = 2 sim hours; inject flood at t = 30 s
      for (let step = 1; step <= 720; step += 1) {
        state = stepSimulation(state, 10, snapshot, weather);
        while (state.commanderQueue.length > 0) {
          state = tickCommanderQueue(state, 20);
        }

        if (step === 3) {
          const flood: ActiveFlood = {
            id: `fl_${shape.id}`,
            name: shape.name,
            source: 'saved',
            shapeId: shape.id,
            polygon: shape.polygon,
            createdAtSimSec: state.simTimeSec,
          };
          state = applyInjectedFlood(state, flood, snapshot);
          while (state.commanderQueue.length > 0) {
            state = tickCommanderQueue(state, 20);
          }
        }

        // Assert no truck is inside the active flood polygon after injection
        if (step >= 3) {
          for (const truck of state.trucks) {
            // Check only trucks actively dispatched after flood (or parked away from polygon)
            if (truck.status !== 'idle') {
              const inside = turf.booleanPointInPolygon(
                turf.point([truck.lng, truck.lat]),
                floodPoly
              );
              expect(inside).toBe(false);
            }
          }
        }
      }

      // Assert no endless Commander loop
      expect(state.totalDispatches).toBeLessThanOrEqual(60);

      // Verify any cut-off orders show blocked status with reason
      const blockedOrders = state.orders.filter((o) => o.status === 'blocked');
      for (const b of blockedOrders) {
        expect(b.blockedReason).toContain('cut off by');
      }

      const deliveredCount = state.orders.filter((o) => o.status === 'delivered').length;
      const autonomyPct =
        state.totalDispatches > 0
          ? Number(((state.autonomousDispatches / state.totalDispatches) * 100).toFixed(1))
          : 0;

      summaryRows.push({
        shape: shape.id,
        dispatches: state.totalDispatches,
        replans: state.totalReplans,
        blocked: blockedOrders.length,
        autonomyPct,
        delivered: `${deliveredCount}/${state.orders.length}`,
      });
    }

    console.table(summaryRows);
  });

  it('marks an order as blocked ("cut off by <flood name>") when all suppliers are cut off and unblocks when floods clear', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
    state = stepSimulation(state, 5, snapshot, weather);

    // Surround Benz Circle Staging Depot directly with an active flood cutting off all 3 suppliers
    const benzCutoff: ActiveFlood = {
      id: 'fl_cutoff_benz',
      name: 'Benz Total Inundation',
      source: 'drawn',
      polygon: [
        [80.653, 16.4965],
        [80.66, 16.4965],
        [80.66, 16.5025],
        [80.653, 16.5025],
        [80.653, 16.4965],
      ],
      createdAtSimSec: state.simTimeSec,
    };
    state = applyInjectedFlood(state, benzCutoff, snapshot);
    state = stepSimulation(state, 15, snapshot, weather);

    const benzOrder = state.orders.find((o) => o.siteId === 'site_benz');
    expect(benzOrder).toBeDefined();
    expect(benzOrder!.status).toBe('blocked');
    expect(benzOrder!.blockedReason).toBe('cut off by Benz Total Inundation');
  });
});

describe('Phase 2 Proxy Rate Limiting', () => {
  beforeEach(() => {
    resetRateLimitersForTest();
  });

  it('enforces per-IP 5/min and service caps returning HTTP 429', () => {
    for (let i = 0; i < 5; i += 1) {
      expect(checkAndRecordRateLimit('ors', '1.2.3.4', 1000).allowed).toBe(true);
    }
    const blockedIp = checkAndRecordRateLimit('ors', '1.2.3.4', 1000);
    expect(blockedIp.allowed).toBe(false);
    expect(blockedIp.status).toBe(429);

    for (let i = 0; i < 10; i += 1) {
      expect(checkAndRecordRateLimit('gemini', `10.0.0.${i}`, 2000).allowed).toBe(true);
    }
    const blockedGemini = checkAndRecordRateLimit('gemini', '10.0.0.99', 2000);
    expect(blockedGemini.allowed).toBe(false);
    expect(blockedGemini.status).toBe(429);
  });

  it('marks Benz Circle depot order as blocked when flood_benz_underpass covers it', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    const benzShape = SAVED_FLOOD_SHAPES.find((s) => s.id === 'flood_benz_underpass')!;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
    state = stepSimulation(state, 5, snapshot, weather);
    state = stepSimulation(state, 15, snapshot, weather);

    const flood: ActiveFlood = {
      id: 'fl_benz_cover',
      name: benzShape.name,
      source: 'saved',
      shapeId: benzShape.id,
      polygon: benzShape.polygon,
      createdAtSimSec: state.simTimeSec,
    };
    state = applyInjectedFlood(state, flood, snapshot);
    const benzOrder = state.orders.find((o) => o.siteId === 'site_benz');
    expect(benzOrder).toBeDefined();
    expect(benzOrder!.status).toBe('blocked');
    expect(benzOrder!.blockedReason).toContain(benzShape.name);
  });
});
