import { describe, expect, it } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import type { RouteSnapshot, SimulationState } from '../../types/domain';
import { computeSiteValue, computeTripCost } from '../cost';
import { solveHungarian } from '../hungarian';
import {
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../simulator';

describe('Decision engine cost math', () => {
  it('1. With equal urgency, a hospital 20 min away beats a depot 5 min away', () => {
    const hospitalValue = computeSiteValue('Hospital', false, 'Medkits', 0);
    const depotValue = computeSiteValue('Depot', false, 'Medkits', 0);

    const hospitalCost = computeTripCost(20, 0, hospitalValue);
    const depotCost = computeTripCost(5, 0, depotValue);

    expect(hospitalValue).toBeGreaterThan(depotValue);
    expect(hospitalCost).toBeLessThan(depotCost);
  });

  it('2. The same holds when the hospital needs 500 medkits and the truck carries only 50', () => {
    // siteValue intentionally excludes deliverableQty / neededQty.
    const hospitalValue = computeSiteValue('Hospital', true, 'Medkits', 0);
    const depotValue = computeSiteValue('Depot', false, 'Medkits', 0);

    const truckCapacity = 50;
    const hospitalNeed = 500;
    expect(truckCapacity).toBeLessThan(hospitalNeed);

    const hospitalCost = computeTripCost(20, 0, hospitalValue);
    const depotCost = computeTripCost(5, 0, depotValue);

    expect(hospitalCost).toBeLessThan(depotCost);
  });

  it('3. A village waiting 120 min outranks a fresh village request at the same distance with the same need', () => {
    const waitingVillageValue = computeSiteValue('Village', false, 'Water', 120);
    const freshVillageValue = computeSiteValue('Village', false, 'Water', 0);

    const waitingCost = computeTripCost(12, 0, waitingVillageValue);
    const freshCost = computeTripCost(12, 0, freshVillageValue);

    expect(waitingVillageValue).toBeGreaterThan(freshVillageValue);
    expect(waitingCost).toBeLessThan(freshCost);
  });
});

describe('Hungarian Round 1 matcher', () => {
  it('finds minimum total cost assignment across trucks and orders', () => {
    const matrix = [
      [10, 4, 9],
      [3, 8, 7],
    ];
    const result = solveHungarian(matrix);
    expect(result).toHaveLength(2);
    const total = result.reduce((sum, item) => sum + item.cost, 0);
    expect(total).toBe(7); // row 0 -> col 1 (4), row 1 -> col 0 (3)
  });
});

describe('Phase 1 simulator core loop', () => {
  it('starts IDLE at 00:00:00, handles headline moment (Hospital beats closer Depot), and completes deliveries', () => {
    let state = createInitialSimulationState();
    expect(state.runState).toBe('idle');
    expect(state.simTimeSec).toBe(0);
    expect(state.orders).toHaveLength(0);
    expect(state.feed).toHaveLength(0);
    expect(state.decisions).toHaveLength(0);

    state = { ...state, runState: 'running' };
    // Step 5s -> triggers initial 5 requests and dispatches 5 trucks
    state = stepSimulation(state, 5, null);
    expect(state.orders).toHaveLength(5);
    expect(state.trucks.filter((t) => t.status !== 'idle')).toHaveLength(5);

    // Step to 20s -> headline moment: GGH Vijayawada vs closer Benz Circle Staging Depot
    state = stepSimulation(state, 15, null);
    const headlineDecision = state.decisions.find(
      (d) =>
        d.chosen.siteId === 'site_ggh' ||
        d.alternatives.some((a) => a.siteId === 'site_ggh')
    );
    expect(headlineDecision).toBeDefined();
    expect(headlineDecision!.chosen.siteId).toBe('site_ggh');

    // Step forward 25 sim minutes in 10s ticks and verify deliveries occur and stock never goes negative
    for (let i = 0; i < 150; i += 1) {
      state = stepSimulation(state, 10, null);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    const deliveredCount = state.orders.filter((o) => o.status === 'delivered').length;
    expect(deliveredCount).toBeGreaterThan(0);

    for (const sup of state.suppliers) {
      expect(sup.stock.Water).toBeGreaterThanOrEqual(0);
      expect(sup.stock.Medkits).toBeGreaterThanOrEqual(0);
      expect(sup.stock.Food).toBeGreaterThanOrEqual(0);
      expect(sup.stock.Blankets).toBeGreaterThanOrEqual(0);
    }
  });

  it('runs cleanly against cached public/cache/routes.json snapshot', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    expect(Object.keys(snapshot.pairs).length).toBe(138);

    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
    state = stepSimulation(state, 5, snapshot);
    state = stepSimulation(state, 15, snapshot);

    const headlineDecision = state.decisions.find(
      (d) =>
        d.chosen.siteId === 'site_ggh' ||
        d.alternatives.some((a) => a.siteId === 'site_ggh')
    );
    expect(headlineDecision).toBeDefined();
    expect(headlineDecision!.chosen.siteId).toBe('site_ggh');

    for (let i = 0; i < 360; i += 1) {
      state = stepSimulation(state, 10, snapshot);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    const delivered = state.orders.filter((o) => o.status === 'delivered');
    expect(delivered.length).toBeGreaterThanOrEqual(10);
    expect(state.totalDispatches).toBeGreaterThan(0);
    const autonomyPct = (state.autonomousDispatches / state.totalDispatches) * 100;
    expect(autonomyPct).toBeGreaterThanOrEqual(0);
    expect(autonomyPct).toBeLessThanOrEqual(100);
    console.log(
      `[Phase 1 60-min snapshot run] Autonomy: ${autonomyPct.toFixed(1)}% (${state.autonomousDispatches}/${state.totalDispatches})`
    );
  });

  it('2-hour scripted scenario handles partial orders cleanly without stranding stock or mislabeling delivered', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };

    // 2 sim hours = 7200s -> 720 steps of 10s
    for (let i = 0; i < 720; i += 1) {
      state = stepSimulation(state, 10, snapshot);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    // (a) No order is 'delivered' with fulfilledQuantity < quantity
    for (const order of state.orders) {
      if (order.status === 'delivered') {
        expect(order.fulfilledQuantity).toBeGreaterThanOrEqual(order.quantity);
      }
      expect(order.fulfilledQuantity).toBeLessThanOrEqual(order.quantity);
    }

    // (b) If any truck is idle at the end, no supplier holds stock of an item an open order still needs
    const anyIdleTruck = state.trucks.some((t) => t.status === 'idle');
    if (anyIdleTruck) {
      for (const order of state.orders) {
        const unreserved = order.quantity - order.fulfilledQuantity - order.reservedQuantity;
        if (order.status !== 'delivered' && unreserved > 0) {
          for (const sup of state.suppliers) {
            expect(sup.stock[order.item]).toBe(0);
          }
        }
      }
    }

    // (c) GGH Vijayawada receives at least as many Medkits as Benz Circle Staging Depot
    const gghSite = state.sites.find((s) => s.id === 'site_ggh')!;
    const benzSite = state.sites.find((s) => s.id === 'site_benz')!;
    expect(gghSite.delivered.Medkits).toBeGreaterThanOrEqual(benzSite.delivered.Medkits);

    // Check no tiny multi-stop additions (< 20 units)
    for (const dec of state.decisions) {
      for (const extra of dec.additionalStops) {
        expect(extra.quantity).toBeGreaterThanOrEqual(20);
      }
    }

    const autonomyPct =
      state.totalDispatches > 0
        ? ((state.autonomousDispatches / state.totalDispatches) * 100).toFixed(1)
        : '0.0';
    console.log(
      `[Phase 1 2-hour run] Dispatches: ${state.totalDispatches}, Autonomy: ${autonomyPct}%`
    );
    console.table(
      state.orders.map((o) => ({
        id: o.id,
        site: o.siteName,
        tier: o.siteTier,
        item: o.item,
        qty: o.quantity,
        fulfilled: o.fulfilledQuantity,
        inFlight: o.reservedQuantity,
        status: o.status,
      }))
    );
  });
});

