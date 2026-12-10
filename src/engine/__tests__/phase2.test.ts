import { beforeEach, describe, expect, it } from 'vitest';
import { checkAndRecordRateLimit, resetRateLimitersForTest } from '../../../lib/proxy/rateLimit';
import routesSnapshotData from '../../../public/cache/routes.json';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import { INITIAL_SITES } from '../../data/vijayawada';
import type { ActiveFlood, RouteSnapshot, SimulationState } from '../../types/domain';
import { parseOrderDeterministic } from '../geminiClient';
import {
  addAdHocOrder,
  applyInjectedFlood,
  createInitialSimulationState,
  resolveCommanderRequest,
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
      [80.635, 16.530],
      [80.648, 16.542],
    ];
    const assessment = evaluateRouteHazards(crossingGeom, [flood], []);
    expect(assessment.intersectsFlood).toBe(true);
    expect(assessment.hazardClearance).toBe(0);
    expect(assessment.crossesHighRiskZone).toBe(true);
  });
});

describe('Phase 2 Gemini / Offline intake parser', () => {
  it('parses "Singh Nagar shelter, 300 people, urgent water" into a relief order on map', () => {
    const parsed = parseOrderDeterministic(
      'Singh Nagar shelter, 300 people, urgent water',
      INITIAL_SITES
    );
    expect(parsed.siteId).toBe('site_singhnagar');
    expect(parsed.item).toBe('Water');
    expect(parsed.urgent).toBe(true);
    expect(parsed.quantity).toBeGreaterThanOrEqual(40);

    const initial = createInitialSimulationState();
    const after = addAdHocOrder(initial, parsed);
    expect(after.orders).toHaveLength(1);
    expect(after.orders[0].siteId).toBe('site_singhnagar');
    expect(after.sites.find((s) => s.id === 'site_singhnagar')!.needs.Water).toBe(
      parsed.quantity
    );
  });
});

describe('Phase 2 Commander Queue & 20s timeout', () => {
  it('holds only the escalated truck, keeps other trucks moving, and auto-resolves after 20 s', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };

    // Step through initial wave + headline moment
    state = stepSimulation(state, 5, snapshot);
    state = stepSimulation(state, 15, snapshot);

    // Ensure at least one Commander request is queued (spec weights produce ~60% autonomy)
    // If none happened yet on this tick, inject a flood on an active truck to trigger escalation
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

    // Find another active non-holding truck and verify it still moves while popup waits
    const otherTruckBefore = state.trucks.find(
      (t) => t.id !== heldTruckId && (t.status === 'en_route_supplier' || t.status === 'en_route_site')
    );
    const prevLat = otherTruckBefore?.lat;
    const prevLng = otherTruckBefore?.lng;

    state = stepSimulation(state, 10, snapshot);

    const heldTruckDuring = state.trucks.find((t) => t.id === heldTruckId)!;
    expect(heldTruckDuring.lat).toBe(heldTruckBefore.lat);
    expect(heldTruckDuring.lng).toBe(heldTruckBefore.lng);

    if (otherTruckBefore) {
      const otherTruckAfter = state.trucks.find((t) => t.id === otherTruckBefore.id)!;
      expect(otherTruckAfter.lat !== prevLat || otherTruckAfter.lng !== prevLng).toBe(true);
    }

    // Advance 20 seconds real time on the active Commander popup
    const initialQueueLen = state.commanderQueue.length;
    const prevAuto = state.autonomousDispatches;
    const prevTotal = state.totalDispatches;

    state = tickCommanderQueue(state, 20);
    expect(state.commanderQueue.length).toBe(initialQueueLen - 1);
    expect(state.totalDispatches).toBe(prevTotal + 1);
    expect(state.autonomousDispatches).toBe(prevAuto); // NOT counted as autonomous
    expect(state.feed.some((f) => f.message.includes('Auto-applied after 20 s timeout'))).toBe(
      true
    );
  });
});

describe('Phase 2 Offline 5 saved flood shapes', () => {
  it('every one of the 5 saved shapes produces a reroute or a logged blocked state', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    for (const shape of SAVED_FLOOD_SHAPES) {
      let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
      state = stepSimulation(state, 5, snapshot);
      // Resolve any queued commander dispatches so trucks are moving
      while (state.commanderQueue.length > 0) {
        state = resolveCommanderRequest(state, state.commanderQueue[0].id, 'approve', false);
      }
      state = stepSimulation(state, 30, snapshot);

      const flood: ActiveFlood = {
        id: `fl_${shape.id}`,
        name: shape.name,
        source: 'saved',
        shapeId: shape.id,
        polygon: shape.polygon,
        createdAtSimSec: state.simTimeSec,
      };
      const next = applyInjectedFlood(state, flood, snapshot);
      expect(next.activeFloods).toHaveLength(1);
      expect(next.feed.some((f) => f.agent === 'weather' && f.message.includes(shape.name))).toBe(
        true
      );
    }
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

    // Distinct IPs hit Gemini 10/min cap
    for (let i = 0; i < 10; i += 1) {
      expect(checkAndRecordRateLimit('gemini', `10.0.0.${i}`, 2000).allowed).toBe(true);
    }
    const blockedGemini = checkAndRecordRateLimit('gemini', '10.0.0.99', 2000);
    expect(blockedGemini.allowed).toBe(false);
    expect(blockedGemini.status).toBe(429);
  });
});
