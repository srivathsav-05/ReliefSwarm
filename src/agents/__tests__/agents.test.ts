import { describe, expect, it } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import weatherSnapshotData from '../../../public/cache/weather_2024-08-31.json';
import {
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
} from '../../engine/simulator';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import type { RouteSnapshot, WeatherSnapshot } from '../../types/domain';
import { InTickMessageBus } from '../bus';
import { dispatcherAgent } from '../dispatcherAgent';
import { routeSafetyAgent } from '../routeSafetyAgent';
import { supplyTriageAgent } from '../supplyTriageAgent';
import type { AgentTickContext, RouteAssessmentMessage } from '../types';
import { weatherHazardAgent } from '../weatherHazardAgent';

const routesSnapshot = routesSnapshotData as unknown as RouteSnapshot;
const weatherSnapshot = weatherSnapshotData as unknown as WeatherSnapshot;

describe('Phase 1-3 Real 4-Agent + In-Tick Message Bus Architecture', () => {
  it('records every dispatch with a 4-role negotiation thread (weather, triage, route, dispatcher)', () => {
    let state = createInitialSimulationState();
    state = { ...state, runState: 'running' };

    for (let t = 0; t < 180; t += 10) {
      state = stepSimulation(state, 10, routesSnapshot, weatherSnapshot);
    }

    expect(state.decisions.length).toBeGreaterThan(0);
    for (const dec of state.decisions) {
      expect(dec.negotiationThread).toBeDefined();
      const roles = new Set((dec.negotiationThread ?? []).map((m) => m.role));
      expect(roles.has('weather')).toBe(true);
      expect(roles.has('triage')).toBe(true);
      expect(roles.has('route')).toBe(true);
      expect(roles.has('dispatcher')).toBe(true);
    }
  });

  it('issues a Route Safety veto on high-risk rainfall and reconciles it via Dispatcher escalation', () => {
    const heavyRainReadings = [
      {
        pointId: 'wx_ggh',
        pointName: 'GGH Central',
        lat: 16.512,
        lng: 80.633,
        precipitationMm: 28,
        risk: 1,
      },
      {
        pointId: 'wx_sup1',
        pointName: 'Vijayawada Central Depot',
        lat: 16.5062,
        lng: 80.648,
        precipitationMm: 28,
        risk: 1,
      },
    ];
    let state = createInitialSimulationState();
    state = {
      ...state,
      runState: 'running',
      weatherReadings: heavyRainReadings,
    };

    const bus = new InTickMessageBus();
    const ctx: AgentTickContext = {
      prevState: state,
      dtSimSeconds: 10,
      nextSimTime: 10,
      snapshot: routesSnapshot,
      weatherSnapshot: null,
      liveWeatherReadings: heavyRainReadings,
      geminiCache: null,
      scenarioRequests: [],
      suppliers: state.suppliers.map((s) => ({
        ...s,
        stock: { ...s.stock },
        reserved: { ...s.reserved },
      })),
      sites: state.sites.map((s) => ({ ...s })),
      trucks: state.trucks.map((t) => ({ ...t, cargo: { ...t.cargo }, stops: [...t.stops] })),
      orders: [
        {
          id: 'ord_test_veto',
          siteId: 'site_ggh',
          siteName: 'GGH Vijayawada',
          siteTier: 'Hospital',
          item: 'Medkits',
          quantity: 40,
          fulfilledQuantity: 0,
          reservedQuantity: 0,
          status: 'created',
          createdAtSimSec: 0,
          reservedAtSimSec: null,
          pickedUpAtSimSec: null,
          deliveredAtSimSec: null,
          assignedTruckId: null,
          assignedSupplierId: null,
        },
      ],
      triggeredRequestIds: [],
      commanderQueue: [],
      rejectedCooldowns: [],
      activeFloods: [],
      weatherReadings: state.weatherReadings,
      lastWeatherPollSimSec: 0,
      assignedPlans: [],
      claimedOrderIndices: new Set<number>(),
      allOptionsByTruck: new Map(),
      newDecisions: [],
      decisionCounter: 0,
      autonomousDelta: 0,
      dispatchesDelta: 0,
      trucksCaughtDelta: 0,
      latestHazardMessage: null,
    };

    ctx.scenarioRequests = [];
    for (const agent of [
      weatherHazardAgent,
      supplyTriageAgent,
      routeSafetyAgent,
      dispatcherAgent,
    ]) {
      agent.observe(ctx);
      const msgs = agent.act(ctx, bus.getInbox(agent.role));
      bus.publishAll(msgs);
    }

    const allMsgs = bus.getAll();
    const vetos = allMsgs.filter(
      (m): m is RouteAssessmentMessage => m.kind === 'RouteAssessment' && m.verdict === 'veto'
    );
    expect(vetos.length).toBeGreaterThan(0);

    const escalations = allMsgs.filter((m) => m.kind === 'Escalation');
    expect(escalations.length).toBe(vetos.length);
    expect(ctx.commanderQueue.length).toBe(vetos.length);
  });

  it('creates and completes a supplier transfer order when one supplier is short and another has surplus', () => {
    let state = createInitialSimulationState();
    state.runState = 'running';
    state.simTimeSec = 600;
    state.suppliers[0].stock.Water = 10;
    state.suppliers[1].stock.Water = 180;
    const beforeShort = state.suppliers[0].stock.Water;

    for (let i = 0; i < 360; i++) {
      state = stepSimulation(state, 10, routesSnapshot, weatherSnapshot, null, null, []);
    }

    const transfer = state.orders.find((o) => o.orderKind === 'supplier_transfer');
    expect(transfer).toBeDefined();
    expect(transfer?.status).toBe('delivered');
    expect(state.suppliers[0].stock.Water).toBeGreaterThan(beforeShort);
  });

  it('routes manual flood injection through InTickMessageBus and produces agent-attributed feed messages', () => {
    let state = createInitialSimulationState();
    state.runState = 'running';
    for (let t = 0; t < 330; t += 10) {
      state = stepSimulation(state, 10, routesSnapshot, weatherSnapshot);
    }

    const shape = SAVED_FLOOD_SHAPES[0];
    const beforeFeedLen = state.feed.length;
    const afterFlood = applyInjectedFlood(
      state,
      {
        id: 'flood_bus_test',
        name: shape.name,
        source: 'saved',
        shapeId: shape.id,
        polygon: shape.polygon,
        createdAtSimSec: state.simTimeSec,
      },
      routesSnapshot
    );

    const newEntries = afterFlood.feed.slice(0, afterFlood.feed.length - beforeFeedLen);
    expect(newEntries.length).toBeGreaterThan(0);
    expect(
      newEntries.some((e) => e.agent === 'weather' && e.agentLabel === 'Weather & Hazard')
    ).toBe(true);
    expect(newEntries.every((e) => e.id.startsWith('feed_') && e.agentLabel.length > 0)).toBe(true);
  });
});
